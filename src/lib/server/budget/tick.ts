// The scheduled tick (POST /api/cron/recurring, called every few minutes by cron-job.org):
// creates every user's due recurring charges and income deposits and sends the day-before and day-of reminders at
// each item's reminder time, in each user's own time zone, plus credit card due-date reminders
// (card-reminders.ts).
//
// Batched from the start: one read covers every user, then one batch write for charges, one
// insert to claim reminders, a few reads only for users who have a reminder going out, and all
// pushes in parallel. Safe to run late, twice, or at the same time as another tick:
// - charges are unique per (cadence, day), and progress only moves forward;
// - a reminder is claimed in `reminder_sent` (unique per cadence, day and kind) before it's
//   sent, and only the call that claimed it sends it;
// - a reminder whose time has passed today is still sent by a later tick (late, not lost).

import { eq, isNull, sql } from 'drizzle-orm';
import { Temporal, type PlainDate } from '#lib/dates.ts';
import { monthRangeParams } from '#lib/date-range.ts';
import { formatCents, formatCentsWhole } from '#lib/money.ts';
import { isOccurrence } from '#lib/recurring-schedule.ts';
import { db } from '#lib/server/db/index.ts';
import type { RecurringKind } from '#lib/recurring-input.ts';
import {
	expenseCategory,
	incomeCategory,
	incomeReminderSent,
	paymentMethod,
	recurringExpense,
	recurringIncome,
	recurringIncomeSchedule,
	recurringSchedule,
	reminderSent,
	user
} from '#lib/server/db/schema.ts';
import { notifyMany, pushConfigured, type PushPayload } from '#lib/server/push.ts';
import { cardReminderMessages } from './card-reminders.ts';
import { spendingByCategory } from './dashboard.ts';
import { listBudgets } from './limits.ts';
import { chargeWrites, planCharges } from './recurring.ts';

type Kind = 'day-before' | 'day-of';

export type TickResult = {
	charges: number;
	reminders: number;
	sent: number;
	failed: number;
	removed: number;
};

export async function runTick(now: Temporal.Instant = Temporal.Now.instant()): Promise<TickResult> {
	// 1. Two reads: every active cadence (expense and income), with its item, owner's time zone
	// and category name.
	const [rows, incomeRows] = await Promise.all([readRows(), readIncomeRows()]);

	// "Now" in each user's zone (users without one use the server's, like the page loads do).
	const fallbackZone = Temporal.Now.timeZoneId();
	const localNow = new Map<string, Temporal.ZonedDateTime>();
	const nowFor = (tz: string | null) => {
		const zone = tz ?? fallbackZone;
		let zoned = localNow.get(zone);
		if (!zoned) {
			try {
				zoned = now.toZonedDateTimeISO(zone);
			} catch {
				zoned = now.toZonedDateTimeISO(fallbackZone);
			}
			localNow.set(zone, zoned);
		}
		return zoned;
	};

	// 2. Entries: plan in memory, write in one batch (before reminders, so "added" is true).
	const localToday = (r: { timezone: string | null }) => nowFor(r.timezone).toPlainDate();
	const expensePlan = planCharges(rows, localToday);
	const incomePlan = planCharges(incomeRows, localToday);
	const writes = [...chargeWrites('expense', expensePlan), ...chargeWrites('income', incomePlan)];
	if (writes.length > 0) {
		const [first, ...rest] = writes;
		await db.batch([first, ...rest]);
	}
	const result: TickResult = {
		charges: expensePlan.charges.length + incomePlan.charges.length,
		reminders: 0,
		sent: 0,
		failed: 0,
		removed: 0
	};
	if (!pushConfigured) return result;

	// 3. Reminders due now: recurring charges and credit card payments (card-reminders.ts),
	// all sent together in parallel.
	const messages = [
		...(await recurringMessages('expense', rows, nowFor)),
		...(await recurringMessages('income', incomeRows, nowFor)),
		...(await cardReminderMessages(nowFor))
	];
	result.reminders = messages.length;
	if (messages.length === 0) return result;
	const sent = await notifyMany(messages);
	return { ...result, ...sent };
}

type Row = Awaited<ReturnType<typeof readRows>>[number];

/**
 * Claims the recurring reminders of one kind due now (day before / day of) and returns their
 * messages.
 */
async function recurringMessages(
	kind: RecurringKind,
	rows: Row[],
	nowFor: (timezone: string | null) => Temporal.ZonedDateTime
): Promise<{ userId: string; payload: PushPayload }[]> {
	// Reminders whose time has come today: tomorrow's charges (day before), today's (day of).
	const due: { row: (typeof rows)[number]; kind: Kind; date: PlainDate; today: PlainDate }[] = [];
	for (const row of rows) {
		const local = nowFor(row.timezone);
		if (local.hour * 60 + local.minute < row.remindAtMinutes) continue;
		const today = local.toPlainDate();
		const cadence = { startDate: row.startDate, count: row.count, unit: row.unit };
		const tomorrow = today.add({ days: 1 });
		if (isOccurrence(cadence, tomorrow, row.endDate))
			due.push({ row, kind: 'day-before', date: tomorrow, today });
		if (isOccurrence(cadence, today, row.endDate))
			due.push({ row, kind: 'day-of', date: today, today });
	}
	if (due.length === 0) return [];

	// Claim them in one insert; keep only the ones this call claimed.
	const claims = due.map((d) => ({
		scheduleId: d.row.scheduleId,
		occurrenceDate: d.date,
		kind: d.kind
	}));
	const claimed =
		kind === 'expense'
			? await db.insert(reminderSent).values(claims).onConflictDoNothing().returning({
					scheduleId: reminderSent.scheduleId,
					occurrenceDate: reminderSent.occurrenceDate,
					kind: reminderSent.kind
				})
			: await db.insert(incomeReminderSent).values(claims).onConflictDoNothing().returning({
					scheduleId: incomeReminderSent.scheduleId,
					occurrenceDate: incomeReminderSent.occurrenceDate,
					kind: incomeReminderSent.kind
				});
	const key = (scheduleId: string, date: PlainDate, kind: string) =>
		`${scheduleId}|${date.toString()}|${kind}`;
	const mine = new Set(claimed.map((c) => key(c.scheduleId, c.occurrenceDate, c.kind)));
	const toSend = due.filter((d) => mine.has(key(d.row.scheduleId, d.date, d.kind)));
	if (toSend.length === 0) return [];

	// Income has no budget to report.
	if (kind === 'income')
		return toSend.map(({ row, kind: when, date, today }) => ({
			userId: row.userId,
			payload: incomePayload(row, when, date, today)
		}));

	// Budget left this month, only for users with a day-of reminder (all fetched at once).
	const budgetUsers = [
		...new Set(toSend.filter((d) => d.kind === 'day-of').map((d) => d.row.userId))
	];
	const leftByUser = new Map<string, Map<string, number>>();
	await Promise.all(
		budgetUsers.map(async (userId) => {
			const today = toSend.find((d) => d.row.userId === userId)!.today;
			const start = today.with({ day: 1 });
			const end = start.add({ months: 1 }).subtract({ days: 1 });
			const [limits, spent] = await Promise.all([
				listBudgets(userId, start.toPlainYearMonth()),
				spendingByCategory(userId, start, end)
			]);
			const spentById = new Map(spent.map((s) => [s.id, s.cents]));
			const left = new Map<string, number>();
			for (const l of limits)
				if (l.limitCents !== null) left.set(l.id, l.limitCents - (spentById.get(l.id) ?? 0));
			leftByUser.set(userId, left);
		})
	);

	return toSend.map(({ row, kind, date, today }) => ({
		userId: row.userId,
		payload: reminderPayload(
			row,
			kind,
			date,
			today,
			leftByUser.get(row.userId)?.get(row.categoryId)
		)
	}));
}

/** Where a reminder opens: the transactions page for the month of `date`. */
function transactionsUrl(date: PlainDate, today: PlainDate) {
	const params = new URLSearchParams(
		Object.entries(monthRangeParams(date, today)).filter(
			(e): e is [string, string] => e[1] !== null
		)
	);
	return `/transactions${params.size > 0 ? `?${params}` : ''}`;
}

/** The notification for one recurring income reminder. */
function incomePayload(
	row: { scheduleId: string; name: string; amountCents: number; categoryName: string },
	kind: Kind,
	date: PlainDate,
	today: PlainDate
): PushPayload {
	const amount = formatCents(row.amountCents);
	const url = transactionsUrl(date, today);
	// Same tag for both reminders of one deposit, so the day-of one replaces the day-before one.
	const tag = `recurring-income-${row.scheduleId}-${date.toString()}`;
	if (kind === 'day-before')
		return {
			title: 'Upcoming Income',
			body: `${row.name} — ${amount} will be added tomorrow.`,
			url,
			tag
		};
	const sentence = `${row.name} — ${amount} was added to ${row.categoryName}`;
	return {
		title: 'Income Added',
		body: sentence.endsWith('.') ? sentence : `${sentence}.`,
		url,
		tag
	};
}

/** The notification for one reminder (wording decided in future-plans, "Reminder wording"). */
function reminderPayload(
	row: {
		scheduleId: string;
		name: string;
		amountCents: number;
		categoryName: string;
		paymentMethodName: string | null;
		paymentMethodLast4: string | null;
	},
	kind: Kind,
	date: PlainDate,
	today: PlainDate,
	leftCents: number | undefined
): PushPayload {
	const amount = formatCents(row.amountCents);
	const url = transactionsUrl(date, today);
	// Same tag for both reminders of one charge, so the day-of one replaces the day-before one.
	const tag = `recurring-${row.scheduleId}-${date.toString()}`;
	if (kind === 'day-before')
		return {
			title: 'Upcoming Expense',
			body: `${row.name} — ${amount} will be added tomorrow.`,
			url,
			tag
		};
	const budget =
		leftCents === undefined
			? ''
			: leftCents >= 0
				? ` · ${formatCentsWhole(leftCents)} left this month`
				: ` · ${formatCentsWhole(-leftCents)} over budget this month`;
	// "Gym — $10.00 on Chase Sapphire ••4821, added to Health · $40 left this month." when it
	// has a payment method (last 4 only when known); otherwise "Gym — $10.00 was added to …".
	const method = row.paymentMethodName
		? row.paymentMethodName + (row.paymentMethodLast4 ? ` ••${row.paymentMethodLast4}` : '')
		: null;
	const sentence = method
		? `${row.name} — ${amount} on ${method}, added to ${row.categoryName}${budget}`
		: `${row.name} — ${amount} was added to ${row.categoryName}${budget}`;
	return {
		title: 'Expense Added',
		// No second full stop when the category name already ends in one ("Personal & Misc.").
		body: sentence.endsWith('.') ? sentence : `${sentence}.`,
		url,
		tag
	};
}

/** Every active cadence, with its item, owner's time zone and category name. */
function readRows() {
	return db
		.select({
			scheduleId: recurringSchedule.id,
			userId: recurringExpense.userId,
			categoryId: recurringExpense.categoryId,
			categoryName: expenseCategory.name,
			name: recurringExpense.name,
			amountCents: recurringExpense.amountCents,
			startDate: recurringSchedule.startDate,
			count: recurringSchedule.intervalCount,
			unit: recurringSchedule.intervalUnit,
			endDate: recurringExpense.endDate,
			generatedThrough: recurringSchedule.generatedThrough,
			remindAtMinutes: recurringExpense.remindAtMinutes,
			paymentMethodId: recurringExpense.paymentMethodId,
			// For the day-of reminder ("on Chase Sapphire ••4821"); NULL when none is set.
			paymentMethodName: paymentMethod.name,
			paymentMethodLast4: paymentMethod.last4,
			timezone: user.timezone
		})
		.from(recurringSchedule)
		.innerJoin(recurringExpense, eq(recurringSchedule.recurringExpenseId, recurringExpense.id))
		.innerJoin(user, eq(user.id, recurringExpense.userId))
		.innerJoin(expenseCategory, eq(expenseCategory.id, recurringExpense.categoryId))
		.leftJoin(paymentMethod, eq(paymentMethod.id, recurringExpense.paymentMethodId))
		.where(isNull(recurringExpense.pausedAt));
}

/** Every active recurring income cadence, in the same shape as readRows (no payment method). */
function readIncomeRows() {
	return db
		.select({
			scheduleId: recurringIncomeSchedule.id,
			userId: recurringIncome.userId,
			categoryId: recurringIncome.categoryId,
			categoryName: incomeCategory.name,
			name: recurringIncome.name,
			amountCents: recurringIncome.amountCents,
			startDate: recurringIncomeSchedule.startDate,
			count: recurringIncomeSchedule.intervalCount,
			unit: recurringIncomeSchedule.intervalUnit,
			endDate: recurringIncome.endDate,
			generatedThrough: recurringIncomeSchedule.generatedThrough,
			remindAtMinutes: recurringIncome.remindAtMinutes,
			paymentMethodId: sql<string | null>`NULL`,
			paymentMethodName: sql<string | null>`NULL`,
			paymentMethodLast4: sql<string | null>`NULL`,
			timezone: user.timezone
		})
		.from(recurringIncomeSchedule)
		.innerJoin(recurringIncome, eq(recurringIncomeSchedule.recurringIncomeId, recurringIncome.id))
		.innerJoin(user, eq(user.id, recurringIncome.userId))
		.innerJoin(incomeCategory, eq(incomeCategory.id, recurringIncome.categoryId))
		.where(isNull(recurringIncome.pausedAt));
}
