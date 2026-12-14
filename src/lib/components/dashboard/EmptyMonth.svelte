<!--
	@component
	Empty state for a month card when the month picked has nothing to show: a calendar icon in a
	muted circle, a short title and one line of detail, inside a dashed outline so it reads as
	"no data" rather than a zero.
-->
<script lang="ts">
	import CalendarX2 from '@lucide/svelte/icons/calendar-x-2';

	let { title, detail }: { title: string; detail?: string } = $props();
</script>

<div
	class="flex flex-1 flex-col items-center justify-center gap-2 rounded-md border border-dashed border-gray-300 px-4 py-8 text-center dark:border-gray-700"
>
	<span class="grid size-9 place-items-center rounded-full bg-gray-100 dark:bg-gray-800">
		<CalendarX2 class="size-4 text-gray-500 dark:text-gray-400" aria-hidden="true" />
	</span>
	<p class="text-sm font-medium text-gray-700 dark:text-gray-200">{title}</p>
	{#if detail}<p class="max-w-64 text-xs text-gray-500 dark:text-gray-400">{detail}</p>{/if}
</div>
