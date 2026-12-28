-- 027: admin moderation. A hidden post or comment is kept but shown to no user. Safe to run again.
ALTER TABLE feed_posts ADD COLUMN IF NOT EXISTS hidden_at TIMESTAMPTZ;
ALTER TABLE hotlist_posts ADD COLUMN IF NOT EXISTS hidden_at TIMESTAMPTZ;
ALTER TABLE feed_social_comments ADD COLUMN IF NOT EXISTS hidden_at TIMESTAMPTZ;
