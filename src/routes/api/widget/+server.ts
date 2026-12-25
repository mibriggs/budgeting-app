import { and, asc, eq } from 'drizzle-orm';
import { json } from '@sveltejs/kit';
import { Temporal } from '#lib/dates.ts';
import { userIdForToken } from '#lib/server/api-token.ts';
import {
	dailyIncome,
	dailySpending,
	monthlyTotals,
	spendingByCategory,
	upcomingCharges
} from '#lib/server/budget/dashboard.ts';
import { listBudgets } from '#lib/server/budget/limits.ts';
import { UPCOMING_DAYS } from '#lib/dashboard.ts';
import { generateDueCharges, listRecurring } from '#lib/server/budget/recurring.ts';
import { db } from '#lib/server/db/index.ts';
import { expense, expenseCategory, user } from '#lib/server/db/schema.ts';
import { sfSymbolFor } from '#lib/server/sf-symbols.ts';
import type { RequestHandler } from './$types';

// GET /api/widget: this month's numbers for the Home Screen widget (Scriptable), with
// `Authorization: Bearer cj_…` (a token from Settings → Widget). Read-only. Shape agreed in
// future-plans ("Home Screen widget"): money in integer cents, the script formats it.

/** The response. Keep in step with the Scriptable scripts on Settings → Widget. */
export type WidgetResponse = {
	/** When this was worked out, in the user's time zone, e.g. "2026-11-13T13:49:00-05:00". */
	asOf: string;
	month: string;
	monthLabel: string;
	net: { incomeCents: number; expenseCents: number; netCents: number };
	/** Up to 3, most spent first (ties by name). Fewer when fewer categories have spending. */
	topCategories: WidgetCategory[];
	/**
	 * Ranks 4–7, for the large widget. Separate from `topCategories` so scripts made before it
	 * (which draw every entry of `topCategories`) still show 3.
	 */
	moreCategories: WidgetCategory[];
	/** The last 6 months including this one, oldest first, for the large net widget. */
	months: { month: string; label: string; incomeCents: number; expenseCents: number }[];
	/**
	 * For the Budget widget: this month's limits added up over every category with one (spent in
	 * or not), and what was spent in those categories. Spending with no budget is
	 * `net.expenseCents - budget.spentCents`. Both 0 when no budgets are set.
	 */
	budget: { limitCents: number; spentCents: number };
	/**
	 * Every category with a budget this month (spent in or not), most spent first (ties: bigger
	 * budget, then name). For the Budget widget's rows.
	 */
	budgets: WidgetCategory[];
	/** The biggest categories with spending but no budget, most spent first, up to 5. */
	unbudgeted: WidgetCategory[];
	/**
	 * This month day by day up to today: running totals earned and spent, for the "This month"
	 * chart. `day` 1 is the 1st.
	 */
	daily: { day: number; earnedCents: number; spentCents: number }[];
	days: { inMonth: number; elapsed: number };
	/** For the Upcoming bills widget: recurring expenses due from tomorrow through `days` days. */
	bills: {
		days: number;
		/** Every charge in the window added up. */
		totalCents: number;
		/** Soonest first (same day: bigger first), up to 8. */
		upcoming: WidgetBill[];
		/** The first charge after the window, only when nothing falls inside it. */
		nextLater: WidgetBill | null;
	};
	/** For the This week widget: this calendar week, Sunday to Saturday. */
	week: {
		/** Sunday first; `label` is the short weekday ("Tue"). Days after today are 0. */
		days: { date: string; label: string; spentCents: number }[];
		/** Sunday through today. */
		totalCents: number;
		today: {
			/** "YYYY-MM-DD": which of `days` is today. */
			date: string;
			/** "Mon 21". */
			label: string;
			spentCents: number;
			count: number;
			/** Today's purchases in the order they were added, up to 6. */
			purchases: WidgetPurchase[];
		};
	};
	/** What tapping the widget opens. */
	url: string;
	/**
	 * Where each widget's tap goes: month overview, spending by category, budgets, recurring
	 * bills, this week's transactions.
	 */
	urls: { overview: string; categories: string; budgets: string; bills: string; week: string };
};

type WidgetBill = {
	id: string;
	name: string;
	/** "YYYY-MM-DD". */
	date: string;
	/** Days from today: 1 is tomorrow. */
	daysAway: number;
	amountCents: number;
	sfSymbol: string;
	colorSlot: number | null;
	paymentMethodName: string | null;
};

type WidgetPurchase = {
	id: string;
	name: string;
	amountCents: number;
	/**
	 * When it was added ("8:12 AM"), as a stand-in for when it was bought; null for charges a
	 * recurring expense added, whose time means nothing.
	 */
	time: string | null;
	sfSymbol: string;
	colorSlot: number | null;
};

type WidgetCategory = {
	rank: number;
	id: string;
	name: string;
	/** Widget colour 1–15, or null for the grey "Other" (see src/lib/category-colors.ts). */
	colorSlot: number | null;
	/** This category's spending on the transactions page. */
	url: string;
	sfSymbol: string;
	spentCents: number;
	/** Of all expenses this month, 0 to 1. */
	shareOfSpending: number;
	/** This month's budget for the category, or null when it has none. */
	limitCents: number | null;
	/** Budget left (negative when over), or null when it has none. */
	leftCents: number | null;
};

/** How many categories the widgets get in all (3 in `topCategories`, the rest in `moreCategories`). */
const MAX_CATEGORIES = 7;
const TOP = 3;
/** Months in the large net widget's chart, this one included. */
const MONTHS = 6;
/** Bills and purchases the widgets get at most. */
const MAX_BILLS = 8;
const MAX_PURCHASES = 6;

const noStore = { 'cache-control': 'no-store' };

export const GET: RequestHandler = async ({ request, url }) => {
	const userId = await userIdForToken(request.headers.get('authorization'), 'widget');
	if (!userId)
		return json(
			{ error: 'Unauthorized' },
			{ status: 401, headers: { ...noStore, 'www-authenticate': 'Bearer' } }
		);

	const [owner] = await db
		.select({ timezone: user.timezone })
		.from(user)
		.where(eq(user.id, userId))
		.limit(1);
	let now: Temporal.ZonedDateTime;
	try {
		now = Temporal.Now.zonedDateTimeISO(owner?.timezone ?? Temporal.Now.timeZoneId());
	} catch {
		now = Temporal.Now.zonedDateTimeISO(Temporal.Now.timeZoneId());
	}
	const today = now.toPlainDate();
	const start = today.with({ day: 1 });
	const end = start.add({ months: 1 }).subtract({ days: 1 });

	// Same as the pages that show spending: add any recurring charge that's due first.
	await generateDueCharges(userId, today);
	const firstMonth = start.subtract({ months: MONTHS - 1 });
	// The Sunday on or before today (Temporal counts Monday as 1 and Sunday as 7).
	const weekStart = today.subtract({ days: today.dayOfWeek % 7 });
	const [
		totals,
		spending,
		budgets,
		spentByDay,
		earnedByDay,
		weekByDay,
		recurring,
		categories,
		todayRows
	] = await Promise.all([
		monthlyTotals(userId, firstMonth, end),
		spendingByCategory(userId, start, end),
		listBudgets(userId, start.toPlainYearMonth()),
		dailySpending(userId, start, today),
		dailyIncome(userId, start, today),
		dailySpending(userId, weekStart, today),
		listRecurring(userId),
		db
			.select({ id: expenseCategory.id, colorSlot: expenseCategory.colorSlot })
			.from(expenseCategory)
			.where(eq(expenseCategory.userId, userId)),
		db
			.select({
				id: expense.id,
				name: expense.name,
				amountCents: expense.amountCents,
				createdAt: expense.createdAt,
				recurringScheduleId: expense.recurringScheduleId,
				icon: expenseCategory.icon,
				colorSlot: expenseCategory.colorSlot
			})
			.from(expense)
			.innerJoin(expenseCategory, eq(expense.categoryId, expenseCategory.id))
			.where(and(eq(expense.userId, userId), eq(expense.purchaseDate, today)))
			.orderBy(asc(expense.createdAt))
	]);
	const slotById = new Map(categories.map((c) => [c.id, c.colorSlot]));
	const limitById = new Map(budgets.map((b) => [b.id, b.limitCents]));
	const categoryUrl = (id: string) =>
		`${url.origin}/transactions?category=${encodeURIComponent(id)}`;
	const widgetCategory = (
		c: { id: string; name: string; icon: string | null; colorSlot: number | null },
		spentCents: number,
		rank: number
	): WidgetCategory => {
		const limit = limitById.get(c.id) ?? null;
		return {
			rank,
			id: c.id,
			name: c.name,
			colorSlot: c.colorSlot,
			url: categoryUrl(c.id),
			sfSymbol: sfSymbolFor(c.icon),
			spentCents,
			shareOfSpending: expenseCents > 0 ? Math.round((spentCents / expenseCents) * 1000) / 1000 : 0,
			limitCents: limit,
			leftCents: limit === null ? null : limit - spentCents
		};
	};

	const month = today.toPlainYearMonth().toString();
	const incomeCents = totals.incomes.get(month) ?? 0;
	const expenseCents = totals.expenses.get(month) ?? 0;
	// Most spent first; ties go to the bigger budget, then by name.
	const ranked = spending
		.filter((s) => s.cents > 0)
		.sort(
			(a, b) =>
				b.cents - a.cents ||
				(limitById.get(b.id) ?? -1) - (limitById.get(a.id) ?? -1) ||
				a.name.localeCompare(b.name)
		);
	const top = ranked.slice(0, MAX_CATEGORIES).map((s, i) => widgetCategory(s, s.cents, i + 1));
	let budgetLimit = 0;
	let budgetSpent = 0;
	const spentById = new Map(spending.map((s) => [s.id, s.cents]));
	for (const b of budgets) {
		if (b.limitCents === null) continue;
		budgetLimit += b.limitCents;
		budgetSpent += spentById.get(b.id) ?? 0;
	}

	const budgeted = budgets
		.filter((b) => b.limitCents !== null)
		.map((b) => ({ b, spent: spentById.get(b.id) ?? 0 }))
		.sort(
			(x, y) =>
				y.spent - x.spent ||
				(y.b.limitCents ?? 0) - (x.b.limitCents ?? 0) ||
				x.b.name.localeCompare(y.b.name)
		)
		.map((x, i) => widgetCategory(x.b, x.spent, i + 1));
	const unbudgeted = ranked
		.filter((s) => (limitById.get(s.id) ?? null) === null)
		.slice(0, 5)
		.map((s, i) => widgetCategory(s, s.cents, i + 1));

	// Running totals, day 1 to today.
	const daily: WidgetResponse['daily'] = [];
	let earned = 0;
	let spent = 0;
	for (let day = 1; day <= today.day; day++) {
		const key = start.with({ day }).toString();
		earned += earnedByDay.get(key) ?? 0;
		spent += spentByDay.get(key) ?? 0;
		daily.push({ day, earnedCents: earned, spentCents: spent });
	}

	const months = Array.from({ length: MONTHS }, (_, i) => {
		const m = firstMonth.add({ months: i }).toPlainYearMonth();
		const key = m.toString();
		return {
			month: key,
			label: m.toPlainDate({ day: 1 }).toLocaleString('en-US', { month: 'short' }),
			incomeCents: totals.incomes.get(key) ?? 0,
			expenseCents: totals.expenses.get(key) ?? 0
		};
	});

	// Upcoming bills: recurring expenses only (income isn't a bill).
	const due = upcomingCharges(
		recurring.filter((item) => item.kind === 'expense'),
		today
	);
	const widgetBill = (c: (typeof due.charges)[number]): WidgetBill => ({
		id: c.id,
		name: c.name,
		date: c.date.toString(),
		daysAway: today.until(c.date).days,
		amountCents: c.amountCents,
		sfSymbol: sfSymbolFor(c.categoryIcon),
		colorSlot: c.categoryId ? (slotById.get(c.categoryId) ?? null) : null,
		paymentMethodName: c.paymentMethodName
	});
	const dayLabel = (d: typeof today) => d.toLocaleString('en-US', { weekday: 'short' });

	// This week, Sunday to Saturday. Spending was read up to today, so later days are 0.
	const weekDays = Array.from({ length: 7 }, (_, i) => {
		const d = weekStart.add({ days: i });
		return { date: d.toString(), label: dayLabel(d), spentCents: weekByDay.get(d.toString()) ?? 0 };
	});
	const purchaseTime = (at: Date) =>
		Temporal.Instant.fromEpochMilliseconds(at.getTime())
			.toZonedDateTimeISO(now.timeZoneId)
			.toLocaleString('en-US', { hour: 'numeric', minute: '2-digit' });

	const body: WidgetResponse = {
		asOf: now.round('second').toString({ timeZoneName: 'never' }),
		month,
		monthLabel: today.toLocaleString('en-US', { month: 'short', year: 'numeric' }),
		net: { incomeCents, expenseCents, netCents: incomeCents - expenseCents },
		topCategories: top.slice(0, TOP),
		moreCategories: top.slice(TOP),
		months,
		budget: { limitCents: budgetLimit, spentCents: budgetSpent },
		budgets: budgeted,
		unbudgeted,
		daily,
		days: { inMonth: start.daysInMonth, elapsed: today.day },
		bills: {
			days: UPCOMING_DAYS,
			totalCents: due.charges.reduce((sum, c) => sum + c.amountCents, 0),
			upcoming: due.charges.slice(0, MAX_BILLS).map(widgetBill),
			nextLater: due.nextLater ? widgetBill(due.nextLater) : null
		},
		week: {
			days: weekDays,
			totalCents: weekDays.reduce((sum, d) => sum + d.spentCents, 0),
			today: {
				date: today.toString(),
				label: `${dayLabel(today)} ${today.day}`,
				spentCents: weekByDay.get(today.toString()) ?? 0,
				count: todayRows.length,
				purchases: todayRows.slice(-MAX_PURCHASES).map((r) => ({
					id: r.id,
					name: r.name,
					amountCents: r.amountCents,
					time: r.recurringScheduleId ? null : purchaseTime(r.createdAt),
					sfSymbol: sfSymbolFor(r.icon),
					colorSlot: r.colorSlot
				}))
			}
		},
		url: `${url.origin}/`,
		urls: {
			overview: `${url.origin}/`,
			categories: `${url.origin}/transactions`,
			budgets: `${url.origin}/settings/budgets`,
			bills: `${url.origin}/settings/recurring`,
			week: `${url.origin}/transactions?range=custom&from=${weekStart}&to=${today}`
		}
	};
	return json(body, { headers: noStore });
};
