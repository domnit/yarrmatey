package store

// Each migration runs once, in order, at startup. Never edit one that has
// shipped; add another.
var migrations = []string{`
CREATE TABLE settings (
	id INTEGER PRIMARY KEY CHECK (id = 1),
	epoch TEXT NOT NULL,
	rev INTEGER NOT NULL DEFAULT 0,
	last_run INTEGER NOT NULL DEFAULT 0,
	disk_low INTEGER NOT NULL DEFAULT 0,
	lock_token TEXT NOT NULL DEFAULT '',
	lock_until INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE sections (
	id TEXT PRIMARY KEY,
	name TEXT NOT NULL,
	position REAL NOT NULL DEFAULT 0,
	collapsed INTEGER NOT NULL DEFAULT 0,
	deleted_at INTEGER NOT NULL DEFAULT 0,
	rev INTEGER NOT NULL
);
CREATE INDEX sections_rev ON sections (rev);
CREATE TABLE feeds (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	url TEXT NOT NULL,
	old_url TEXT NOT NULL DEFAULT '',
	site TEXT NOT NULL DEFAULT '',
	title TEXT NOT NULL DEFAULT '',
	name TEXT NOT NULL DEFAULT '',
	icon BLOB,
	icon_checked INTEGER NOT NULL DEFAULT 0,
	section TEXT NOT NULL DEFAULT '',
	muted INTEGER NOT NULL DEFAULT 0,
	private INTEGER NOT NULL DEFAULT 0,
	ready INTEGER NOT NULL DEFAULT 0,
	marker INTEGER NOT NULL DEFAULT 0,
	marker_at INTEGER NOT NULL DEFAULT 0,
	prev_marker INTEGER NOT NULL DEFAULT 0,
	etag TEXT NOT NULL DEFAULT '',
	last_modified TEXT NOT NULL DEFAULT '',
	validator_host TEXT NOT NULL DEFAULT '',
	body_hash TEXT NOT NULL DEFAULT '',
	cleaner INTEGER NOT NULL DEFAULT 0,
	last_fetch INTEGER NOT NULL DEFAULT 0,
	next_fetch INTEGER NOT NULL DEFAULT 0,
	errors INTEGER NOT NULL DEFAULT 0,
	error TEXT NOT NULL DEFAULT '',
	error_since INTEGER NOT NULL DEFAULT 0,
	gone INTEGER NOT NULL DEFAULT 0,
	missed_at INTEGER NOT NULL DEFAULT 0,
	moved_to TEXT NOT NULL DEFAULT '',
	moved_count INTEGER NOT NULL DEFAULT 0,
	deleted_at INTEGER NOT NULL DEFAULT 0,
	erased INTEGER NOT NULL DEFAULT 0,
	rev INTEGER NOT NULL
);
CREATE UNIQUE INDEX feeds_url ON feeds (url) WHERE erased = 0;
CREATE INDEX feeds_rev ON feeds (rev);
-- AUTOINCREMENT, because an item id must never be used twice.
CREATE TABLE items (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	feed INTEGER NOT NULL REFERENCES feeds (id),
	key TEXT NOT NULL,
	link TEXT NOT NULL DEFAULT '',
	title TEXT NOT NULL DEFAULT '',
	author TEXT NOT NULL DEFAULT '',
	published INTEGER NOT NULL DEFAULT 0,
	first_seen INTEGER NOT NULL DEFAULT 0,
	html TEXT NOT NULL DEFAULT '',
	cleaner INTEGER NOT NULL DEFAULT 0,
	excerpt TEXT NOT NULL DEFAULT '',
	text_len INTEGER NOT NULL DEFAULT 0,
	thumbnail TEXT NOT NULL DEFAULT '',
	attach_url TEXT NOT NULL DEFAULT '',
	attach_type TEXT NOT NULL DEFAULT '',
	size INTEGER NOT NULL DEFAULT 0,
	removed INTEGER NOT NULL DEFAULT 0,
	rev INTEGER NOT NULL,
	UNIQUE (feed, key)
);
CREATE INDEX items_rev ON items (rev, id, feed, removed);
CREATE INDEX items_feed ON items (feed, removed, id, first_seen, size);
CREATE INDEX items_link ON items (feed, link) WHERE link <> '';
CREATE TABLE saved (
	item INTEGER PRIMARY KEY,
	feed INTEGER NOT NULL,
	feed_title TEXT NOT NULL DEFAULT '',
	at INTEGER NOT NULL,
	saved_at INTEGER NOT NULL,
	removed_at INTEGER NOT NULL DEFAULT 0,
	link TEXT NOT NULL DEFAULT '',
	title TEXT NOT NULL DEFAULT '',
	author TEXT NOT NULL DEFAULT '',
	published INTEGER NOT NULL DEFAULT 0,
	html TEXT NOT NULL DEFAULT '',
	cleaner INTEGER NOT NULL DEFAULT 0,
	excerpt TEXT NOT NULL DEFAULT '',
	thumbnail TEXT NOT NULL DEFAULT '',
	attach_url TEXT NOT NULL DEFAULT '',
	attach_type TEXT NOT NULL DEFAULT '',
	rev INTEGER NOT NULL
);
CREATE INDEX saved_rev ON saved (rev);
CREATE TABLE events (
	id TEXT PRIMARY KEY,
	feed INTEGER NOT NULL,
	action TEXT NOT NULL,
	screen TEXT NOT NULL,
	at INTEGER NOT NULL
);
CREATE INDEX events_feed ON events (feed, screen, at);
CREATE TABLE ops (id TEXT PRIMARY KEY, at INTEGER NOT NULL);
CREATE TABLE removals (
	feed INTEGER NOT NULL,
	kind TEXT NOT NULL,
	site TEXT NOT NULL,
	posts INTEGER NOT NULL,
	item INTEGER NOT NULL,
	last_seen INTEGER NOT NULL,
	PRIMARY KEY (feed, kind, site)
);
`, `
-- Items unread though the marker is past them, as a sorted JSON list.
ALTER TABLE feeds ADD COLUMN kept TEXT NOT NULL DEFAULT '[]';
`, `
-- Whether the rest of a post is for paying subscribers.
ALTER TABLE items ADD COLUMN paid INTEGER NOT NULL DEFAULT 0;
ALTER TABLE saved ADD COLUMN paid INTEGER NOT NULL DEFAULT 0;
`, `
-- A source being tried: since when, until when, and when to ask again whether
-- to keep it. In seconds, and 0 when it isn't on trial.
ALTER TABLE feeds ADD COLUMN trial_from INTEGER NOT NULL DEFAULT 0;
ALTER TABLE feeds ADD COLUMN trial_until INTEGER NOT NULL DEFAULT 0;
ALTER TABLE feeds ADD COLUMN trial_later INTEGER NOT NULL DEFAULT 0;
`, `
-- What is known of newer versions of the app, as JSON. See Newest.
ALTER TABLE settings ADD COLUMN newest TEXT NOT NULL DEFAULT '{}';
`, `
-- Saved posts follow their source. Those that were edited before they did catch up.
UPDATE saved SET (link, title, author, published, html, cleaner, excerpt, paid, thumbnail, attach_url, attach_type) =
	(SELECT link, title, author, published, html, cleaner, excerpt, paid, thumbnail, attach_url, attach_type FROM items WHERE id = saved.item),
	rev = (SELECT rev FROM settings) + (SELECT count(*) FROM saved s WHERE s.item <= saved.item)
	WHERE EXISTS (SELECT 1 FROM items i WHERE i.id = saved.item AND i.removed = 0 AND (i.html, i.title) <> (saved.html, saved.title));
UPDATE settings SET rev = rev + (SELECT count(*) FROM saved);
`, `
-- What's unread is what's past the marker, and nothing else. The column has no
-- use from here on, and is only there for going back a version.
UPDATE feeds SET kept = '[]', rev = (SELECT rev FROM settings) + (SELECT count(*) FROM feeds f WHERE f.id <= feeds.id) WHERE kept <> '[]';
UPDATE settings SET rev = rev + (SELECT count(*) FROM feeds);
`, `
-- Where a saved post was left, as JSON from the app, and when, in milliseconds.
ALTER TABLE saved ADD COLUMN place TEXT NOT NULL DEFAULT '[]';
ALTER TABLE saved ADD COLUMN place_at INTEGER NOT NULL DEFAULT 0;
`, `
-- The posts whose links led to a saved one, from its source on, as JSON. See Via.
ALTER TABLE saved ADD COLUMN via TEXT NOT NULL DEFAULT '[]';
`, `
-- How a source's posts start: 'open', 'collapsed', or as each device has it.
ALTER TABLE feeds ADD COLUMN show TEXT NOT NULL DEFAULT '';
`}
