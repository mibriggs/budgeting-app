<!--
	@component
	This month's spending by category as ranked horizontal bars, largest first, one hue. Bars on a
	shared baseline compare more exactly than pie slices. Every value is printed at the bar's end.
	Shows 9 rows at first, with "Show all" for the rest: this view stays laid out (invisible)
	behind the pie, so a long list would stretch the card, and the row beside it, whenever a month
	with many categories is picked. 9 rows plus the button is the most that fits beside a full
	Upcoming Payments card (5 charges) on wide screens without making the row taller.
-->
<script lang="ts">
	import { categoryIcon } from '#lib/category-icons.ts';
	import type { CategorySlice } from '#lib/dashboard.ts';
	import { formatCents } from '#lib/money.ts';

	let { rows }: { rows: CategorySlice[] } = $props();

	/** Rows shown before "Show all" (see above). */
	const VISIBLE = 9;

	let max = $derived(rows.reduce((m, r) => Math.max(m, r.cents), 0));
	// Collapses again when the rows change (another month picked).
	let showAll = $derived.by(() => {
		void rows;
		return false;
	});
	let shown = $derived(showAll ? rows : rows.slice(0, VISIBLE));
</script>

<ul class="flex flex-col gap-2 text-sm" aria-label="Categories, largest first">
	{#each shown as row (row.name)}
		{@const Icon = categoryIcon(row.icon)}
		<li class="grid grid-cols-[minmax(0,9rem)_1fr_auto] items-center gap-3">
			<span class="flex min-w-0 items-center gap-1.5">
				<Icon class="size-3.5 shrink-0 text-gray-500" aria-hidden="true" />
				<span class="truncate">{row.name}</span>
			</span>
			<!-- 10px bar (well under the 24px cap), rounded at the data end, square at the baseline. -->
			<span class="h-2.5" aria-hidden="true">
				<span
					class="block h-full rounded-r bg-(--chart-1)"
					style:width="{max > 0 ? Math.max((row.cents / max) * 100, 1) : 0}%"
				></span>
			</span>
			<span class="text-right tabular-nums">{formatCents(row.cents)}</span>
		</li>
	{/each}
</ul>
{#if rows.length > VISIBLE}
	<button
		type="button"
		class="mt-3 text-xs text-gray-600 underline-offset-2 hover:underline dark:text-gray-300"
		aria-expanded={showAll}
		onclick={() => (showAll = !showAll)}
	>
		{showAll ? 'Show fewer' : `Show all ${rows.length}`}
	</button>
{/if}
