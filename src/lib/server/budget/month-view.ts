// One month of the home page's month-based cards: the top tiles, Spending by Category, Budgets
// and Credit Cards. The page load builds it for the current month; GET /api/month builds it for
// earlier months when a card's month switcher is used.

import { eq, sql } from 'drizzle-orm';
import { summarizeBudgets } from '#lib/budget-status.ts';
import { Temporal, type PlainDate } from '#lib/dates.ts';
import { db } from '#lib/server/db/index.ts';
import { expense, income } from '#lib/server/db/schema.ts';
import { monthlyTotals, spendingByCategory, topCategories } from './dashboard.ts';
import { listBudgets } from './limits.ts';
import { creditCardSummaries } from './payment-methods.ts';

export async function monthView(
	userId: string,
	month: Temporal.PlainYearMonth,
	today: PlainDate,
	paymentMethods: Parameters<typeof creditCardSummaries>[2]
) {
	const start = month.toPlainDate({ day: 1 });
	const end = month.toPlainDate({ day: month.daysInMonth });
	const isCurrent = Temporal.PlainYearMonth.compare(month, today.toPlainYearMonth()) === 0;
	// Past months are seen as they stood on their last day.
	const asOf = isCurrent ? today : end;

	// Compare with the month before: up to the same day while this month is still going, else
	// the whole of both months.
	const prev = month.subtract({ months: 1 });
	const prevStart = prev.toPlainDate({ day: 1 });
	const prevTo = isCurrent
		? prev.toPlainDate({ day: Math.min(today.day, prev.daysInMonth) })
		: prev.toPlainDate({ day: prev.daysInMonth });

	const [totals, prevTotals, byCategory, limits, cards] = await Promise.all([
		monthlyTotals(userId, start, end),
		monthlyTotals(userId, prevStart, prevTo),
		spendingByCategory(userId, start, end),
		listBudgets(userId, month),
		creditCardSummaries(userId, asOf, paymentMethods, start)
	]);

	const key = month.toString();
	const incomeCents = totals.incomes.get(key) ?? 0;
	const expenseCents = totals.expenses.get(key) ?? 0;

	return {
		month,
		isCurrent,
		/** False when nothing at all was recorded this month: the cards show an empty state. */
		hasData: totals.incomes.has(key) || totals.expenses.has(key),
		tiles: {
			income: incomeCents,
			expenses: expenseCents,
			net: incomeCents - expenseCents,
			previous: prevTotals.expenses.get(prev.toString()) ?? 0,
			/** Day the comparison runs to; null when it's both whole months. */
			dayOfMonth: isCurrent ? today.day : null
		},
		byCategory,
		slices: topCategories(byCategory),
		budgets: summarizeBudgets(limits, new Map(byCategory.map((row) => [row.id, row.cents])), asOf),
		cards
	};
}

export type MonthView = Awaited<ReturnType<typeof monthView>>;

/** The first month with any expense or income, or null when there's none yet. */
export async function firstActivityMonth(userId: string) {
	// Raw min() so the date comes back as plain 'YYYY-MM-DD' text.
	const [[e], [i]] = await Promise.all([
		db
			.select({ date: sql<string | null>`min(${expense.purchaseDate})` })
			.from(expense)
			.where(eq(expense.userId, userId)),
		db
			.select({ date: sql<string | null>`min(${income.receivedDate})` })
			.from(income)
			.where(eq(income.userId, userId))
	]);
	const dates = [e?.date, i?.date].filter((d): d is string => typeof d === 'string');
	if (dates.length === 0) return null;
	return Temporal.PlainYearMonth.from(dates.sort()[0].slice(0, 7));
}
