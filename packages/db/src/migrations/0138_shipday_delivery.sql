-- Shipday delivery connector: one row per leg that goes to the driver app, and the
-- store-side settings. Each table is one statement, its keys with it: the migration
-- runner skips an existing table.
CREATE TABLE `reservation_delivery_stops` (
	`id` varchar(21) NOT NULL,
	`reservation_id` varchar(21) NOT NULL,
	`integration_id` varchar(21) NOT NULL,
	`leg` enum('outbound','return') NOT NULL,
	`provider_order_id` bigint,
	`payload_hash` char(64),
	`sync_status` enum('pending','synced','failed') NOT NULL DEFAULT 'pending',
	`attempt_count` int NOT NULL DEFAULT 0,
	`next_attempt_at` timestamp NOT NULL DEFAULT (now()),
	`last_synced_at` timestamp,
	`last_error` text,
	`alert_code` varchar(60),
	`provider_status` varchar(30),
	`provider_status_at` timestamp,
	`carrier_name` varchar(255),
	`carrier_phone` varchar(50),
	`delivered_at` timestamp,
	`pod_urls` json,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `reservation_delivery_stops_id` PRIMARY KEY(`id`),
	CONSTRAINT `reservation_delivery_stops_reservation_leg_unique` UNIQUE(`reservation_id`,`integration_id`,`leg`),
	INDEX `reservation_delivery_stops_reservation_idx` (`reservation_id`),
	INDEX `reservation_delivery_stops_integration_idx` (`integration_id`),
	INDEX `reservation_delivery_stops_sync_idx` (`sync_status`, `next_attempt_at`)
);
--> statement-breakpoint
CREATE TABLE `store_delivery_integrations` (
	`id` varchar(21) NOT NULL,
	`integration_id` varchar(21) NOT NULL,
	`contact_phone` varchar(40),
	`default_window_minutes` int NOT NULL DEFAULT 60,
	`webhook_token_hash` char(64),
	`last_sync_at` timestamp,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `store_delivery_integrations_id` PRIMARY KEY(`id`),
	CONSTRAINT `store_delivery_integrations_integration_unique` UNIQUE(`integration_id`),
	INDEX `store_delivery_integrations_integration_idx` (`integration_id`)
);
