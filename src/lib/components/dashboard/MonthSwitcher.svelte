<!--
	@component
	"‹ Dec 2026 ›" for a home page month card, like the month header of a calendar. ‹ stops at the
	first month with any data, › at the current month. Away from the current month a "This month"
	button jumps back. The month name is announced when it changes.
-->
<script lang="ts">
	import ChevronLeft from '@lucide/svelte/icons/chevron-left';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import { formatMonth } from '#lib/date-range.ts';
	import type { MonthCursor } from '#lib/month-cards.svelte.ts';

	let { cursor, label = 'Month' }: { cursor: MonthCursor; label?: string } = $props();

	const short = (m: typeof cursor.month) =>
		new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(
			new Date(Date.UTC(m.year, m.month - 1, 1))
		);

	const arrow =
		'grid size-6 place-items-center rounded text-gray-500 transition hover:bg-gray-100 hover:text-gray-900 disabled:pointer-events-none disabled:opacity-30 dark:text-gray-400 dark:hover:bg-gray-800 dark:hover:text-gray-100';
</script>

<div class="-ml-1.5 flex items-center gap-0.5" role="group" aria-label={label}>
	<button
		type="button"
		class={arrow}
		onclick={() => cursor.previous()}
		disabled={!cursor.canGoBack}
		aria-label="Previous month"
		title="Previous month"
	>
		<ChevronLeft class="size-4" aria-hidden="true" />
	</button>
	<span
		class="min-w-[4.75rem] text-center text-xs font-medium text-gray-600 tabular-nums dark:text-gray-300"
	>
		<span aria-hidden="true">{short(cursor.month)}</span>
		<span class="sr-only" aria-live="polite">{formatMonth(cursor.month)}</span>
	</span>
	<button
		type="button"
		class={arrow}
		onclick={() => cursor.next()}
		disabled={cursor.isCurrent}
		aria-label="Next month"
		title="Next month"
	>
		<ChevronRight class="size-4" aria-hidden="true" />
	</button>
	{#if !cursor.isCurrent}
		<button
			type="button"
			class="ml-1 rounded px-1.5 py-0.5 text-xs text-gray-600 underline-offset-2 hover:underline dark:text-gray-300"
			onclick={() => cursor.reset()}
		>
			This month
		</button>
	{/if}
</div>
