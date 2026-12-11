-- ============================================================================
-- Reassign "Original Shared Field" (drawing_id = 1) to Original Crew Account
-- Gives Daniel Sage(my account) (user_id = 1) a fresh start on the leaderboard while
-- preserving the original artwork and keeping Sadie's new drawing intact.
-- Safe to run in Hostinger phpMyAdmin on u601285409_paintingMDB.
-- ============================================================================

-- 1. Allow longer group attribution display name in canvas_users
ALTER TABLE `canvas_users`
  MODIFY COLUMN `username` varchar(64) NOT NULL,
  MODIFY COLUMN `username_lower` varchar(64) NOT NULL;

START TRANSACTION;

-- 2. Create the non-login legacy attribution user (reserved .invalid email so real users are never blocked)
INSERT INTO `canvas_users` (`username`, `username_lower`, `email_canonical`, `email_raw`, `badge_color`, `role`, `is_banned`)
SELECT
  'Ethan, Katie, Alan, Sadie & More',
  'legacy_original_crew',
  'legacy-archive@local.invalid',
  'legacy-archive@local.invalid',
  '#14b8a6',
  'painter',
  0
WHERE NOT EXISTS (
  SELECT 1 FROM `canvas_users` WHERE `username_lower` = 'legacy_original_crew'
);

SET @legacy_user_id := (
  SELECT `id` FROM `canvas_users`
  WHERE `username_lower` = 'legacy_original_crew'
  LIMIT 1
);

-- 3. Reassign ONLY the original v1 drawing (drawing_id = 1) and its strokes
UPDATE `canvas_drawings`
SET
  `user_id` = @legacy_user_id,
  `caption` = 'Original canvas by Ethan, Katie, Alan, Sadie, and more'
WHERE `id` = 1;

UPDATE `canvas_strokes`
SET `user_id` = @legacy_user_id
WHERE `drawing_id` = 1;

COMMIT;
