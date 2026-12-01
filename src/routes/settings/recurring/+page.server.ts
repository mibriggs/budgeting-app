import { error, fail, redirect } from '@sveltejs/kit';
import { today } from '#lib/dates.ts';
import {
	parseRecurring,
	RECURRING_FIELD,
	type RecurringErrors,
	type RecurringKind
} from '#lib/recurring-input.ts';
import { listActiveCategories } from '#lib/server/budget/categories.ts';
import { listPaymentMethods } from '#lib/server/budget/payment-methods.ts';
import {
	deleteRecurring,
	generateDueCharges,
	listRecurring,
	saveRecurring
} from '#lib/server/budget/recurring.ts';
import type { Actions, PageServerLoad } from './$types';

// Settings → Recurring: expenses and income that repeat. Each is added as an ordinary expense or
// income entry when it's due (see src/lib/server/budget/recurring.ts).
export const load: PageServerLoad = async ({ locals }) => {
	if (!locals.user) redirect(302, '/login');
	const todayForUser = today(locals.user.timezone ?? undefined);
	await generateDueCharges(locals.user.id, todayForUser);
	const [items, expenseCategories, incomeCategories, methods] = await Promise.all([
		listRecurring(locals.user.id),
		listActiveCategories(locals.user.id, 'expense'),
		listActiveCategories(locals.user.id, 'income'),
		listPaymentMethods(locals.user.id)
	]);
	return {
		today: todayForUser,
		items,
		categories: { expense: expenseCategories, income: incomeCategories },
		paymentMethods: methods.map(({ id, kind, name, last4 }) => ({ id, kind, name, last4 }))
	};
};

export const actions: Actions = {
	/** Adds or updates one recurring expense or income, then creates any entry due today. */
	save: async ({ locals, request }) => {
		if (!locals.user) error(401, 'Not signed in');
		const todayForUser = today(locals.user.timezone ?? undefined);
		const parsed = parseRecurring((await request.formData()).get(RECURRING_FIELD));
		if ('errors' in parsed) return fail(400, { errors: parsed.errors });

		const result = await saveRecurring(locals.user.id, parsed.input, todayForUser);
		if ('error' in result) {
			const errors: RecurringErrors =
				result.error === 'category'
					? { category: 'Pick a category from the list.' }
					: result.error === 'payment-method'
						? { paymentMethod: 'That payment method was removed. Pick another.' }
						: { form: `This recurring ${parsed.input.kind} no longer exists. Reload the page.` };
			return fail(400, { errors });
		}
		// An entry due today (e.g. a new item starting today) is added right away.
		const due = await generateDueCharges(locals.user.id, todayForUser);
		return {
			saved: {
				name: parsed.input.name,
				kind: parsed.input.kind,
				created: !parsed.input.id,
				added: due[parsed.input.kind === 'expense' ? 'expenses' : 'income']
			}
		};
	},

	/** Deletes one recurring expense or income. Entries already added stay. */
	delete: async ({ locals, request }) => {
		if (!locals.user) error(401, 'Not signed in');
		const raw = (await request.formData()).get(RECURRING_FIELD);
		let id: unknown;
		let kind: unknown;
		try {
			({ id, kind } = JSON.parse(typeof raw === 'string' ? raw : '') as {
				id?: unknown;
				kind?: unknown;
			});
		} catch {
			id = null;
		}
		const k: RecurringKind = kind === 'income' ? 'income' : 'expense';
		if (typeof id !== 'string' || !(await deleteRecurring(locals.user.id, k, id)))
			return fail(400, {
				errors: { form: `This recurring ${k} no longer exists. Reload the page.` }
			});
		return { deleted: true };
	}
};
