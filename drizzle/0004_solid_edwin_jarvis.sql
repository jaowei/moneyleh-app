CREATE TABLE `statement_balances` (
	`id` integer PRIMARY KEY NOT NULL,
	`statement_id` integer NOT NULL,
	`card_id` integer,
	`card_name` text NOT NULL,
	`currency` text NOT NULL,
	`opening_balance` real,
	`closing_balance` real,
	`parsed_total` real NOT NULL,
	`difference` real,
	`status` text NOT NULL,
	`period_start` text,
	`period_end` text,
	`extra` text,
	`updated_at` text,
	`created_at` text DEFAULT (CURRENT_TIMESTAMP) NOT NULL,
	`deleted_at` text,
	FOREIGN KEY (`statement_id`) REFERENCES `statements`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`card_id`) REFERENCES `cards`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `statement_balances_statement_id_card_name_unique` ON `statement_balances` (`statement_id`,`card_name`);