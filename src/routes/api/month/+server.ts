import { error } from '@sveltejs/kit';
import { Temporal, today } from '#lib/dates.ts';
import { monthView } from '#lib/server/budget/month-view.ts';
import { listPaymentMethods } from '#lib/server/budget/payment-methods.ts';
import { encode } from '#lib/wire.ts';
import type { RequestHandler } from './$types';

// GET /api/month?month=YYYY-MM: one month of the home page's month cards (tiles, Spending by
// Category, Budgets, Credit Cards) for their month switchers. Signed-in session only. Encoded
// with devalue (see #lib/wire.ts) so dates and Infinity arrive intact.

export const GET: RequestHandler = async ({ locals, url }) => {
	if (!locals.user) error(401, 'Sign in first.');

	const raw = url.searchParams.get('month') ?? '';
	let month: Temporal.PlainYearMonth;
	try {
		if (!/^\d{4}-\d{2}$/.test(raw)) throw new Error();
		month = Temporal.PlainYearMonth.from(raw, { overflow: 'reject' });
	} catch {
		error(400, 'Expected ?month=YYYY-MM.');
	}

	const todayForUser = today(locals.user.timezone ?? undefined);
	if (Temporal.PlainYearMonth.compare(month, todayForUser.toPlainYearMonth()) > 0) {
		error(400, 'That month hasn’t started yet.');
	}

	const methods = await listPaymentMethods(locals.user.id);
	const view = await monthView(locals.user.id, month, todayForUser, methods);
	return new Response(encode(view), {
		headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'private, no-store' }
	});
};
