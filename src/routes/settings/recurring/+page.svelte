<!--
	Settings → Recurring: expenses (rent, subscriptions) and income (paychecks) that repeat. A list
	sorted by next date, and an add/edit dialog with a type (Expense | Income, when adding), one or
	more cadences (start date + every N days/weeks/months/years), an optional end date, a reminder
	time, pause and delete. Each is added to your expenses or income on the day it's due; past
	ones are never added.
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import { Dialog, Select, Switch } from 'bits-ui';
	import { toast } from 'svelte-sonner';
	import Bell from '@lucide/svelte/icons/bell';
	import Check from '@lucide/svelte/icons/check';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import Minus from '@lucide/svelte/icons/minus';
	import Plus from '@lucide/svelte/icons/plus';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import DatePicker from '#lib/components/DatePicker.svelte';
	import PaymentMethodIcon from '#lib/components/PaymentMethodIcon.svelte';
	import { last4Label } from '#lib/payment-methods.ts';
	import { categoryIcon } from '#lib/category-icons.ts';
	import { Temporal, type PlainDate } from '#lib/dates.ts';
	import { formatCents, formatCentsWhole } from '#lib/money.ts';
	import {
		RECURRING_FIELD,
		type RecurringErrors,
		type RecurringKind,
		type RecurringPayload
	} from '#lib/recurring-input.ts';
	import {
		INTERVAL_UNITS,
		MAX_INTERVAL,
		chargesPerMonth,
		clampsInShortMonths,
		describeSchedule,
		ordinal,
		unitLabel,
		upcoming,
		type IntervalUnit
	} from '#lib/recurring-schedule.ts';
	import type { RecurringItem } from '#lib/server/budget/recurring.ts';
	import { MAX_NAME_LENGTH, MAX_NOTES_LENGTH, parseAmount } from '#lib/transaction-input.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const today = $derived(data.today);

	// Reminders go out on the hour you pick (within a few minutes; cron-job.org calls every 5); default noon.
	const DEFAULT_REMIND_HOUR = 12;
	function hourLabel(h: number): string {
		if (h === 0) return '12 AM (midnight)';
		if (h === 12) return '12 PM (noon)';
		return `${h % 12} ${h < 12 ? 'AM' : 'PM'}`;
	}
	const HOURS = Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: hourLabel(h) }));
	// Start and end dates can be up to 10 years either side of today.
	const dateMin = $derived(today.subtract({ years: 10 }).with({ month: 1, day: 1 }));
	const dateMax = $derived(today.add({ years: 10 }).with({ month: 12, day: 31 }));

	const nextOf = (i: RecurringItem) => upcoming(i.cadences, today, 1, i.endDate)[0]?.date ?? null;
	const monthlyCents = (i: RecurringItem) =>
		Math.round(i.cadences.reduce((s, c) => s + chargesPerMonth(c), 0) * i.amountCents);

	// Active ones by next charge; paused and ended ones after.
	const rows = $derived(
		data.items
			.map((i) => ({ ...i, next: i.paused ? null : nextOf(i) }))
			.sort((a, b) => {
				if (!a.next || !b.next) return a.next ? -1 : b.next ? 1 : a.name.localeCompare(b.name);
				return Temporal.PlainDate.compare(a.next, b.next) || a.name.localeCompare(b.name);
			})
	);
	// One section per type (expenses first), each with its own monthly total. Empty ones are
	// left out; the single Add button above covers both.
	const sections = $derived(
		(
			[
				{ kind: 'expense', title: 'Expenses' },
				{ kind: 'income', title: 'Income' }
			] as const
		)
			.map((s) => {
				const items = rows.filter((r) => r.kind === s.kind);
				const active = items.filter((r) => r.next);
				return {
					...s,
					items,
					active: active.length,
					monthly: active.reduce((sum, r) => sum + monthlyCents(r), 0)
				};
			})
			.filter((s) => s.items.length > 0)
	);

	function whenLabel(date: PlainDate): string {
		const days = today.until(date).days;
		if (days === 0) return 'Today';
		if (days === 1) return 'Tomorrow';
		if (days < 7) return date.toLocaleString('en-US', { weekday: 'long' });
		return short(date);
	}
	const short = (date: PlainDate) =>
		date.toLocaleString('en-US', {
			month: 'short',
			day: 'numeric',
			year: date.year === today.year ? undefined : 'numeric'
		});

	// ---------------------------------------------------------------------------
	// Add / edit dialog

	type CadenceDraft = {
		key: number;
		id: string | null;
		start: PlainDate | null;
		count: number;
		unit: IntervalUnit;
	};
	type Form = {
		kind: RecurringKind;
		id: string | null;
		name: string;
		amount: string;
		categoryId: string;
		cadences: CadenceDraft[];
		hasEnd: boolean;
		end: PlainDate | null;
		paused: boolean;
		notes: string;
		/** Bits Select works with strings, so the hour is kept as one here. */
		remindHour: string;
		/** '' = not recorded. */
		paymentMethodId: string;
	};

	let open = $state(false);
	let confirmDelete = $state(false);
	let submitted = $state(false);
	let pending = $state(false);
	let serverErrors = $state<RecurringErrors>({});
	let key = 0;
	const blankCadence = (): CadenceDraft => ({
		key: ++key,
		id: null,
		start: untrack(() => today),
		count: 1,
		unit: 'month'
	});
	const blankForm = (): Form => ({
		kind: 'expense',
		id: null,
		name: '',
		amount: '',
		categoryId: '',
		cadences: [blankCadence()],
		hasEnd: false,
		end: null,
		paused: false,
		notes: '',
		remindHour: String(DEFAULT_REMIND_HOUR),
		paymentMethodId: ''
	});
	let form = $state<Form>(blankForm());
	// The item being edited, for its category when that category has since been archived.
	let editing = $state<RecurringItem | null>(null);

	function openAdd() {
		form = blankForm();
		editing = null;
		submitted = false;
		confirmDelete = false;
		serverErrors = {};
		open = true;
	}

	function openEdit(i: RecurringItem) {
		form = {
			kind: i.kind,
			id: i.id,
			name: i.name,
			amount: (i.amountCents / 100).toFixed(2),
			categoryId: i.category.id,
			cadences: i.cadences.map((c) => ({
				key: ++key,
				id: c.id,
				start: c.startDate,
				count: c.count,
				unit: c.unit
			})),
			hasEnd: i.endDate !== null,
			end: i.endDate,
			paused: i.paused,
			notes: i.notes,
			remindHour: String(Math.floor(i.remindAtMinutes / 60)),
			// A removed method is never kept (removing one clears it); treat one as not recorded.
			paymentMethodId: i.paymentMethod && !i.paymentMethod.archived ? i.paymentMethod.id : ''
		};
		editing = i;
		submitted = false;
		confirmDelete = false;
		serverErrors = {};
		open = true;
	}

	/** Switching type (adding only): categories differ, so the picked one is cleared. */
	function setKind(kind: RecurringKind) {
		if (form.kind === kind) return;
		form.kind = kind;
		form.categoryId = '';
		form.paymentMethodId = '';
	}
	/** "charge" for expenses, "deposit" for income, in hints and messages. */
	const noun = $derived(form.kind === 'expense' ? 'charge' : 'deposit');
	const Noun = $derived(form.kind === 'expense' ? 'Charge' : 'Deposit');

	// Categories to pick from: active ones of the type, plus the edited item's own if it's been
	// archived.
	const categories = $derived(
		editing?.category.archived
			? [...data.categories[form.kind], editing.category]
			: data.categories[form.kind]
	);
	const selectedCategory = $derived(categories.find((c) => c.id === form.categoryId));

	// Payment methods to pick from (removed ones are left out).
	const methods = $derived(data.paymentMethods);
	const selectedMethod = $derived(methods.find((m) => m.id === form.paymentMethodId));

	// The form as a schedule, when it's complete enough to preview.
	const cadences = $derived(
		form.cadences.flatMap((c) =>
			c.start && c.count >= 1 && c.count <= MAX_INTERVAL
				? [{ startDate: c.start, count: c.count, unit: c.unit }]
				: []
		)
	);
	const endDate = $derived(form.hasEnd ? form.end : null);
	const amountCents = $derived(parseAmount(form.amount));
	const preview = $derived(
		cadences.length === form.cadences.length ? upcoming(cadences, today, 4, endDate) : []
	);
	const clamps = $derived(cadences.filter(clampsInShortMonths));
	// Charges before today are never added, even when the start date is in the past.
	const startsInPast = $derived(
		!form.id && cadences.some((c) => Temporal.PlainDate.compare(c.startDate, today) < 0)
	);

	// Checked here first; the server checks again (src/lib/recurring-input.ts).
	const errors = $derived.by(() => {
		const e: Record<string, string> = {};
		if (!form.name.trim()) e.name = 'Enter a name.';
		if (amountCents === null) e.amount = 'Enter an amount like 15 or 15.49.';
		if (!form.categoryId) e.category = 'Pick a category.';
		form.cadences.forEach((c) => {
			if (!c.start) e[`start-${c.key}`] = 'Pick a start date.';
			if (!(Number.isInteger(c.count) && c.count >= 1 && c.count <= MAX_INTERVAL))
				e[`count-${c.key}`] = `Use 1 to ${MAX_INTERVAL}.`;
		});
		if (form.hasEnd) {
			if (!endDate) e.end = 'Pick an end date.';
			else if (cadences.some((c) => Temporal.PlainDate.compare(endDate, c.startDate) < 0))
				e.end = 'The end date can’t be before a start date.';
		}
		return e;
	});
	const show = (k: string): string | undefined =>
		(submitted ? errors[k] : undefined) ?? serverErrors[k as keyof RecurringErrors];

	// What Save sends (see src/lib/recurring-input.ts).
	const payload = $derived(
		JSON.stringify({
			kind: form.kind,
			id: form.id,
			name: form.name,
			amount: form.amount,
			categoryId: form.categoryId,
			cadences: form.cadences.map((c) => ({
				id: c.id,
				startDate: c.start?.toString() ?? '',
				count: c.count,
				unit: c.unit
			})),
			endDate: form.hasEnd ? (form.end?.toString() ?? '') : null,
			paused: form.paused,
			remindAtMinutes: Number(form.remindHour) * 60,
			notes: form.notes,
			paymentMethodId: form.kind === 'expense' ? form.paymentMethodId : ''
		} satisfies RecurringPayload)
	);

	const input =
		'w-full rounded-md border-gray-300 bg-white text-sm text-gray-900 focus:border-gray-500 focus:ring-gray-500 aria-invalid:border-red-500 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100';
	const fieldLabel = 'text-sm font-medium';
	const errorText = 'text-xs text-red-700 dark:text-red-400';
	const stepButton =
		'grid size-8 shrink-0 place-items-center text-gray-600 hover:bg-gray-100 disabled:opacity-30 dark:text-gray-300 dark:hover:bg-gray-800';
	const switchRoot =
		'inline-flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gray-500 data-[state=checked]:bg-gray-900 data-[state=unchecked]:bg-gray-300 dark:data-[state=checked]:bg-white dark:data-[state=unchecked]:bg-gray-700';
	const switchThumb =
		'block size-4 rounded-full bg-white shadow-sm transition-transform data-[state=checked]:translate-x-4 dark:data-[state=checked]:bg-gray-900';
</script>

<svelte:head>
	<title>Recurring · Settings · CentJar</title>
</svelte:head>

<section aria-labelledby="section-title">
	<div class="flex flex-wrap items-end justify-between gap-3">
		<div>
			<h2 id="section-title" class="text-lg font-semibold">Recurring</h2>
			<p class="text-sm text-gray-500 dark:text-gray-400">
				Expenses and income that repeat, like rent, subscriptions or a paycheck. Each one is added
				to your expenses or income on the day it’s due.
			</p>
		</div>
		<button
			type="button"
			onclick={openAdd}
			class="flex items-center gap-1.5 rounded-md bg-gray-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-gray-700 dark:bg-white dark:text-gray-900 dark:hover:bg-gray-200"
		>
			<Plus class="size-4" aria-hidden="true" />
			Add recurring
		</button>
	</div>

	{#if rows.length === 0}
		<p
			class="mt-4 rounded-lg border border-dashed border-gray-300 p-6 text-center text-sm text-gray-500 dark:border-gray-700"
		>
			Nothing recurring yet. Add rent, subscriptions, a paycheck or anything else that repeats.
		</p>
	{:else}
		{#each sections as section (section.kind)}
			<section aria-labelledby="recurring-{section.kind}" class="mt-5 first-of-type:mt-4">
				<div
					class="flex items-baseline justify-between gap-3 border-b border-gray-200 pb-1.5 dark:border-gray-800"
				>
					<h3 id="recurring-{section.kind}" class="text-sm font-semibold">{section.title}</h3>
					<p class="text-xs text-gray-500 tabular-nums dark:text-gray-400">
						{#if section.active > 0}
							About
							<span
								class={[
									'font-semibold',
									section.kind === 'income'
										? 'text-green-700 dark:text-green-400'
										: 'text-gray-900 dark:text-gray-100'
								]}>{formatCentsWhole(section.monthly)}</span
							>
							a month · {section.active} active
						{:else}
							None active
						{/if}
					</p>
				</div>
				<ul
					class="mt-2 divide-y divide-gray-100 overflow-hidden rounded-lg border border-gray-200 dark:divide-gray-800 dark:border-gray-800"
				>
					{#each section.items as r (r.id)}
						{@const Icon = categoryIcon(r.category.icon)}
						{@const soon = r.next && today.until(r.next).days <= 1}
						<li>
							<button
								type="button"
								onclick={() => openEdit(r)}
								class="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-gray-50 dark:hover:bg-gray-900"
								data-no-press
							>
								<span
									class={[
										'grid size-8 shrink-0 place-items-center rounded-full bg-gray-100 dark:bg-gray-800',
										!r.next && 'opacity-50'
									]}
								>
									<Icon class="size-4 text-gray-600 dark:text-gray-300" aria-hidden="true" />
								</span>
								<span class="flex min-w-0 flex-1 flex-col">
									<span class={['truncate text-sm font-medium', !r.next && 'text-gray-500']}>
										{r.name}
									</span>
									<span class="truncate text-xs text-gray-500 dark:text-gray-400">
										{[
											describeSchedule(r.cadences),
											r.endDate && `until ${short(r.endDate)}`,
											r.category.name,
											r.paymentMethod &&
												[r.paymentMethod.name, last4Label(r.paymentMethod.last4)]
													.filter(Boolean)
													.join(' ')
										]
											.filter(Boolean)
											.join(' · ')}
									</span>
								</span>
								<span class="flex shrink-0 flex-col items-end">
									<span
										class={[
											'text-sm tabular-nums',
											!r.next
												? 'text-gray-500'
												: r.kind === 'income' && 'text-green-700 dark:text-green-400'
										]}
									>
										{#if r.kind === 'income'}<span class="sr-only">Income </span>+{/if}{formatCents(
											r.amountCents
										)}
									</span>
									{#if r.paused}
										<span
											class="rounded-full bg-gray-100 px-1.5 text-xs text-gray-600 dark:bg-gray-800 dark:text-gray-300"
										>
											Paused
										</span>
									{:else if r.next}
										<span
											class={[
												'text-xs',
												soon
													? 'font-medium text-gray-900 dark:text-gray-100'
													: 'text-gray-500 dark:text-gray-400'
											]}
										>
											{whenLabel(r.next)}
										</span>
									{:else}
										<span class="text-xs text-gray-500">Ended</span>
									{/if}
								</span>
							</button>
						</li>
					{/each}
				</ul>
			</section>
		{/each}
	{/if}

	<p class="mt-3 flex items-start gap-1.5 text-xs text-gray-500 dark:text-gray-400">
		<Bell class="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
		<span>
			You’ll get a reminder the day before and the day of, at the time you pick, on devices with
			<a
				href={resolve('/settings/notifications')}
				class="underline hover:text-gray-900 dark:hover:text-gray-100">notifications turned on</a
			>.
		</span>
	</p>
</section>

<Dialog.Root bind:open>
	<Dialog.Portal>
		<Dialog.Overlay class="fixed inset-0 z-50 bg-black/40" />
		<Dialog.Content
			class="fixed top-1/2 left-1/2 z-50 max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md -translate-1/2 overflow-y-auto rounded-lg border border-gray-200 bg-white p-5 text-gray-900 shadow-xl outline-none dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
		>
			<Dialog.Title class="text-base font-semibold">
				{form.id ? 'Edit' : 'Add'} recurring {form.kind}
			</Dialog.Title>

			<form
				method="post"
				action="?/save"
				class="mt-4 flex flex-col gap-4"
				novalidate
				use:enhance={({ action, cancel }) => {
					const deleting = action.search.includes('delete');
					const kind = form.kind;
					if (!deleting) {
						submitted = true;
						if (Object.keys(errors).length > 0) return cancel();
					}
					pending = true;
					serverErrors = {};
					const name = form.name.trim();
					return async ({ result, update }) => {
						pending = false;
						if (result.type === 'success') {
							open = false;
							if (deleting) {
								toast.success(`Deleted ${name}.`, {
									description:
										kind === 'expense'
											? 'Charges already added stay in your expenses.'
											: 'Deposits already added stay in your income.'
								});
							} else {
								const saved = result.data?.saved as
									| { name: string; kind: RecurringKind; created: boolean; added: number }
									| undefined;
								toast.success(
									saved?.created ? `Added ${saved.name}.` : `Saved ${saved?.name ?? name}.`,
									{
										description: saved?.added
											? saved.kind === 'expense'
												? 'Today’s charge was added to your expenses.'
												: 'Today’s deposit was added to your income.'
											: undefined
									}
								);
							}
							await update({ reset: false });
						} else if (result.type === 'failure') {
							serverErrors = (result.data?.errors as RecurringErrors) ?? {};
						} else if (result.type === 'error') {
							serverErrors = {
								form: navigator.onLine
									? 'Something went wrong. Please try again.'
									: 'You’re offline. Saving needs a connection.'
							};
						} else {
							await update();
						}
					};
				}}
			>
				<input type="hidden" name={RECURRING_FIELD} value={payload} />

				{#if !form.id}
					<!-- Type: a two-option radio group styled as a segmented switch (as in the add
					     transaction dialog). Fixed once saved. -->
					<fieldset
						class="grid grid-cols-2 gap-0.5 rounded-md border border-gray-200 p-0.5 dark:border-gray-700"
					>
						<legend class="sr-only">Type</legend>
						{#each [['expense', 'Expense'], ['income', 'Income']] as const as [value, text] (value)}
							<label
								class="cursor-pointer rounded px-3 py-1.5 text-center text-sm font-medium text-gray-600 transition hover:text-gray-900 has-checked:bg-gray-900 has-checked:text-white has-focus-visible:ring-2 has-focus-visible:ring-gray-400 dark:text-gray-400 dark:hover:text-gray-100 dark:has-checked:bg-white dark:has-checked:text-gray-900"
							>
								<input
									type="radio"
									name="r-kind"
									{value}
									checked={form.kind === value}
									onchange={() => setKind(value)}
									class="sr-only"
								/>
								{text}
							</label>
						{/each}
					</fieldset>
				{/if}

				<div class="flex flex-col gap-1">
					<label for="r-name" class={fieldLabel}>Name</label>
					<input
						id="r-name"
						autocapitalize="words"
						bind:value={form.name}
						maxlength={MAX_NAME_LENGTH}
						autocomplete="off"
						placeholder={form.kind === 'expense' ? 'e.g. Rent' : 'e.g. Paycheck'}
						class={input}
						aria-invalid={show('name') ? true : undefined}
					/>
					{#if show('name')}<p class={errorText}>{show('name')}</p>{/if}
				</div>

				<div class="grid grid-cols-2 gap-3">
					<div class="flex flex-col gap-1">
						<label for="r-amount" class={fieldLabel}>Amount</label>
						<div class="relative">
							<span
								class="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm text-gray-500"
								aria-hidden="true">$</span
							>
							<input
								id="r-amount"
								bind:value={form.amount}
								inputmode="decimal"
								autocomplete="off"
								placeholder="0.00"
								class="{input} pl-7 tabular-nums"
								aria-invalid={show('amount') ? true : undefined}
							/>
						</div>
						{#if show('amount')}<p class={errorText}>{show('amount')}</p>{/if}
					</div>

					<div class="flex flex-col gap-1">
						<span id="r-category-label" class={fieldLabel}>Category</span>
						<Select.Root
							type="single"
							bind:value={form.categoryId}
							items={categories.map((c) => ({ value: c.id, label: c.name }))}
						>
							<!-- data-no-press: a field, not a button, so it skips the press-to-shrink effect. -->
							<Select.Trigger
								data-no-press
								class="{input} flex items-center gap-2 border px-3 py-2 text-left"
								aria-labelledby="r-category-label"
								aria-invalid={show('category') ? true : undefined}
							>
								{#if selectedCategory}
									{@const Icon = categoryIcon(selectedCategory.icon)}
									<Icon class="size-4 shrink-0 text-gray-500" aria-hidden="true" />
									<span class="truncate">{selectedCategory.name}</span>
								{:else}
									<span class="truncate text-gray-400">Pick one</span>
								{/if}
								<ChevronDown class="ml-auto size-4 shrink-0 text-gray-500" aria-hidden="true" />
							</Select.Trigger>
							<Select.Portal>
								<Select.Content
									sideOffset={4}
									class="z-60 max-h-72 w-(--bits-select-anchor-width) min-w-48 overflow-y-auto rounded-md border border-gray-200 bg-white p-1 text-sm shadow-lg outline-none dark:border-gray-700 dark:bg-gray-900"
								>
									<Select.Viewport>
										{#each categories as category (category.id)}
											{@const Icon = categoryIcon(category.icon)}
											<Select.Item
												value={category.id}
												label={category.name}
												class="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 data-highlighted:bg-gray-100 dark:data-highlighted:bg-gray-800"
											>
												{#snippet children({ selected })}
													<Icon class="size-4 shrink-0 text-gray-500" aria-hidden="true" />
													<span class="truncate">{category.name}</span>
													{#if 'archived' in category && category.archived}
														<span class="text-xs text-gray-500">(archived)</span>
													{/if}
													{#if selected}<Check class="ml-auto size-4" aria-hidden="true" />{/if}
												{/snippet}
											</Select.Item>
										{/each}
									</Select.Viewport>
								</Select.Content>
							</Select.Portal>
						</Select.Root>
						{#if show('category')}<p class={errorText}>{show('category')}</p>{/if}
					</div>
				</div>

				<!-- Expenses only. Copied onto each charge, like "Paid with" when adding an expense. -->
				{#if form.kind === 'expense'}
					<div class="flex flex-col gap-1">
						<span id="r-paid-label" class={fieldLabel}>
							Paid with <span class="font-normal text-gray-500">(optional)</span>
						</span>
						<Select.Root
							type="single"
							bind:value={form.paymentMethodId}
							items={[
								{ value: '', label: 'Not recorded' },
								...methods.map((m) => ({ value: m.id, label: m.name }))
							]}
						>
							<Select.Trigger
								data-no-press
								class="{input} flex items-center gap-2 border px-3 py-2 text-left"
								aria-labelledby="r-paid-label"
								aria-invalid={show('paymentMethod') ? true : undefined}
							>
								{#if selectedMethod}
									<PaymentMethodIcon
										kind={selectedMethod.kind}
										class="size-4 shrink-0 text-gray-500"
									/>
									<span class="truncate">{selectedMethod.name}</span>
									{#if selectedMethod.last4}
										<span class="shrink-0 text-gray-500 tabular-nums"
											>{last4Label(selectedMethod.last4)}</span
										>
									{/if}
								{:else}
									<span class="text-gray-400">Not recorded</span>
								{/if}
								<ChevronDown class="ml-auto size-4 shrink-0 text-gray-500" aria-hidden="true" />
							</Select.Trigger>
							<Select.Portal>
								<Select.Content
									sideOffset={4}
									class="z-60 max-h-72 w-(--bits-select-anchor-width) min-w-48 overflow-y-auto rounded-md border border-gray-200 bg-white p-1 text-sm shadow-lg outline-none dark:border-gray-700 dark:bg-gray-900"
								>
									<Select.Viewport>
										<Select.Item
											value=""
											label="Not recorded"
											class="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 data-highlighted:bg-gray-100 dark:data-highlighted:bg-gray-800"
										>
											{#snippet children({ selected })}
												<span class="text-gray-500">Not recorded</span>
												{#if selected}<Check class="ml-auto size-4" aria-hidden="true" />{/if}
											{/snippet}
										</Select.Item>
										{#each methods as m (m.id)}
											<Select.Item
												value={m.id}
												label={m.name}
												class="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 data-highlighted:bg-gray-100 dark:data-highlighted:bg-gray-800"
											>
												{#snippet children({ selected })}
													<PaymentMethodIcon kind={m.kind} class="size-4 shrink-0 text-gray-500" />
													<span class="truncate">{m.name}</span>
													{#if m.last4}
														<span class="shrink-0 text-xs text-gray-500 tabular-nums"
															>{last4Label(m.last4)}</span
														>
													{/if}
													{#if selected}<Check class="ml-auto size-4" aria-hidden="true" />{/if}
												{/snippet}
											</Select.Item>
										{/each}
									</Select.Viewport>
								</Select.Content>
							</Select.Portal>
						</Select.Root>
						{#if show('paymentMethod')}
							<p class={errorText}>{show('paymentMethod')}</p>
						{:else}
							<p class="text-xs text-gray-500 dark:text-gray-400">Added to each charge.</p>
						{/if}
					</div>
				{/if}

				<!-- Schedule: one or more cadences -->
				<fieldset class="flex flex-col gap-2">
					<legend class="{fieldLabel} mb-1">Repeats</legend>
					{#each form.cadences as c, i (c.key)}
						<div
							class="flex flex-col gap-2 rounded-lg border border-gray-200 p-3 dark:border-gray-700"
							role="group"
							aria-label="Cadence {i + 1}"
						>
							<div class="flex items-center gap-2">
								<span
									id="start-label-{c.key}"
									class="w-11 shrink-0 text-sm text-gray-600 dark:text-gray-400">Starts</span
								>
								<div class="min-w-0 flex-1">
									<DatePicker
										bind:value={c.start}
										labelledby="start-label-{c.key}"
										min={dateMin}
										max={dateMax}
										invalid={Boolean(show(`start-${c.key}`))}
										class="py-1.5"
									/>
								</div>
								{#if form.cadences.length > 1}
									<button
										type="button"
										onclick={() => (form.cadences = form.cadences.filter((x) => x !== c))}
										class="grid size-8 shrink-0 place-items-center rounded-md text-gray-500 hover:bg-gray-100 hover:text-red-700 dark:hover:bg-gray-800 dark:hover:text-red-400"
										aria-label="Remove cadence {i + 1}"
									>
										<Trash2 class="size-4" aria-hidden="true" />
									</button>
								{/if}
							</div>
							<div class="flex items-center gap-2">
								<span
									id="every-{c.key}"
									class="w-11 shrink-0 text-sm text-gray-600 dark:text-gray-400">Every</span
								>
								<!-- Stepper: − [n] + (the number can also be typed) -->
								<div
									class="flex items-center overflow-hidden rounded-md border border-gray-300 dark:border-gray-700"
								>
									<button
										type="button"
										class={stepButton}
										disabled={c.count <= 1}
										onclick={() => (c.count = Math.max(1, c.count - 1))}
										aria-label="Fewer"
									>
										<Minus class="size-3.5" aria-hidden="true" />
									</button>
									<input
										type="number"
										inputmode="numeric"
										min="1"
										max={MAX_INTERVAL}
										bind:value={c.count}
										aria-labelledby="every-{c.key}"
										aria-invalid={show(`count-${c.key}`) ? true : undefined}
										class="w-9 [appearance:textfield] border-0 bg-transparent px-0 text-center text-sm tabular-nums focus:ring-0 [&::-webkit-inner-spin-button]:appearance-none"
									/>
									<button
										type="button"
										class={stepButton}
										disabled={c.count >= MAX_INTERVAL}
										onclick={() => (c.count = Math.min(MAX_INTERVAL, (c.count || 0) + 1))}
										aria-label="More"
									>
										<Plus class="size-3.5" aria-hidden="true" />
									</button>
								</div>
								<select
									bind:value={c.unit}
									aria-label="Unit"
									class="{input} w-auto min-w-0 flex-1 py-1.5 pr-8 pl-2.5"
								>
									{#each INTERVAL_UNITS as unit (unit)}
										<option value={unit}>{unitLabel(unit, c.count)}</option>
									{/each}
								</select>
							</div>
							{#if show(`start-${c.key}`) || show(`count-${c.key}`)}
								<p class={errorText}>{show(`start-${c.key}`) ?? show(`count-${c.key}`)}</p>
							{/if}
						</div>
					{/each}
					<button
						type="button"
						onclick={() => form.cadences.push(blankCadence())}
						class="flex w-fit items-center gap-1.5 rounded-md px-2 py-1 text-sm font-medium text-gray-700 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-800"
					>
						<Plus class="size-4" aria-hidden="true" />
						Add another cadence
					</button>
					{#if show('cadences')}<p class={errorText}>{show('cadences')}</p>{/if}
				</fieldset>

				<!-- End date -->
				<div class="flex flex-col gap-1">
					<div class="flex items-center gap-2">
						<Switch.Root id="r-has-end" bind:checked={form.hasEnd} class={switchRoot}>
							<Switch.Thumb class={switchThumb} />
						</Switch.Root>
						<label for="r-has-end" class="text-sm">Ends on a date</label>
					</div>
					{#if form.hasEnd}
						<span id="r-end-label" class="sr-only">End date</span>
						<DatePicker
							bind:value={form.end}
							labelledby="r-end-label"
							min={dateMin}
							max={dateMax}
							invalid={Boolean(show('end'))}
							placeholder="Pick the last day"
							class="py-1.5"
						/>
						{#if show('end')}<p class={errorText}>{show('end')}</p>{/if}
					{/if}
				</div>

				<!-- Reminder time -->
				<div class="flex flex-col gap-1">
					<span id="r-remind-label" class={fieldLabel}>Reminder time</span>
					<Select.Root type="single" bind:value={form.remindHour} items={HOURS}>
						<!-- data-no-press: a field, not a button, so it skips the press-to-shrink effect. -->
						<Select.Trigger
							data-no-press
							class="{input} flex items-center gap-2 border px-3 py-2 text-left"
							aria-labelledby="r-remind-label"
							aria-describedby="r-remind-help"
						>
							<Bell class="size-4 shrink-0 text-gray-500" aria-hidden="true" />
							<span class="truncate">{hourLabel(Number(form.remindHour))}</span>
							<ChevronDown class="ml-auto size-4 shrink-0 text-gray-500" aria-hidden="true" />
						</Select.Trigger>
						<Select.Portal>
							<Select.Content
								sideOffset={4}
								class="z-60 max-h-72 w-(--bits-select-anchor-width) min-w-48 overflow-y-auto rounded-md border border-gray-200 bg-white p-1 text-sm shadow-lg outline-none dark:border-gray-700 dark:bg-gray-900"
							>
								<Select.Viewport>
									{#each HOURS as hour (hour.value)}
										<Select.Item
											value={hour.value}
											label={hour.label}
											class="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 tabular-nums data-highlighted:bg-gray-100 dark:data-highlighted:bg-gray-800"
										>
											{#snippet children({ selected })}
												<span>{hour.label}</span>
												{#if selected}<Check class="ml-auto size-4" aria-hidden="true" />{/if}
											{/snippet}
										</Select.Item>
									{/each}
								</Select.Viewport>
							</Select.Content>
						</Select.Portal>
					</Select.Root>
					<p id="r-remind-help" class="text-xs text-gray-500 dark:text-gray-400">
						Sent the day before and the day it’s due, within a few minutes of this time.
					</p>
				</div>

				<!-- Preview -->
				<div
					class="rounded-lg bg-gray-50 px-3 py-2.5 text-sm dark:bg-gray-800/60"
					aria-live="polite"
				>
					{#if cadences.length === form.cadences.length && cadences.length > 0}
						<p class="text-gray-700 dark:text-gray-200">{describeSchedule(cadences)}</p>
						{#if form.paused}
							<p class="mt-1 text-gray-500">Paused: no {noun}s until you turn it back on.</p>
						{:else if preview.length > 0}
							<p class="mt-1 text-gray-500 dark:text-gray-400">
								Next:
								{#each preview as p, i (p.date.toString())}
									{#if i > 0}<span aria-hidden="true" class="mx-1 text-gray-400">·</span>{/if}
									<span class="whitespace-nowrap text-gray-900 dark:text-gray-100"
										>{short(p.date)}{#if p.count > 1}
											<span class="text-amber-700 dark:text-amber-300">
												(×{p.count})</span
											>{/if}</span
									>
								{/each}
							</p>
						{:else}
							<p class="mt-1 text-gray-500">No {noun}s left before the end date.</p>
						{/if}
						{#if preview.some((p) => p.count > 1)}
							<p class="mt-1 text-xs text-gray-500">
								×2: two cadences land that day, so it’s added twice.
							</p>
						{/if}
						{#if startsInPast}
							<p class="mt-1 text-xs text-gray-500">
								{Noun}s before today aren’t added. The first one is the next date above.
							</p>
						{/if}
						{#if clamps.length > 0}
							<p class="mt-1 text-xs text-gray-500">
								{clamps[0].unit === 'year'
									? 'In years without Feb 29 it’s added on Feb 28.'
									: `Months without the ${ordinal(clamps[0].startDate.day)} use their last day.`}
							</p>
						{/if}
						{#if amountCents}
							<p class="mt-1 text-xs text-gray-500 tabular-nums">
								About {formatCentsWhole(
									Math.round(cadences.reduce((s, c) => s + chargesPerMonth(c), 0) * amountCents)
								)} a month
							</p>
						{/if}
					{:else}
						<p class="text-gray-500">Pick a start date to see the next {noun}s.</p>
					{/if}
				</div>

				<div class="flex flex-col gap-1">
					<label for="r-notes" class={fieldLabel}>
						Notes <span class="font-normal text-gray-500">(optional)</span>
					</label>
					<textarea
						id="r-notes"
						bind:value={form.notes}
						rows="2"
						maxlength={MAX_NOTES_LENGTH}
						class={input}
						aria-invalid={show('notes') ? true : undefined}></textarea>
					{#if show('notes')}<p class={errorText}>{show('notes')}</p>{/if}
				</div>

				{#if form.id}
					<div class="flex items-start gap-2 border-t border-gray-100 pt-4 dark:border-gray-800">
						<Switch.Root id="r-paused" bind:checked={form.paused} class="mt-0.5 {switchRoot}">
							<Switch.Thumb class={switchThumb} />
						</Switch.Root>
						<label for="r-paused" class="text-sm">
							Paused
							<span class="block text-xs text-gray-500 dark:text-gray-400">
								No {noun}s or reminders while paused. {Noun}s missed while paused aren’t added
								later.
							</span>
						</label>
					</div>
				{/if}

				{#if show('form')}
					<p class="text-sm text-red-700 dark:text-red-400" role="alert">{show('form')}</p>
				{/if}

				<div class="flex items-center justify-between gap-2">
					{#if form.id}
						{#if confirmDelete}
							<span class="flex items-center gap-2 text-sm">
								<button
									type="submit"
									formaction="?/delete"
									disabled={pending}
									class="rounded-md bg-red-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-red-800 disabled:opacity-60"
								>
									Delete
								</button>
								<button
									type="button"
									onclick={() => (confirmDelete = false)}
									class="text-sm underline"
								>
									Keep
								</button>
							</span>
						{:else}
							<button
								type="button"
								onclick={() => (confirmDelete = true)}
								class="rounded-md px-2 py-1.5 text-sm text-red-700 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-500/10"
							>
								Delete…
							</button>
						{/if}
					{:else}
						<span></span>
					{/if}
					<div class="flex gap-2">
						<Dialog.Close
							type="button"
							class="rounded-md border border-gray-300 px-3 py-1.5 text-sm hover:bg-gray-100 dark:border-gray-700 dark:hover:bg-gray-800"
						>
							Cancel
						</Dialog.Close>
						<button
							type="submit"
							disabled={pending}
							class="rounded-md bg-gray-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-gray-700 disabled:opacity-60 dark:bg-white dark:text-gray-900 dark:hover:bg-gray-200"
						>
							{pending ? 'Saving…' : form.id ? 'Save' : 'Add'}
						</button>
					</div>
				</div>
				{#if form.id && confirmDelete}
					<p class="-mt-2 text-xs text-gray-500">
						{form.kind === 'expense'
							? 'Charges already added stay in your expenses.'
							: 'Deposits already added stay in your income.'} Future ones stop.
					</p>
				{/if}
			</form>
		</Dialog.Content>
	</Dialog.Portal>
</Dialog.Root>
