<!--
	@component
	Card around one home page chart: title, optional subtitle, the chart, and an optional
	"Show as table" view with the same numbers (so nothing is only readable by colour or hover).
	With a `cursor`, the subtitle is a month switcher; the body dims while a month loads and says
	so (with a retry) if it couldn't.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { formatMonth } from '#lib/date-range.ts';
	import type { MonthCursor } from '#lib/month-cards.svelte.ts';
	import MonthSwitcher from './MonthSwitcher.svelte';

	let {
		title,
		subtitle,
		children,
		table,
		actions,
		cursor,
		class: className = ''
	}: {
		title: string;
		subtitle?: string;
		children: Snippet;
		table?: Snippet;
		/** Controls on the right of the title (e.g. a view switch). */
		actions?: Snippet;
		/** Makes the card switchable by month (see #lib/month-cards.svelte.ts). */
		cursor?: MonthCursor;
		class?: string;
	} = $props();
</script>

<section
	class="flex min-w-0 flex-col gap-3 rounded-lg border border-gray-200 p-4 dark:border-gray-800 {className}"
>
	<header class="flex items-start justify-between gap-3">
		<div class="min-w-0">
			<h2 class="text-sm font-medium">{title}</h2>
			{#if subtitle}<p class="text-xs text-gray-500 dark:text-gray-400">{subtitle}</p>{/if}
			{#if cursor}<MonthSwitcher {cursor} label="{title} month" />{/if}
		</div>
		{#if actions}{@render actions()}{/if}
	</header>
	{#if cursor?.failed}
		<p class="py-8 text-center text-sm text-gray-500 dark:text-gray-400">
			Couldn’t load {formatMonth(cursor.month)}.
			<button
				type="button"
				class="underline underline-offset-2 hover:text-gray-900 dark:hover:text-gray-100"
				onclick={() => cursor.go(cursor.month)}
			>
				Try again
			</button>
		</p>
	{:else if cursor}
		<div
			class={[
				'flex flex-1 flex-col gap-3 transition-opacity',
				cursor.loading && 'opacity-40 delay-150'
			]}
			aria-busy={cursor.loading}
		>
			{@render children()}
		</div>
	{:else}
		{@render children()}
	{/if}
	{#if table}
		<details class="text-xs">
			<summary
				class="text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-gray-100"
			>
				Show as table
			</summary>
			<div class="mt-2 overflow-x-auto">{@render table()}</div>
		</details>
	{/if}
</section>
