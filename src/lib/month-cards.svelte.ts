// Month switching for the home page's month cards (tiles, Spending by Category, Budgets, Credit
// Cards). Each card has its own `MonthCursor`, so one can show last month while the others stay
// on this one. They share a `MonthSource`, which fetches each earlier month once from
// GET /api/month. Nothing is saved: a reload starts every card on the current month again.

import { untrack } from 'svelte';
import { Temporal, type PlainYearMonth } from '#lib/dates.ts';
import type { MonthView } from '#lib/server/budget/month-view.ts';
import { decode } from '#lib/wire.ts';

export class MonthSource {
	// Not reactive on purpose: cursors react to `version`, not to each entry.
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	#cache = new Map<string, Promise<MonthView>>();
	#getCurrent: () => MonthView;
	/** Goes up when cached months are dropped, so cursors on an earlier month fetch it again. */
	version = $state(0);

	constructor(
		getCurrent: () => MonthView,
		readonly min: () => PlainYearMonth
	) {
		this.#getCurrent = getCurrent;
	}

	/** The current month, from the page load (kept up to date when the page reloads its data). */
	get current() {
		return this.#getCurrent();
	}

	load(month: PlainYearMonth): Promise<MonthView> {
		const key = month.toString();
		let pending = this.#cache.get(key);
		if (!pending) {
			pending = fetch(`/api/month?month=${key}`).then(async (response) => {
				if (!response.ok) throw new Error(`GET /api/month: ${response.status}`);
				return decode<MonthView>(await response.text());
			});
			// A failed fetch isn't kept, so the next try asks again.
			pending.catch(() => this.#cache.delete(key));
			this.#cache.set(key, pending);
		}
		return pending;
	}

	/** Drop cached months (the page's data changed, e.g. an expense was added). */
	clear() {
		this.#cache.clear();
		this.version++;
	}
}

export class MonthCursor {
	#source: MonthSource;
	/** The month picked; null means "the current month", whatever that is right now. */
	#picked = $state<PlainYearMonth | null>(null);
	#fetched = $state<MonthView | null>(null);
	#request = 0;
	loading = $state(false);
	failed = $state(false);

	constructor(source: MonthSource) {
		this.#source = source;
		// Fetch the picked month again when the source drops its cache.
		$effect(() => {
			void source.version;
			const picked = untrack(() => this.#picked);
			if (picked) untrack(() => this.#show(picked));
		});
	}

	/** The month shown (as picked; its data may still be loading). */
	month = $derived.by(() => this.#picked ?? this.#source.current.month);
	isCurrent = $derived(this.#picked === null);
	canGoBack = $derived.by(
		() => Temporal.PlainYearMonth.compare(this.month, this.#source.min()) > 0
	);
	/**
	 * The data to draw. While another month loads this stays on the last one shown (the card
	 * dims it), so the card doesn't jump.
	 */
	view = $derived.by(() =>
		this.#picked === null ? this.#source.current : (this.#fetched ?? this.#source.current)
	);

	previous() {
		if (this.canGoBack) this.go(this.month.subtract({ months: 1 }));
	}

	next() {
		if (!this.isCurrent) this.go(this.month.add({ months: 1 }));
	}

	reset() {
		this.go(this.#source.current.month);
	}

	go(month: PlainYearMonth) {
		const current = this.#source.current.month;
		if (Temporal.PlainYearMonth.compare(month, current) >= 0) {
			this.#request++;
			this.#picked = null;
			this.#fetched = null;
			this.loading = false;
			this.failed = false;
			return;
		}
		this.#picked = month;
		this.#show(month);
	}

	async #show(month: PlainYearMonth) {
		const request = ++this.#request;
		this.loading = true;
		this.failed = false;
		try {
			const view = await this.#source.load(month);
			if (request !== this.#request) return; // Another month was picked meanwhile.
			this.#fetched = view;
		} catch {
			if (request !== this.#request) return;
			this.failed = true;
		} finally {
			if (request === this.#request) this.loading = false;
		}
	}
}
