CREATE TABLE `p2p_market_snapshots` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`side` text NOT NULL,
	`amount_usdt` real NOT NULL,
	`top_same_side_json` text NOT NULL,
	`top_opposite_side_json` text NOT NULL,
	`aggressive_price` real NOT NULL,
	`conservative_price` real NOT NULL,
	`cover_price` real,
	`aggressive_margin_pct` real,
	`conservative_margin_pct` real,
	`captured_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_p2p_snap_captured` ON `p2p_market_snapshots` (`captured_at`);
