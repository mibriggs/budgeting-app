CREATE TABLE `income_reminder_sent` (
	`id` text PRIMARY KEY NOT NULL,
	`schedule_id` text NOT NULL,
	`occurrence_date` text NOT NULL,
	`kind` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`schedule_id`) REFERENCES `recurring_income_schedule`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "income_reminder_sent_date_valid" CHECK(date("income_reminder_sent"."occurrence_date") IS "income_reminder_sent"."occurrence_date"),
	CONSTRAINT "income_reminder_sent_kind_valid" CHECK("income_reminder_sent"."kind" IN ('day-before', 'day-of'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `income_reminder_sent_once` ON `income_reminder_sent` (`schedule_id`,`occurrence_date`,`kind`);--> statement-breakpoint
CREATE TABLE `recurring_income` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`category_id` text NOT NULL,
	`name` text NOT NULL,
	`amount_cents` integer NOT NULL,
	`notes` text,
	`end_date` text,
	`paused_at` integer,
	`remind_at_minutes` integer DEFAULT 720 NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`category_id`,`user_id`) REFERENCES `income_category`(`id`,`user_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "recurring_income_name_not_blank" CHECK(length(trim("recurring_income"."name")) > 0),
	CONSTRAINT "recurring_income_amount_positive" CHECK("recurring_income"."amount_cents" > 0),
	CONSTRAINT "recurring_income_end_date_valid" CHECK(date("recurring_income"."end_date") IS "recurring_income"."end_date"),
	CONSTRAINT "recurring_income_remind_at_valid" CHECK("recurring_income"."remind_at_minutes" BETWEEN 0 AND 1439)
);
--> statement-breakpoint
CREATE INDEX `recurring_income_user_idx` ON `recurring_income` (`user_id`);--> statement-breakpoint
CREATE TABLE `recurring_income_schedule` (
	`id` text PRIMARY KEY NOT NULL,
	`recurring_income_id` text NOT NULL,
	`start_date` text NOT NULL,
	`interval_count` integer NOT NULL,
	`interval_unit` text NOT NULL,
	`generated_through` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`recurring_income_id`) REFERENCES `recurring_income`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "recurring_income_schedule_start_valid" CHECK(date("recurring_income_schedule"."start_date") IS "recurring_income_schedule"."start_date"),
	CONSTRAINT "recurring_income_schedule_generated_valid" CHECK(date("recurring_income_schedule"."generated_through") IS "recurring_income_schedule"."generated_through"),
	CONSTRAINT "recurring_income_schedule_count_range" CHECK("recurring_income_schedule"."interval_count" BETWEEN 1 AND 99),
	CONSTRAINT "recurring_income_schedule_unit_valid" CHECK("recurring_income_schedule"."interval_unit" IN ('day', 'week', 'month', 'year'))
);
--> statement-breakpoint
CREATE INDEX `recurring_income_schedule_income_idx` ON `recurring_income_schedule` (`recurring_income_id`);--> statement-breakpoint
-- Hand-written from here: drizzle-kit generated a rebuild of `income` (copy, drop, rename) to
-- add the two link columns. Adding nullable columns in place is equivalent and keeps every row,
-- index and foreign key, like 0007 did for `expense`.
ALTER TABLE `income` ADD `recurring_schedule_id` text
	REFERENCES `recurring_income_schedule`(`id`) ON UPDATE no action ON DELETE set null;--> statement-breakpoint
ALTER TABLE `income` ADD `occurrence_date` text
	CONSTRAINT `income_occurrence_date_valid` CHECK (date(`occurrence_date`) IS `occurrence_date`);--> statement-breakpoint
CREATE UNIQUE INDEX `income_recurring_occurrence_unique` ON `income` (`recurring_schedule_id`,`occurrence_date`);
