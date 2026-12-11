-- ============================================================================
-- In-Place Upgrade Script for Existing Hostinger Database: u601285409_paintingMDB
-- Compatible with MariaDB 11.x / MySQL 8.x (phpMyAdmin Import)
-- Preserves all 116,954+ existing rows in `canvas_strokes` under "Original Shared Field"
-- ============================================================================

START TRANSACTION;

-- 1. Create new multi-user & session tables
CREATE TABLE IF NOT EXISTS `canvas_users` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `username` varchar(64) NOT NULL,
  `username_lower` varchar(64) NOT NULL,
  `email_canonical` varchar(255) NOT NULL,
  `email_raw` varchar(255) NOT NULL,
  `badge_color` varchar(16) NOT NULL DEFAULT '#8b5cf6',
  `role` enum('painter','admin') NOT NULL DEFAULT 'painter',
  `is_banned` tinyint(1) NOT NULL DEFAULT 0,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_username_lower` (`username_lower`),
  UNIQUE KEY `uniq_email_canonical` (`email_canonical`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `canvas_auth_codes` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `email_canonical` varchar(255) NOT NULL,
  `username_candidate` varchar(32) NOT NULL,
  `code_hash` varchar(255) NOT NULL,
  `attempts` int(11) NOT NULL DEFAULT 0,
  `expires_at` datetime NOT NULL,
  `used_at` datetime DEFAULT NULL,
  `created_ip` varchar(64) NOT NULL DEFAULT '',
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_email_active` (`email_canonical`,`used_at`,`expires_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `canvas_device_tokens` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `user_id` int(11) NOT NULL,
  `token_hash` char(64) NOT NULL,
  `expires_at` datetime NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_token_hash` (`token_hash`),
  KEY `idx_user_expires` (`user_id`,`expires_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `canvas_nonces` (
  `nonce` char(64) NOT NULL,
  `used_at` datetime DEFAULT NULL,
  `expires_at` datetime NOT NULL,
  PRIMARY KEY (`nonce`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `canvas_rate_limits` (
  `rate_key` varchar(128) NOT NULL,
  `hits` int(11) NOT NULL DEFAULT 0,
  `window_start` int(11) NOT NULL,
  PRIMARY KEY (`rate_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `canvas_drawings` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `user_id` int(11) NOT NULL,
  `title` varchar(80) NOT NULL DEFAULT 'Untitled',
  `caption` varchar(140) NOT NULL DEFAULT '',
  `status` enum('in_progress','completed','deleted') NOT NULL DEFAULT 'in_progress',
  `active_seconds` int(11) NOT NULL DEFAULT 0,
  `stroke_count` int(11) NOT NULL DEFAULT 0,
  `ink_length` double NOT NULL DEFAULT 0,
  `top_colors_json` text DEFAULT NULL,
  `min_x` double NOT NULL DEFAULT 0,
  `min_y` double NOT NULL DEFAULT 0,
  `max_x` double NOT NULL DEFAULT 0,
  `max_y` double NOT NULL DEFAULT 0,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  `completed_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_user_status` (`user_id`,`status`),
  KEY `idx_status_ink` (`status`,`ink_length`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2. Extend existing `canvas_strokes` table (preserves existing `id`, coords, `color`, `size`, `created_at`)
ALTER TABLE `canvas_strokes`
  MODIFY COLUMN `start_x` double NOT NULL,
  MODIFY COLUMN `start_y` double NOT NULL,
  MODIFY COLUMN `end_x` double NOT NULL,
  MODIFY COLUMN `end_y` double NOT NULL,
  MODIFY COLUMN `color` varchar(16) NOT NULL,
  ADD COLUMN IF NOT EXISTS `user_id` int(11) DEFAULT NULL AFTER `id`,
  ADD COLUMN IF NOT EXISTS `drawing_id` int(11) DEFAULT NULL AFTER `user_id`,
  ADD COLUMN IF NOT EXISTS `ink_length` double NOT NULL DEFAULT 0 AFTER `size`,
  ADD COLUMN IF NOT EXISTS `is_deleted` tinyint(1) NOT NULL DEFAULT 0 AFTER `ink_length`,
  ADD INDEX IF NOT EXISTS `idx_deleted_id` (`is_deleted`,`id`),
  ADD INDEX IF NOT EXISTS `idx_drawing` (`drawing_id`,`is_deleted`),
  ADD INDEX IF NOT EXISTS `idx_user` (`user_id`,`is_deleted`);

-- 3. Seed Admin account (Daniel Sage) + Original Crew attribution account
INSERT INTO `canvas_users` (`username`, `username_lower`, `email_canonical`, `email_raw`, `badge_color`, `role`)
SELECT 'Daniel Sage', 'daniel_sage', 'danieldagedj@gmail.com', 'danieldagedj@gmail.com', '#8b5cf6', 'admin'
WHERE NOT EXISTS (
  SELECT 1 FROM `canvas_users` WHERE `username_lower` = 'daniel_sage'
);

INSERT INTO `canvas_users` (`username`, `username_lower`, `email_canonical`, `email_raw`, `badge_color`, `role`)
SELECT 'Ethan, Katie, Alan, Sadie & More', 'legacy_original_crew', 'legacy-archive@local.invalid', 'legacy-archive@local.invalid', '#14b8a6', 'painter'
WHERE NOT EXISTS (
  SELECT 1 FROM `canvas_users` WHERE `username_lower` = 'legacy_original_crew'
);

SET @crew_id := (SELECT `id` FROM `canvas_users` WHERE `username_lower` = 'legacy_original_crew' LIMIT 1);

-- 4. Create the Legacy Showcase Drawing for existing strokes if needed
INSERT INTO `canvas_drawings` (`user_id`, `title`, `caption`, `status`, `active_seconds`, `completed_at`)
SELECT @crew_id, 'Original Shared Field', 'Original canvas by Ethan, Katie, Alan, Sadie, and more', 'completed', 0, NOW()
WHERE EXISTS (SELECT 1 FROM `canvas_strokes` WHERE `user_id` IS NULL LIMIT 1)
  AND NOT EXISTS (SELECT 1 FROM `canvas_drawings` WHERE `user_id` = @crew_id AND `title` = 'Original Shared Field');

SET @legacy_drawing_id := (
  SELECT `id` FROM `canvas_drawings`
  WHERE `user_id` = @crew_id AND `title` = 'Original Shared Field'
  ORDER BY `id` ASC LIMIT 1
);

-- 5. Bulk-assign all legacy strokes in SQL (fast even for 116k+ rows)
UPDATE `canvas_strokes`
SET
  `user_id` = @crew_id,
  `drawing_id` = @legacy_drawing_id,
  `ink_length` = CASE
    WHEN `color` = 'ERASER' THEN 0
    ELSE ROUND(GREATEST(2, SQRT(POW(`end_x` - `start_x`, 2) + POW(`end_y` - `start_y`, 2))) * (1 + (`size` / 20)), 2)
  END
WHERE `user_id` IS NULL AND @legacy_drawing_id IS NOT NULL;

-- 6. Recompute bounding box & stats for "Original Shared Field"
UPDATE `canvas_drawings` d
JOIN (
  SELECT
    `drawing_id`,
    COUNT(*) AS cnt,
    COALESCE(SUM(`ink_length`), 0) AS total_ink,
    COALESCE(MIN(LEAST(`start_x`, `end_x`)), 0) AS b_min_x,
    COALESCE(MIN(LEAST(`start_y`, `end_y`)), 0) AS b_min_y,
    COALESCE(MAX(GREATEST(`start_x`, `end_x`)), 0) AS b_max_x,
    COALESCE(MAX(GREATEST(`start_y`, `end_y`)), 0) AS b_max_y
  FROM `canvas_strokes`
  WHERE `drawing_id` = @legacy_drawing_id AND `is_deleted` = 0 AND `color` <> 'ERASER'
  GROUP BY `drawing_id`
) stats ON stats.`drawing_id` = d.`id`
SET
  d.`stroke_count` = stats.`cnt`,
  d.`ink_length` = ROUND(stats.`total_ink`, 2),
  d.`min_x` = stats.`b_min_x`,
  d.`min_y` = stats.`b_min_y`,
  d.`max_x` = stats.`b_max_x`,
  d.`max_y` = stats.`b_max_y`,
  d.`top_colors_json` = '["#2563EB"]'
WHERE d.`id` = @legacy_drawing_id;

COMMIT;
