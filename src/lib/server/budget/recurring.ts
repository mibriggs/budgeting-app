// Recurring expenses and income: listing and saving them (Settings → Recurring), and creating
// their charges and deposits as ordinary expenses / income once they're due. Date rules live in
// src/lib/recurring-schedule.ts.
//
// The two kinds live in parallel tables (recurring_expense + recurring_schedule, and
// recurring_income + recurring_income_schedule; see budget.schema.ts for why) but follow the
// same rules, so the logic here is shared and only the queries pick a table.
//
// Entries are created by generateDueCharges(), which runs when the home, transactions and
// recurring pages load, and from the scheduled tick (tick.ts). It's safe to run any number of
// times at once: a unique index on (recurring_schedule_id, occurrence_date) means an entry is
// only ever inserted once, and each cadence's generated_through only moves forward.

import { and, asc, eq, inArray, isNull, lt, or } from 'drizzle-orm';
import type { BatchItem } from 'drizzle-orm/batch';
import type { PlainDate } from '#lib/dates.ts';
import type { RecurringInput, RecurringKind } from '#lib/recurring-input.ts';
import { occurrencesBetween, type IntervalUnit } from '#lib/recurring-schedule.ts';
import { db } from '#lib/server/db/index.ts';
import {
	expense,
	expenseCategory,
	income,
	incomeCategory,
	paymentMethod,
	recurringExpense,
	recurringIncome,
	recurringIncomeSchedule,
	recurringSchedule
} from '#lib/server/db/schema.ts';
import type { PaymentMethodKind } from '#lib/payment-methods.ts';
import { isActiveCategory } from './categories.ts';
import { isActivePaymentMethod } from './payment-methods.ts';

// ---------------------------------------------------------------------------
// Listing

/** A user's recurring expenses and income with their cadences and category, by name. */
export async function listRecurring(userId: string): Promise<RecurringItem[]> {
	const [expenseRows, incomeRows] = await Promise.all([
		db
			.select({
				id: recurringExpense.id,
				name: recurringExpense.name,
				amountCents: recurringExpense.amountCents,
				categoryId: recurringExpense.categoryId,
				categoryName: expenseCategory.name,
				categoryIcon: expenseCategory.icon,
				categoryArchived: expenseCategory.archivedAt,
				notes: recurringExpense.notes,
				endDate: recurringExpense.endDate,
				pausedAt: recurringExpense.pausedAt,
				remindAtMinutes: recurringExpense.remindAtMinutes,
				paymentMethodId: recurringExpense.paymentMethodId,
				paymentMethodKind: paymentMethod.kind,
				paymentMethodName: paymentMethod.name,
				paymentMethodLast4: paymentMethod.last4,
				paymentMethodArchived: paymentMethod.archivedAt,
				scheduleId: recurringSchedule.id,
				startDate: recurringSchedule.startDate,
				count: recurringSchedule.intervalCount,
				unit: recurringSchedule.intervalUnit
			})
			.from(recurringExpense)
			.innerJoin(expenseCategory, eq(recurringExpense.categoryId, expenseCategory.id))
			.innerJoin(recurringSchedule, eq(recurringSchedule.recurringExpenseId, recurringExpense.id))
			.leftJoin(paymentMethod, eq(recurringExpense.paymentMethodId, paymentMethod.id))
			.where(eq(recurringExpense.userId, userId))
			.orderBy(asc(recurringExpense.name), asc(recurringSchedule.startDate)),
		db
			.select({
				id: recurringIncome.id,
				name: recurringIncome.name,
				amountCents: recurringIncome.amountCents,
				categoryId: recurringIncome.categoryId,
				categoryName: incomeCategory.name,
				categoryIcon: incomeCategory.icon,
				categoryArchived: incomeCategory.archivedAt,
				notes: recurringIncome.notes,
				endDate: recurringIncome.endDate,
				pausedAt: recurringIncome.pausedAt,
				remindAtMinutes: recurringIncome.remindAtMinutes,
				scheduleId: recurringIncomeSchedule.id,
				startDate: recurringIncomeSchedule.startDate,
				count: recurringIncomeSchedule.intervalCount,
				unit: recurringIncomeSchedule.intervalUnit
			})
			.from(recurringIncome)
			.innerJoin(incomeCategory, eq(recurringIncome.categoryId, incomeCategory.id))
			.innerJoin(
				recurringIncomeSchedule,
				eq(recurringIncomeSchedule.recurringIncomeId, recurringIncome.id)
			)
			.where(eq(recurringIncome.userId, userId))
			.orderBy(asc(recurringIncome.name), asc(recurringIncomeSchedule.startDate))
	]);

	const items = new Map<string, RecurringItem>();
	const add = (
		kind: RecurringKind,
		r: (typeof incomeRows)[number],
		method: RecurringItem['paymentMethod']
	) => {
		let item = items.get(r.id);
		if (!item) {
			item = {
				kind,
				id: r.id,
				name: r.name,
				amountCents: r.amountCents,
				category: {
					id: r.categoryId,
					name: r.categoryName,
					icon: r.categoryIcon,
					archived: r.categoryArchived !== null
				},
				notes: r.notes ?? '',
				endDate: r.endDate,
				paused: r.pausedAt !== null,
				remindAtMinutes: r.remindAtMinutes,
				paymentMethod: method,
				cadences: []
			};
			items.set(r.id, item);
		}
		item.cadences.push({ id: r.scheduleId, startDate: r.startDate, count: r.count, unit: r.unit });
	};
	for (const r of expenseRows)
		add(
			'expense',
			r,
			r.paymentMethodId && r.paymentMethodKind && r.paymentMethodName
				? {
						id: r.paymentMethodId,
						kind: r.paymentMethodKind,
						name: r.paymentMethodName,
						last4: r.paymentMethodLast4,
						archived: r.paymentMethodArchived !== null
					}
				: null
		);
	for (const r of incomeRows) add('income', r, null);
	return [...items.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export type RecurringItem = {
	kind: RecurringKind;
	id: string;
	name: string;
	amountCents: number;
	category: { id: string; name: string; icon: string | null; archived: boolean };
	notes: string;
	endDate: PlainDate | null;
	paused: boolean;
	remindAtMinutes: number;
	/**
	 * What its charges are paid with (expenses only; always null for income). `archived` should
	 * never be true (removing clears it).
	 */
	paymentMethod: {
		id: string;
		kind: PaymentMethodKind;
		name: string;
		last4: string | null;
		archived: boolean;
	} | null;
	cadences: { id: string; startDate: PlainDate; count: number; unit: IntervalUnit }[];
};

// ---------------------------------------------------------------------------
// Saving

/** The tables for one kind. */
const TABLES = {
	expense: {
		item: recurringExpense,
		schedule: recurringSchedule,
		scheduleItemId: recurringSchedule.recurringExpenseId
	},
	income: {
		item: recurringIncome,
		schedule: recurringIncomeSchedule,
		scheduleItemId: recurringIncomeSchedule.recurringIncomeId
	}
} as const;

/** The item's category, pause time and cadence ids, or null if it isn't the user's. */
async function readExisting(userId: string, kind: RecurringKind, id: string) {
	const rows =
		kind === 'expense'
			? await db
					.select({
						categoryId: recurringExpense.categoryId,
						pausedAt: recurringExpense.pausedAt,
						scheduleId: recurringSchedule.id
					})
					.from(recurringExpense)
					.innerJoin(
						recurringSchedule,
						eq(recurringSchedule.recurringExpenseId, recurringExpense.id)
					)
					.where(and(eq(recurringExpense.id, id), eq(recurringExpense.userId, userId)))
			: await db
					.select({
						categoryId: recurringIncome.categoryId,
						pausedAt: recurringIncome.pausedAt,
						scheduleId: recurringIncomeSchedule.id
					})
					.from(recurringIncome)
					.innerJoin(
						recurringIncomeSchedule,
						eq(recurringIncomeSchedule.recurringIncomeId, recurringIncome.id)
					)
					.where(and(eq(recurringIncome.id, id), eq(recurringIncome.userId, userId)));
	if (rows.length === 0) return null;
	return {
		categoryId: rows[0].categoryId,
		pausedAt: rows[0].pausedAt,
		cadenceIds: new Set(rows.map((r) => r.scheduleId))
	};
}

/**
 * Adds or updates one recurring expense or income and its cadences in one batch. Returns the
 * id, or an error when `input.id` isn't one of the user's of that kind (or names a cadence that
 * isn't this item's), or the category or payment method isn't usable. An item's kind can't
 * change once saved.
 *
 * New cadences start with generated_through = yesterday, so entries before today are never
 * added. Edits keep it, so changing a schedule never creates past entries either. Resuming
 * after a pause moves it to yesterday, so entries missed while paused aren't added.
 */
export async function saveRecurring(
	userId: string,
	input: RecurringInput,
	today: PlainDate
): Promise<{ id: string } | { error: 'not-found' | 'category' | 'payment-method' }> {
	const { kind } = input;
	const yesterday = today.subtract({ days: 1 });

	const existing = input.id ? await readExisting(userId, kind, input.id) : null;
	if (input.id) {
		if (!existing) return { error: 'not-found' };
		if (input.cadences.some((c) => c.id && !existing.cadenceIds.has(c.id)))
			return { error: 'not-found' };
	}

	// An active category of the right kind, or the one the item already has (even if since
	// archived).
	const categoryOk =
		input.categoryId === existing?.categoryId ||
		(await isActiveCategory(userId, kind, input.categoryId));
	if (!categoryOk) return { error: 'category' };

	// Expenses only: one of the user's methods that hasn't been removed, or none. (Removing a
	// method clears it from recurring expenses, so they never keep a removed one.)
	const paymentMethodId = kind === 'expense' ? input.paymentMethodId : null;
	const methodOk =
		paymentMethodId === null || (await isActivePaymentMethod(userId, paymentMethodId));
	if (!methodOk) return { error: 'payment-method' };

	const id = input.id ?? crypto.randomUUID();
	const values = {
		name: input.name,
		amountCents: input.amountCents,
		categoryId: input.categoryId,
		notes: input.notes,
		endDate: input.endDate,
		remindAtMinutes: input.remindAtMinutes,
		pausedAt: input.paused ? (existing?.pausedAt ?? new Date()) : null
	};
	const resuming = existing?.pausedAt != null && !input.paused;
	const kept = new Set(input.cadences.flatMap((c) => (c.id ? [c.id] : [])));

	const writes: BatchItem<'sqlite'>[] = [];
	if (kind === 'expense') {
		const expenseValues = { ...values, paymentMethodId };
		writes.push(
			existing
				? db
						.update(recurringExpense)
						.set(expenseValues)
						.where(and(eq(recurringExpense.id, id), eq(recurringExpense.userId, userId)))
				: db.insert(recurringExpense).values({ id, userId, ...expenseValues })
		);
	} else {
		writes.push(
			existing
				? db
						.update(recurringIncome)
						.set(values)
						.where(and(eq(recurringIncome.id, id), eq(recurringIncome.userId, userId)))
				: db.insert(recurringIncome).values({ id, userId, ...values })
		);
	}

	const { schedule: table, scheduleItemId } = TABLES[kind];
	// Removed cadences: their past entries stay (the link is cleared by the foreign key).
	const removed = [...(existing?.cadenceIds ?? [])].filter((c) => !kept.has(c));
	if (removed.length > 0) writes.push(db.delete(table).where(inArray(table.id, removed)));
	for (const c of input.cadences) {
		const schedule = { startDate: c.startDate, intervalCount: c.count, intervalUnit: c.unit };
		if (!c.id) {
			writes.push(
				kind === 'expense'
					? db
							.insert(recurringSchedule)
							.values({ recurringExpenseId: id, ...schedule, generatedThrough: yesterday })
					: db
							.insert(recurringIncomeSchedule)
							.values({ recurringIncomeId: id, ...schedule, generatedThrough: yesterday })
			);
			continue;
		}
		writes.push(
			db
				.update(table)
				.set(schedule)
				.where(and(eq(table.id, c.id), eq(scheduleItemId, id)))
		);
		if (resuming)
			writes.push(
				db
					.update(table)
					.set({ generatedThrough: yesterday })
					.where(
						and(
							eq(table.id, c.id),
							or(isNull(table.generatedThrough), lt(table.generatedThrough, yesterday))
						)
					)
			);
	}

	const [first, ...rest] = writes;
	await db.batch([first, ...rest]);
	return { id };
}

/** Deletes one of the user's recurring items. Entries already added stay. */
export async function deleteRecurring(userId: string, kind: RecurringKind, id: string) {
	const { item } = TABLES[kind];
	const result = await db.delete(item).where(and(eq(item.id, id), eq(item.userId, userId)));
	return result.rowsAffected > 0;
}

// ---------------------------------------------------------------------------
// Creating entries

/** One cadence with what's needed to create its entries. */
export type DueRow = {
	scheduleId: string;
	userId: string;
	categoryId: string;
	name: string;
	amountCents: number;
	startDate: PlainDate;
	count: number;
	unit: IntervalUnit;
	endDate: PlainDate | null;
	generatedThrough: PlainDate | null;
	/** Expenses only; null for income. */
	paymentMethodId: string | null;
};

/** One entry to create, before it's shaped for its table (see toExpense / toIncome). */
export type PlannedEntry = {
	userId: string;
	categoryId: string;
	name: string;
	amountCents: number;
	date: PlainDate;
	scheduleId: string;
	paymentMethodId: string | null;
};

export const toExpense = (e: PlannedEntry): typeof expense.$inferInsert => ({
	userId: e.userId,
	categoryId: e.categoryId,
	name: e.name,
	amountCents: e.amountCents,
	purchaseDate: e.date,
	recurringScheduleId: e.scheduleId,
	occurrenceDate: e.date,
	paymentMethodId: e.paymentMethodId
});

export const toIncome = (e: PlannedEntry): typeof income.$inferInsert => ({
	userId: e.userId,
	categoryId: e.categoryId,
	name: e.name,
	amountCents: e.amountCents,
	receivedDate: e.date,
	recurringScheduleId: e.scheduleId,
	occurrenceDate: e.date
});

/**
 * Pure: the entries due by `today` for each cadence and where each cadence's progress moves to.
 * No I/O, so the scheduled job can reuse it for all users at once.
 */
export function planCharges<R extends DueRow>(rows: R[], todayFor: (row: R) => PlainDate) {
	const charges: PlannedEntry[] = [];
	const progress: { scheduleId: string; through: PlainDate }[] = [];
	for (const row of rows) {
		const today = todayFor(row);
		const dates = occurrencesBetween(
			{ startDate: row.startDate, count: row.count, unit: row.unit },
			{ after: row.generatedThrough, through: today, until: row.endDate }
		);
		if (dates.length === 0) continue;
		for (const date of dates)
			charges.push({
				userId: row.userId,
				categoryId: row.categoryId,
				name: row.name,
				amountCents: row.amountCents,
				date,
				scheduleId: row.scheduleId,
				paymentMethodId: row.paymentMethodId
			});
		progress.push({ scheduleId: row.scheduleId, through: today });
	}
	return { charges, progress };
}

/**
 * The writes that save planned entries and move progress, for one kind. Empty when nothing is
 * due. An entry that already exists (another request got there first) is skipped.
 */
export function chargeWrites(
	kind: RecurringKind,
	{ charges, progress }: ReturnType<typeof planCharges>
): BatchItem<'sqlite'>[] {
	if (charges.length === 0) return [];
	const table = TABLES[kind].schedule;
	return [
		kind === 'expense'
			? db.insert(expense).values(charges.map(toExpense)).onConflictDoNothing()
			: db.insert(income).values(charges.map(toIncome)).onConflictDoNothing(),
		...progress.map((p) =>
			db.update(table).set({ generatedThrough: p.through }).where(eq(table.id, p.scheduleId))
		)
	];
}

/**
 * Creates every charge and deposit of the user's active recurring items due on or before
 * `today` (their own day) that hasn't been created yet. Two reads; one batch write only when
 * something is due. Returns how many expenses and income entries were due.
 */
export async function generateDueCharges(userId: string, today: PlainDate) {
	const [expenseRows, incomeRows] = await Promise.all([
		db
			.select({
				scheduleId: recurringSchedule.id,
				userId: recurringExpense.userId,
				categoryId: recurringExpense.categoryId,
				name: recurringExpense.name,
				amountCents: recurringExpense.amountCents,
				startDate: recurringSchedule.startDate,
				count: recurringSchedule.intervalCount,
				unit: recurringSchedule.intervalUnit,
				endDate: recurringExpense.endDate,
				generatedThrough: recurringSchedule.generatedThrough,
				paymentMethodId: recurringExpense.paymentMethodId
			})
			.from(recurringSchedule)
			.innerJoin(recurringExpense, eq(recurringSchedule.recurringExpenseId, recurringExpense.id))
			.where(
				and(
					eq(recurringExpense.userId, userId),
					isNull(recurringExpense.pausedAt),
					or(
						isNull(recurringSchedule.generatedThrough),
						lt(recurringSchedule.generatedThrough, today)
					)
				)
			),
		db
			.select({
				scheduleId: recurringIncomeSchedule.id,
				userId: recurringIncome.userId,
				categoryId: recurringIncome.categoryId,
				name: recurringIncome.name,
				amountCents: recurringIncome.amountCents,
				startDate: recurringIncomeSchedule.startDate,
				count: recurringIncomeSchedule.intervalCount,
				unit: recurringIncomeSchedule.intervalUnit,
				endDate: recurringIncome.endDate,
				generatedThrough: recurringIncomeSchedule.generatedThrough
			})
			.from(recurringIncomeSchedule)
			.innerJoin(recurringIncome, eq(recurringIncomeSchedule.recurringIncomeId, recurringIncome.id))
			.where(
				and(
					eq(recurringIncome.userId, userId),
					isNull(recurringIncome.pausedAt),
					or(
						isNull(recurringIncomeSchedule.generatedThrough),
						lt(recurringIncomeSchedule.generatedThrough, today)
					)
				)
			)
	]);

	const expensePlan = planCharges(expenseRows, () => today);
	const incomePlan = planCharges(
		incomeRows.map((r) => ({ ...r, paymentMethodId: null })),
		() => today
	);
	const writes = [...chargeWrites('expense', expensePlan), ...chargeWrites('income', incomePlan)];
	if (writes.length > 0) {
		const [first, ...rest] = writes;
		await db.batch([first, ...rest]);
	}
	return { expenses: expensePlan.charges.length, income: incomePlan.charges.length };
}
