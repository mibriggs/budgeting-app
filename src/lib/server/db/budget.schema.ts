// Budget tables. Rules are enforced by the database where SQLite allows it:
// - Every row belongs to a user; deleting the user deletes their data.
// - An expense/income can only use a category owned by the same user
//   (composite foreign key on (category_id, user_id)).
// - A category that still has expenses/income can't be deleted. Archive it instead.
// - Category names are unique per user, ignoring case, and can't be blank.
// - Amounts are whole cents and greater than zero; limits are zero or more (or NULL = none).
// - Dates must be real calendar dates ('YYYY-MM-DD'); months must be 'YYYY-MM'.
// - Colors must be '#rrggbb'.

import { sql, type SQL } from 'drizzle-orm';
import {
	check,
	foreignKey,
	index,
	integer,
	sqliteTable,
	text,
	unique,
	uniqueIndex,
	type AnySQLiteColumn
} from 'drizzle-orm/sqlite-core';
import { session, user } from './auth.schema';
import { plainDate, plainYearMonth, timestamps, uuid } from './columns';

const notBlank = (column: AnySQLiteColumn): SQL => sql`length(trim(${column})) > 0`;
const isCalendarDate = (column: AnySQLiteColumn): SQL => sql`date(${column}) IS ${column}`;
const isYearMonth = (column: AnySQLiteColumn): SQL =>
	sql`date(${column} || '-01') IS ${column} || '-01'`;
// Lowercase letters, digits and dashes, e.g. "shopping-cart".
const isIconName = (column: AnySQLiteColumn): SQL =>
	sql`${column} IS NULL OR (length(${column}) > 0 AND ${column} NOT GLOB '*[^a-z0-9-]*')`;
const isHexColor = (column: AnySQLiteColumn): SQL =>
	sql`${column} IS NULL OR ${column} GLOB '#[0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F]'`;

// ---------------------------------------------------------------------------
// Categories

export const expenseCategory = sqliteTable(
	'expense_category',
	{
		id: text('id').primaryKey().$defaultFn(uuid),
		userId: text('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		name: text('name').notNull(),
		sortOrder: integer('sort_order').notNull().default(0),
		color: text('color'),
		// Lucide icon name; see src/lib/category-icons.ts. Null shows a generic tag icon.
		icon: text('icon'),
		// "Everyday" spending is spread through the month (groceries, eating out), so budgets
		// compare it to the month's pace. Off for bills paid once a month (rent, subscriptions).
		everyday: integer('everyday', { mode: 'boolean' }).notNull().default(true),
		// Widget colour, 1–15 (see colorSlot in src/lib/category-colors.ts). Given when the category is
		// made (the lowest free one) and kept for good, so a colour never changes with rank. Null
		// (16th category and up) shows the grey "Other" colour.
		colorSlot: integer('color_slot'),
		archivedAt: integer('archived_at', { mode: 'timestamp_ms' }),
		...timestamps
	},
	(t) => [
		uniqueIndex('expense_category_user_name_unique').on(t.userId, sql`lower(${t.name})`),
		check(
			'expense_category_color_slot_range',
			sql`${t.colorSlot} IS NULL OR ${t.colorSlot} BETWEEN 1 AND 15`
		),
		// Target for the composite foreign keys below.
		unique('expense_category_id_user_unique').on(t.id, t.userId),
		check('expense_category_name_not_blank', notBlank(t.name)),
		check('expense_category_color_hex', isHexColor(t.color)),
		check('expense_category_icon_name', isIconName(t.icon)),
		check('expense_category_everyday_bool', sql`${t.everyday} IN (0, 1)`)
	]
);

export const incomeCategory = sqliteTable(
	'income_category',
	{
		id: text('id').primaryKey().$defaultFn(uuid),
		userId: text('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		name: text('name').notNull(),
		sortOrder: integer('sort_order').notNull().default(0),
		color: text('color'),
		// Lucide icon name; see src/lib/category-icons.ts. Null shows a generic tag icon.
		icon: text('icon'),
		archivedAt: integer('archived_at', { mode: 'timestamp_ms' }),
		...timestamps
	},
	(t) => [
		uniqueIndex('income_category_user_name_unique').on(t.userId, sql`lower(${t.name})`),
		unique('income_category_id_user_unique').on(t.id, t.userId),
		check('income_category_name_not_blank', notBlank(t.name)),
		check('income_category_color_hex', isHexColor(t.color)),
		check('income_category_icon_name', isIconName(t.icon))
	]
);

// ---------------------------------------------------------------------------
// Monthly spend limits, with history.
//
// A row applies from `effectiveMonth` onward until a later row replaces it, so
// changing a limit adds a row for the current month and past months keep their
// old limit. The limit for month M is the row with the latest effectiveMonth <= M.
// A row with limitCents NULL means "no limit from this month on" (removing a limit that an
// earlier row set). No row at all also means no limit.

export const expenseCategoryLimit = sqliteTable(
	'expense_category_limit',
	{
		id: text('id').primaryKey().$defaultFn(uuid),
		categoryId: text('category_id')
			.notNull()
			.references(() => expenseCategory.id, { onDelete: 'cascade' }),
		effectiveMonth: plainYearMonth('effective_month').notNull(),
		limitCents: integer('limit_cents'),
		...timestamps
	},
	(t) => [
		unique('expense_category_limit_month_unique').on(t.categoryId, t.effectiveMonth),
		check('expense_category_limit_month_valid', isYearMonth(t.effectiveMonth)),
		check(
			'expense_category_limit_not_negative',
			sql`${t.limitCents} IS NULL OR ${t.limitCents} >= 0`
		)
	]
);

// ---------------------------------------------------------------------------
// Transactions

export const expense = sqliteTable(
	'expense',
	{
		id: text('id').primaryKey().$defaultFn(uuid),
		userId: text('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		categoryId: text('category_id').notNull(),
		name: text('name').notNull(),
		purchaseDate: plainDate('purchase_date').notNull(),
		amountCents: integer('amount_cents').notNull(),
		notes: text('notes'),
		// Set when a recurring expense created this charge (see recurring_schedule below). Removing
		// the cadence keeps the expense and clears the link. Single-column FK, checked in code,
		// because adding a composite one would mean rebuilding this table.
		recurringScheduleId: text('recurring_schedule_id').references(() => recurringSchedule.id, {
			onDelete: 'set null'
		}),
		occurrenceDate: plainDate('occurrence_date'),
		// What it was paid with (Settings → Payment Methods); NULL = not recorded. Single-column
		// FK, ownership checked in code, for the same reason as the recurring link. Removing a
		// method archives it (see payment-methods.ts), so this normally stays set.
		paymentMethodId: text('payment_method_id').references(() => paymentMethod.id, {
			onDelete: 'set null'
		}),
		...timestamps
	},
	(t) => [
		// NO ACTION (not RESTRICT): deleting a category with expenses fails, but deleting
		// the user still works because both cascades finish before the check runs.
		foreignKey({
			name: 'expense_category_owner_fk',
			columns: [t.categoryId, t.userId],
			foreignColumns: [expenseCategory.id, expenseCategory.userId]
		}).onDelete('no action'),
		index('expense_user_date_idx').on(t.userId, t.purchaseDate),
		index('expense_category_date_idx').on(t.categoryId, t.purchaseDate),
		index('expense_payment_method_date_idx').on(t.paymentMethodId, t.purchaseDate),
		check('expense_name_not_blank', notBlank(t.name)),
		check('expense_amount_positive', sql`${t.amountCents} > 0`),
		check('expense_purchase_date_valid', isCalendarDate(t.purchaseDate)),
		check('expense_occurrence_date_valid', isCalendarDate(t.occurrenceDate)),
		// A recurring charge can only be created once, however many times generation runs.
		uniqueIndex('expense_recurring_occurrence_unique').on(t.recurringScheduleId, t.occurrenceDate)
	]
);

export const income = sqliteTable(
	'income',
	{
		id: text('id').primaryKey().$defaultFn(uuid),
		userId: text('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		categoryId: text('category_id').notNull(),
		name: text('name').notNull(),
		receivedDate: plainDate('received_date').notNull(),
		amountCents: integer('amount_cents').notNull(),
		notes: text('notes'),
		// Set when a recurring income created this deposit (see recurring_income_schedule below).
		// Same rules as the expense link.
		recurringScheduleId: text('recurring_schedule_id').references(
			() => recurringIncomeSchedule.id,
			{ onDelete: 'set null' }
		),
		occurrenceDate: plainDate('occurrence_date'),
		...timestamps
	},
	(t) => [
		foreignKey({
			name: 'income_category_owner_fk',
			columns: [t.categoryId, t.userId],
			foreignColumns: [incomeCategory.id, incomeCategory.userId]
		}).onDelete('no action'),
		index('income_user_date_idx').on(t.userId, t.receivedDate),
		index('income_category_date_idx').on(t.categoryId, t.receivedDate),
		check('income_name_not_blank', notBlank(t.name)),
		check('income_amount_positive', sql`${t.amountCents} > 0`),
		check('income_received_date_valid', isCalendarDate(t.receivedDate)),
		check('income_occurrence_date_valid', isCalendarDate(t.occurrenceDate)),
		uniqueIndex('income_recurring_occurrence_unique').on(t.recurringScheduleId, t.occurrenceDate)
	]
);

// ---------------------------------------------------------------------------
// Recurring expenses
//
// What repeats (recurring_expense) and when (recurring_schedule: one or more cadences, each a
// start date plus "every N days/weeks/months/years"). Charges are created as ordinary expenses
// linked back to their cadence. See src/lib/recurring-schedule.ts for the date rules.

export const recurringExpense = sqliteTable(
	'recurring_expense',
	{
		id: text('id').primaryKey().$defaultFn(uuid),
		userId: text('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		categoryId: text('category_id').notNull(),
		name: text('name').notNull(),
		amountCents: integer('amount_cents').notNull(),
		notes: text('notes'),
		/** No charges after this day. */
		endDate: plainDate('end_date'),
		/** Set while paused: no charges or reminders. */
		pausedAt: integer('paused_at', { mode: 'timestamp_ms' }),
		/** When reminders go out, in minutes after midnight in the user's time zone (720 = noon). */
		remindAtMinutes: integer('remind_at_minutes').notNull().default(720),
		// What its charges are paid with (copied onto each one); NULL = not recorded. Single-column
		// FK, ownership checked in code, like the expense link.
		paymentMethodId: text('payment_method_id').references(() => paymentMethod.id, {
			onDelete: 'set null'
		}),
		...timestamps
	},
	(t) => [
		// A category with recurring expenses can't be deleted (archive it instead).
		foreignKey({
			name: 'recurring_expense_category_owner_fk',
			columns: [t.categoryId, t.userId],
			foreignColumns: [expenseCategory.id, expenseCategory.userId]
		}).onDelete('no action'),
		index('recurring_expense_user_idx').on(t.userId),
		check('recurring_expense_name_not_blank', notBlank(t.name)),
		check('recurring_expense_amount_positive', sql`${t.amountCents} > 0`),
		check('recurring_expense_end_date_valid', isCalendarDate(t.endDate)),
		check('recurring_expense_remind_at_valid', sql`${t.remindAtMinutes} BETWEEN 0 AND 1439`)
	]
);

export const recurringSchedule = sqliteTable(
	'recurring_schedule',
	{
		id: text('id').primaryKey().$defaultFn(uuid),
		recurringExpenseId: text('recurring_expense_id')
			.notNull()
			.references(() => recurringExpense.id, { onDelete: 'cascade' }),
		startDate: plainDate('start_date').notNull(),
		intervalCount: integer('interval_count').notNull(),
		intervalUnit: text('interval_unit', { enum: ['day', 'week', 'month', 'year'] }).notNull(),
		/**
		 * Charges on or before this day have been created (or deliberately skipped). Set to the day
		 * before a cadence is saved, so past charges are never added.
		 */
		generatedThrough: plainDate('generated_through'),
		...timestamps
	},
	(t) => [
		index('recurring_schedule_expense_idx').on(t.recurringExpenseId),
		check('recurring_schedule_start_valid', isCalendarDate(t.startDate)),
		check('recurring_schedule_generated_valid', isCalendarDate(t.generatedThrough)),
		check('recurring_schedule_count_range', sql`${t.intervalCount} BETWEEN 1 AND 99`),
		check(
			'recurring_schedule_unit_valid',
			sql`${t.intervalUnit} IN ('day', 'week', 'month', 'year')`
		)
	]
);

/** One row per reminder sent, claimed before sending so a reminder goes out only once. */
export const reminderSent = sqliteTable(
	'reminder_sent',
	{
		id: text('id').primaryKey().$defaultFn(uuid),
		scheduleId: text('schedule_id')
			.notNull()
			.references(() => recurringSchedule.id, { onDelete: 'cascade' }),
		occurrenceDate: plainDate('occurrence_date').notNull(),
		kind: text('kind', { enum: ['day-before', 'day-of'] }).notNull(),
		...timestamps
	},
	(t) => [
		unique('reminder_sent_once').on(t.scheduleId, t.occurrenceDate, t.kind),
		check('reminder_sent_date_valid', isCalendarDate(t.occurrenceDate)),
		check('reminder_sent_kind_valid', sql`${t.kind} IN ('day-before', 'day-of')`)
	]
);

// ---------------------------------------------------------------------------
// Recurring income
//
// The same as recurring expenses (paychecks, rent you collect), in tables of their own because
// recurring_expense's category is tied to expense categories by a composite foreign key, and
// SQLite can't change that without rebuilding the table (which would cascade-delete its
// cadences). No payment method: income doesn't have one. Deposits are ordinary income rows
// linked back to their cadence.

export const recurringIncome = sqliteTable(
	'recurring_income',
	{
		id: text('id').primaryKey().$defaultFn(uuid),
		userId: text('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		categoryId: text('category_id').notNull(),
		name: text('name').notNull(),
		amountCents: integer('amount_cents').notNull(),
		notes: text('notes'),
		/** No deposits after this day. */
		endDate: plainDate('end_date'),
		/** Set while paused: no deposits or reminders. */
		pausedAt: integer('paused_at', { mode: 'timestamp_ms' }),
		/** When reminders go out, in minutes after midnight in the user's time zone (720 = noon). */
		remindAtMinutes: integer('remind_at_minutes').notNull().default(720),
		...timestamps
	},
	(t) => [
		// A category with recurring income can't be deleted (archive it instead).
		foreignKey({
			name: 'recurring_income_category_owner_fk',
			columns: [t.categoryId, t.userId],
			foreignColumns: [incomeCategory.id, incomeCategory.userId]
		}).onDelete('no action'),
		index('recurring_income_user_idx').on(t.userId),
		check('recurring_income_name_not_blank', notBlank(t.name)),
		check('recurring_income_amount_positive', sql`${t.amountCents} > 0`),
		check('recurring_income_end_date_valid', isCalendarDate(t.endDate)),
		check('recurring_income_remind_at_valid', sql`${t.remindAtMinutes} BETWEEN 0 AND 1439`)
	]
);

export const recurringIncomeSchedule = sqliteTable(
	'recurring_income_schedule',
	{
		id: text('id').primaryKey().$defaultFn(uuid),
		recurringIncomeId: text('recurring_income_id')
			.notNull()
			.references(() => recurringIncome.id, { onDelete: 'cascade' }),
		startDate: plainDate('start_date').notNull(),
		intervalCount: integer('interval_count').notNull(),
		intervalUnit: text('interval_unit', { enum: ['day', 'week', 'month', 'year'] }).notNull(),
		/** Same as recurring_schedule.generated_through. */
		generatedThrough: plainDate('generated_through'),
		...timestamps
	},
	(t) => [
		index('recurring_income_schedule_income_idx').on(t.recurringIncomeId),
		check('recurring_income_schedule_start_valid', isCalendarDate(t.startDate)),
		check('recurring_income_schedule_generated_valid', isCalendarDate(t.generatedThrough)),
		check('recurring_income_schedule_count_range', sql`${t.intervalCount} BETWEEN 1 AND 99`),
		check(
			'recurring_income_schedule_unit_valid',
			sql`${t.intervalUnit} IN ('day', 'week', 'month', 'year')`
		)
	]
);

/** Like reminder_sent, for recurring income. */
export const incomeReminderSent = sqliteTable(
	'income_reminder_sent',
	{
		id: text('id').primaryKey().$defaultFn(uuid),
		scheduleId: text('schedule_id')
			.notNull()
			.references(() => recurringIncomeSchedule.id, { onDelete: 'cascade' }),
		occurrenceDate: plainDate('occurrence_date').notNull(),
		kind: text('kind', { enum: ['day-before', 'day-of'] }).notNull(),
		...timestamps
	},
	(t) => [
		unique('income_reminder_sent_once').on(t.scheduleId, t.occurrenceDate, t.kind),
		check('income_reminder_sent_date_valid', isCalendarDate(t.occurrenceDate)),
		check('income_reminder_sent_kind_valid', sql`${t.kind} IN ('day-before', 'day-of')`)
	]
);

// ---------------------------------------------------------------------------
// Push notifications
//
// One row per browser on a device that turned notifications on (Settings → Notifications).
// The endpoint is the browser's unique push address, so it identifies the device; if another
// account turns it on in the same browser, the row moves to that account.

export const pushSubscription = sqliteTable(
	'push_subscription',
	{
		id: text('id').primaryKey().$defaultFn(uuid),
		userId: text('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		endpoint: text('endpoint').notNull().unique(),
		/** The browser's public key and auth secret, used to encrypt each message to it. */
		p256dh: text('p256dh').notNull(),
		auth: text('auth').notNull(),
		/** e.g. "iPhone · Safari", from the browser's user agent when it was turned on. */
		label: text('label').notNull(),
		// The sign-in this device's notifications belong to. Nothing is sent while it's NULL (signed
		// out elsewhere: the session row was deleted) or the session has expired; signing back in
		// on the device links it again (POST /settings/notifications/link). NULL for devices
		// turned on before this column existed, until they next open the app.
		sessionId: text('session_id').references(() => session.id, { onDelete: 'set null' }),
		...timestamps
	},
	(t) => [
		index('push_subscription_user_idx').on(t.userId),
		check('push_subscription_endpoint_https', sql`${t.endpoint} LIKE 'https://%'`)
	]
);

/**
 * Personal access tokens for the Home Screen widget (Scriptable). Read-only by design: they only
 * open GET /api/widget. Only a SHA-256 hash of each token is stored; the token itself is shown
 * once, when it's made. Deleting a row revokes the token.
 */
export const TOKEN_SCOPES = ['widget', 'quick-add'] as const;
export type TokenScope = (typeof TOKEN_SCOPES)[number];

export const apiToken = sqliteTable(
	'api_token',
	{
		id: text('id').primaryKey().$defaultFn(uuid),
		userId: text('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		/** What the user called it, e.g. "iPhone widget". */
		name: text('name').notNull(),
		/** What the token may do, and the one route that accepts it: 'widget' reads this month's
		 *  numbers (GET /api/widget); 'quick-add' adds to the inbox (POST /api/quick-add). */
		scope: text('scope', { enum: TOKEN_SCOPES }).notNull().default('widget'),
		/** Hex SHA-256 of the full token; looked up on every widget request. */
		tokenHash: text('token_hash').notNull().unique(),
		/** The token's last 4 characters, so the user can tell tokens apart ("…a1B2"). */
		hint: text('hint').notNull(),
		/** Updated at most about once an hour, so a busy widget doesn't write on every refresh. */
		lastUsedAt: integer('last_used_at', { mode: 'timestamp_ms' }),
		...timestamps
	},
	(t) => [
		index('api_token_user_idx').on(t.userId, t.scope),
		check('api_token_name_not_blank', notBlank(t.name)),
		check('api_token_name_length', sql`length(${t.name}) <= 40`),
		check('api_token_hash_format', sql`length(${t.tokenHash}) = 64`),
		check('api_token_scope_valid', sql`${t.scope} IN ('widget', 'quick-add')`)
	]
);

// ---------------------------------------------------------------------------
// Payment methods
//
// What an expense was paid with: credit and debit cards, pay apps (Venmo, Zelle…) and one
// built-in Cash per user (made on first use, can't be removed). Never full card numbers,
// expiry dates or logins: only the last 4 digits, to tell cards apart.

export const PAYMENT_METHOD_KINDS = ['credit', 'debit', 'p2p', 'cash'] as const;
export type PaymentMethodKind = (typeof PAYMENT_METHOD_KINDS)[number];

export const paymentMethod = sqliteTable(
	'payment_method',
	{
		id: text('id').primaryKey().$defaultFn(uuid),
		userId: text('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		kind: text('kind', { enum: PAYMENT_METHOD_KINDS }).notNull(),
		/** "Chase Sapphire", "Venmo". */
		name: text('name').notNull(),
		/** Cards only, optional: exactly 4 digits. */
		last4: text('last4'),
		// Credit cards only, each optional.
		limitCents: integer('limit_cents'),
		/** Day of the month the statement closes (1–31; short months use their last day). */
		closingDay: integer('closing_day'),
		/** Day of the month the payment is due (1–31; short months use their last day). */
		dueDay: integer('due_day'),
		/** Minutes after midnight for due-date reminders (not sent yet; see future plans). */
		remindAtMinutes: integer('remind_at_minutes').notNull().default(720),
		/** Removed by the user but still on past expenses. Hidden everywhere else. */
		archivedAt: integer('archived_at', { mode: 'timestamp_ms' }),
		...timestamps
	},
	(t) => [
		index('payment_method_user_idx').on(t.userId),
		// One Cash per user, so making it on first use can't add a second.
		uniqueIndex('payment_method_one_cash')
			.on(t.userId)
			.where(sql`kind = 'cash'`),
		check('payment_method_kind_valid', sql`${t.kind} IN ('credit', 'debit', 'p2p', 'cash')`),
		check('payment_method_name_not_blank', notBlank(t.name)),
		check('payment_method_name_length', sql`length(${t.name}) <= 40`),
		check(
			'payment_method_last4_valid',
			sql`${t.last4} IS NULL OR (${t.kind} IN ('credit', 'debit') AND ${t.last4} GLOB '[0-9][0-9][0-9][0-9]')`
		),
		check(
			'payment_method_credit_only',
			sql`${t.kind} = 'credit' OR (${t.limitCents} IS NULL AND ${t.closingDay} IS NULL AND ${t.dueDay} IS NULL)`
		),
		check('payment_method_limit_positive', sql`${t.limitCents} IS NULL OR ${t.limitCents} > 0`),
		check(
			'payment_method_closing_day_valid',
			sql`${t.closingDay} IS NULL OR ${t.closingDay} BETWEEN 1 AND 31`
		),
		check('payment_method_due_day_valid', sql`${t.dueDay} IS NULL OR ${t.dueDay} BETWEEN 1 AND 31`),
		check('payment_method_remind_at_valid', sql`${t.remindAtMinutes} BETWEEN 0 AND 1439`)
	]
);

/**
 * Credit card due-date reminders already sent: one row per card, due date and kind. Claimed
 * before sending (like `reminder_sent` for recurring), so each goes out once however often or
 * late the tick runs.
 */
export const cardReminderSent = sqliteTable(
	'card_reminder_sent',
	{
		id: text('id').primaryKey().$defaultFn(uuid),
		paymentMethodId: text('payment_method_id')
			.notNull()
			.references(() => paymentMethod.id, { onDelete: 'cascade' }),
		dueDate: plainDate('due_date').notNull(),
		kind: text('kind', { enum: ['day-before', 'day-of'] }).notNull(),
		...timestamps
	},
	(t) => [
		unique('card_reminder_sent_once').on(t.paymentMethodId, t.dueDate, t.kind),
		check('card_reminder_sent_date_valid', isCalendarDate(t.dueDate)),
		check('card_reminder_sent_kind_valid', sql`${t.kind} IN ('day-before', 'day-of')`)
	]
);

// ---------------------------------------------------------------------------
// Quick add inbox
//
// Every Quick add (a pasted bank alert or a typed note) is saved here first, then read: by the
// patterns in src/lib/quick-add/parse.ts, or by Claude when they can't fill in everything. The
// result waits here until the user adds it as an expense (the row is then deleted) or dismisses
// it. Nothing here counts toward any total.

export const PENDING_STATUSES = ['reading', 'ready', 'failed'] as const;
export type PendingStatus = (typeof PENDING_STATUSES)[number];

export const pendingExpense = sqliteTable(
	'pending_expense',
	{
		id: text('id').primaryKey().$defaultFn(uuid),
		userId: text('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		/** The message exactly as pasted or typed (cleaned of control characters, capped). */
		message: text('message').notNull(),
		/** 'reading' until the patterns or the model finish; 'failed' if neither could read it. */
		status: text('status', { enum: PENDING_STATUSES }).notNull().default('reading'),
		/** Who filled in the fields: the local patterns or Claude. NULL while reading. */
		readBy: text('read_by', { enum: ['parser', 'claude'] }),
		/** False when the message didn't look like a purchase (a refund, a statement notice…). */
		isExpense: integer('is_expense', { mode: 'boolean' }).notNull().default(true),
		name: text('name'),
		amountCents: integer('amount_cents'),
		purchaseDate: plainDate('purchase_date'),
		// Suggestions only, checked again when the expense is added. Single-column FKs (owner
		// checked in code), cleared if the category or method is deleted.
		paymentMethodId: text('payment_method_id').references(() => paymentMethod.id, {
			onDelete: 'set null'
		}),
		categoryId: text('category_id').references(() => expenseCategory.id, {
			onDelete: 'set null'
		}),
		/** Something to check before adding: Claude unsure, or why it couldn't be read. */
		note: text('note'),
		...timestamps
	},
	(t) => [
		index('pending_expense_user_idx').on(t.userId, t.createdAt),
		check('pending_expense_status_valid', sql`${t.status} IN ('reading', 'ready', 'failed')`),
		check(
			'pending_expense_read_by_valid',
			sql`${t.readBy} IS NULL OR ${t.readBy} IN ('parser', 'claude')`
		),
		check('pending_expense_message_length', sql`length(${t.message}) BETWEEN 1 AND 2000`),
		check('pending_expense_amount_positive', sql`${t.amountCents} IS NULL OR ${t.amountCents} > 0`),
		check(
			'pending_expense_date_valid',
			sql`${t.purchaseDate} IS NULL OR date(${t.purchaseDate}) IS ${t.purchaseDate}`
		),
		check('pending_expense_is_expense_bool', sql`${t.isExpense} IN (0, 1)`)
	]
);

/**
 * Quick add use, kept for the per-user limits: a 'send' row per accepted paste (a few per second
 * and per minute) and a 'claude' row per item Claude read (a daily cap; items the patterns read
 * alone are free). Inbox rows are deleted when added or dismissed, so they can't be counted for
 * this. Rows older than two days are cleared on the user's next paste.
 */
export const quickAddUse = sqliteTable(
	'quick_add_use',
	{
		id: text('id').primaryKey().$defaultFn(uuid),
		userId: text('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		kind: text('kind', { enum: ['send', 'claude'] }).notNull(),
		createdAt: timestamps.createdAt
	},
	(t) => [
		index('quick_add_use_user_idx').on(t.userId, t.kind, t.createdAt),
		check('quick_add_use_kind_valid', sql`${t.kind} IN ('send', 'claude')`)
	]
);
