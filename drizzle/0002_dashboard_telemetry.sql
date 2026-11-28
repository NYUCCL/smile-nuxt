ALTER TABLE `console_logs` ADD `error_count` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `console_logs` ADD `warn_count` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `interaction_chunks` ADD `move_count` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `interaction_chunks` ADD `click_count` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `interaction_chunks` ADD `center_click_count` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `interaction_chunks` ADD `key_count` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `interaction_chunks` ADD `paste_count` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `interaction_chunks` ADD `untrusted_count` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `interaction_chunks` ADD `blur_count` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `interaction_chunks` ADD `hidden_ms` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE TABLE `dom_replay_chunks` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`participant_id` text NOT NULL,
	`route` text NOT NULL,
	`visit` integer NOT NULL,
	`seq` integer NOT NULL,
	`stream` blob NOT NULL,
	`event_count` integer DEFAULT 0 NOT NULL,
	`t_start` integer,
	`t_end` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`participant_id`) REFERENCES `participants`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint
CREATE UNIQUE INDEX `dom_replay_chunks_unique` ON `dom_replay_chunks` (`participant_id`,`route`,`visit`,`seq`);
