-- Widget colour per expense category (1–15, null = the grey "Other"). Added in place rather than
-- by rebuilding the table, so nothing that references expense_category is touched.
ALTER TABLE `expense_category` ADD `color_slot` integer CONSTRAINT "expense_category_color_slot_range" CHECK("color_slot" IS NULL OR "color_slot" BETWEEN 1 AND 15);--> statement-breakpoint
-- Existing categories get slots in the order they were made (archived ones too: they keep theirs
-- if restored), 1–15 per user; the 16th and later stay null.
UPDATE `expense_category` SET `color_slot` = (
	SELECT n FROM (
		SELECT `id`, row_number() OVER (PARTITION BY `user_id` ORDER BY `created_at`, `sort_order`, `id`) AS n
		FROM `expense_category`
	) ranked WHERE ranked.`id` = `expense_category`.`id` AND n <= 15
);
