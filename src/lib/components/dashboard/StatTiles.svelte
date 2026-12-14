<!--
	@component
	A month at a glance: income, spent, net, and spending compared with the month before. For the
	current month the comparison runs to the same day of last month; for an earlier month it's
	both whole months. The month switcher above the tiles picks the month (not remembered); a month
	with nothing recorded gets dashed, empty tiles and a "No data" badge. Figures are rounded to
	whole dollars.
-->
<script lang="ts">
	import ArrowDown from '@lucide/svelte/icons/arrow-down';
	import ArrowUp from '@lucide/svelte/icons/arrow-up';
	import CalendarX2 from '@lucide/svelte/icons/calendar-x-2';
	import { formatMonth } from '#lib/date-range.ts';
	import type { MonthCursor } from '#lib/month-cards.svelte.ts';
	import { formatCentsWhole } from '#lib/money.ts';
	import MonthSwitcher from './MonthSwitcher.svelte';

	let { cursor }: { cursor: MonthCursor } = $props();

	let view = $derived(cursor.view);
	let tiles = $derived(view.tiles);
	let empty = $derived(!view.hasData);

	// Change in spending vs. the month before; null when that month had none.
	let change = $derived(
		tiles.previous > 0
			? Math.round(((tiles.expenses - tiles.previous) / tiles.previous) * 100)
			: null
	);

	// Net as "+$469" / "−$1,000" (a real minus sign), rounded like the other tiles.
	let netDirection = $derived<'up' | 'down' | 'flat'>(
		empty
			? 'flat'
			: Math.round(tiles.net / 100) > 0
				? 'up'
				: Math.round(tiles.net / 100) < 0
					? 'down'
					: 'flat'
	);
	let signedNet = $derived(
		`${netDirection === 'up' ? '+' : netDirection === 'down' ? '−' : ''}${formatCentsWhole(Math.abs(tiles.net))}`
	);
	let previousName = $derived(formatMonth(view.month.subtract({ months: 1 }), { year: false }));
</script>

<!-- An empty value: a short grey bar, not a zero (nothing was recorded). -->
{#snippet na()}
	<span
		class="my-2.5 block h-2 w-12 rounded-full bg-gray-200 dark:bg-gray-700"
		role="img"
		aria-label="No data"
	></span>
{/snippet}

<section aria-label="Month at a glance" class="flex flex-col gap-2">
	<div class="flex items-center justify-between gap-2">
		<MonthSwitcher {cursor} label="Month at a glance" />
		{#if cursor.failed}
			<p class="text-xs text-gray-500 dark:text-gray-400">
				Couldn’t load {formatMonth(cursor.month)}.
				<button
					type="button"
					class="underline underline-offset-2 hover:text-gray-900 dark:hover:text-gray-100"
					onclick={() => cursor.go(cursor.month)}
				>
					Try again
				</button>
			</p>
		{:else if empty}
			<p
				class="flex items-center gap-1.5 rounded-full bg-gray-100 px-2.5 py-1 text-xs text-gray-600 dark:bg-gray-800 dark:text-gray-300"
			>
				<CalendarX2 class="size-3.5" aria-hidden="true" />
				No data for {formatMonth(view.month)}
			</p>
		{/if}
	</div>

	<dl
		class={[
			'grid grid-cols-2 gap-3 transition-opacity sm:grid-cols-4',
			cursor.loading && 'opacity-40 delay-150'
		]}
		aria-busy={cursor.loading}
	>
		<!-- Income: tinted green, the same as Net when it's positive. -->
		<div
			class={[
				'rounded-lg border p-3',
				empty
					? 'border-dashed border-gray-200 dark:border-gray-800'
					: 'border-green-200 bg-green-50 dark:border-green-900 dark:bg-green-950/40'
			]}
		>
			<dt class="text-xs text-gray-600 dark:text-gray-300">Income</dt>
			<dd class="mt-1 text-xl font-semibold tabular-nums">
				{#if empty}{@render na()}{:else}{formatCentsWhole(tiles.income)}{/if}
			</dd>
		</div>
		<div
			class={[
				'rounded-lg border border-gray-200 p-3 dark:border-gray-800',
				empty && 'border-dashed'
			]}
		>
			<dt class="text-xs text-gray-500 dark:text-gray-400">Spent</dt>
			<dd class="mt-1 text-xl font-semibold tabular-nums">
				{#if empty}{@render na()}{:else}{formatCentsWhole(tiles.expenses)}{/if}
			</dd>
		</div>
		<!-- Net: tinted green when income beats spending, red when it doesn't. The arrow badge, the
		     sign and the word carry the meaning too, so it never relies on colour alone. -->
		<div
			class={[
				'rounded-lg border p-3',
				netDirection === 'up' &&
					'border-green-200 bg-green-50 dark:border-green-900 dark:bg-green-950/40',
				netDirection === 'down' &&
					'border-red-200 bg-red-50 dark:border-red-900 dark:bg-red-950/40',
				netDirection === 'flat' && 'border-gray-200 dark:border-gray-800',
				empty && 'border-dashed'
			]}
		>
			<dt class="flex items-center justify-between gap-2 text-xs text-gray-600 dark:text-gray-300">
				Net
				{#if netDirection !== 'flat'}
					<span
						class="flex size-6 items-center justify-center rounded-full bg-gray-900 text-white dark:bg-white dark:text-gray-900"
						aria-hidden="true"
					>
						{#if netDirection === 'up'}
							<ArrowUp class="size-3.5" />
						{:else}
							<ArrowDown class="size-3.5" />
						{/if}
					</span>
				{/if}
			</dt>
			{#if empty}
				<dd class="mt-1 text-xl font-semibold">{@render na()}</dd>
			{:else}
				<dd class="mt-1 text-xl font-semibold tabular-nums">{signedNet}</dd>
				<dd class="text-xs text-gray-600 dark:text-gray-300">
					{netDirection === 'up' ? 'saved' : netDirection === 'down' ? 'overspent' : 'break-even'}
				</dd>
			{/if}
		</div>
		<div
			class={[
				'rounded-lg border border-gray-200 p-3 dark:border-gray-800',
				empty && 'border-dashed'
			]}
		>
			<dt class="text-xs text-gray-500 dark:text-gray-400">
				{#if tiles.dayOfMonth !== null}
					Spent vs. Last Month <span class="whitespace-nowrap">(by day {tiles.dayOfMonth})</span>
				{:else}
					Spent vs. {previousName} <span class="whitespace-nowrap">(full month)</span>
				{/if}
			</dt>
			<dd class="mt-1 flex items-center gap-1 text-xl font-semibold tabular-nums">
				{#if empty}
					{@render na()}
				{:else if change === null}
					<span class="text-gray-400">—</span>
				{:else}
					<!-- Spending more is the bad direction: shown with an arrow and words, not colour alone. -->
					<span
						class={change > 0
							? 'text-red-700 dark:text-red-400'
							: change < 0
								? 'text-green-700 dark:text-green-400'
								: ''}
					>
						{#if change > 0}<ArrowUp
								class="inline size-4"
								aria-hidden="true"
							/>{:else if change < 0}<ArrowDown
								class="inline size-4"
								aria-hidden="true"
							/>{/if}{Math.abs(change)}%
					</span>
					<span class="text-xs font-normal text-gray-500 dark:text-gray-400">
						{change > 0 ? 'more' : change < 0 ? 'less' : 'same'}
					</span>
				{/if}
			</dd>
		</div>
	</dl>
</section>
