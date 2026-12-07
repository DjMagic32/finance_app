CREATE TABLE `bets` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`capture_id` text NOT NULL,
	`match_id` integer DEFAULT 0 NOT NULL,
	`match_utc_date` text,
	`league` text,
	`home_team` text NOT NULL,
	`away_team` text NOT NULL,
	`market` text NOT NULL,
	`selection` text NOT NULL,
	`odd` real NOT NULL,
	`confianza` text NOT NULL,
	`profile` text NOT NULL,
	`status` text DEFAULT 'pendiente' NOT NULL,
	`created_at` text NOT NULL,
	`resolved_at` text
);
--> statement-breakpoint
CREATE INDEX `idx_bets_status` ON `bets` (`status`);--> statement-breakpoint
CREATE INDEX `idx_bets_match` ON `bets` (`match_id`);
