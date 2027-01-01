package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"net/url"
	"strings"
	"time"

	"github.com/domnit/yarrmatey/internal/clean"
	"github.com/domnit/yarrmatey/internal/fetch"
)

// Variables, so tests can shrink them.
var (
	keepItems     = 500
	keepAge       = 90 * 24 * time.Hour
	maxItems      = 5000
	maxBytes      = 50 << 20
	maxTombstones = 20000
	maxRemovals   = 200
	maxLink       = 8 << 10
)

const (
	startUnread = 3
	eraseAfter  = 7 * 24 * time.Hour
	maxWait     = 24 * time.Hour
	maxTrial    = 365 // days
)

// Subscribe adds a source, or brings back one that was removed. With days, it's
// on trial for that long.
func (s *Store) Subscribe(addr, title, section string, days int) (id int64, err error) {
	var from, until int64
	if days > 0 {
		from = s.Now().Unix()
		until = from + int64(min(days, maxTrial))*24*3600
	}
	err = s.write(func(t *tx) error {
		var deleted int64
		err := t.QueryRow(`SELECT id, deleted_at FROM feeds WHERE url = ? AND erased = 0`, addr).Scan(&id, &deleted)
		if err == nil {
			if deleted == 0 {
				return ErrExists
			}
			_, err = t.Exec(`UPDATE feeds SET deleted_at = 0, gone = 0, trial_from = ?, trial_until = ?, trial_later = 0, rev = ? WHERE id = ?`, from, until, t.rev(), id)
			return err
		}
		if !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		if !sectionExists(t, section) {
			section = ""
		}
		return t.QueryRow(`INSERT INTO feeds (url, title, section, cleaner, trial_from, trial_until, rev) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`,
			addr, clean.Text(title, clean.MaxText), section, clean.Version, from, until, t.rev()).Scan(&id)
	})
	return
}

func sectionExists(t *tx, id string) bool {
	var one int
	return id != "" && t.QueryRow(`SELECT 1 FROM sections WHERE id = ? AND deleted_at = 0`, id).Scan(&one) == nil
}

// Unsubscribe hides a source. Housekeep erases it after seven days.
func (s *Store) Unsubscribe(id int64) error {
	return s.write(func(t *tx) error {
		_, err := t.Exec(`UPDATE feeds SET deleted_at = ?, rev = ? WHERE id = ? AND deleted_at = 0`, s.Now().Unix(), t.rev(), id)
		return err
	})
}

type existing struct {
	id                                                     int64
	removed                                                bool
	cleaner                                                int
	link, title, author, html, excerpt, thumb, aurl, atype string
	published                                              int64
	paid                                                   bool
}

// Ingest stores a parsed feed and returns how many items were added or
// changed. It never changes what has been read.
func (s *Store) Ingest(feed int64, f *fetch.Feed) (changes int, err error) {
	now := s.Now().Unix()
	err = s.write(func(t *tx) error {
		var ready, had bool
		var title, site string
		err := t.QueryRow(`SELECT ready, title, site, EXISTS (SELECT 1 FROM items WHERE feed = feeds.id) FROM feeds WHERE id = ? AND erased = 0`, feed).
			Scan(&ready, &title, &site, &had)
		if err != nil {
			return err
		}
		const cols = `SELECT id, removed, cleaner, link, title, author, html, excerpt, thumbnail, attach_url, attach_type, published, paid FROM items WHERE feed = ? AND `
		find := func(where string, arg string) (*existing, error) {
			var e existing
			err := t.QueryRow(cols+where, feed, arg).Scan(&e.id, &e.removed, &e.cleaner, &e.link, &e.title, &e.author, &e.html, &e.excerpt, &e.thumb, &e.aurl, &e.atype, &e.published, &e.paid)
			if errors.Is(err, sql.ErrNoRows) {
				return nil, nil
			}
			return &e, err
		}
		found := make([]*existing, len(f.Items))
		matched := false
		for i, it := range f.Items {
			if found[i], err = find(`key = ?`, it.Key); err != nil {
				return err
			}
			matched = matched || found[i] != nil
		}
		// No id matches at all: the feed changed them, or everything is new.
		byLink := had && !matched
		used := map[int64]bool{}
		for i, it := range f.Items {
			e := found[i]
			if e == nil && byLink && it.Link != "" {
				if e, err = find(`link = ? ORDER BY id DESC LIMIT 1`, it.Link); err != nil {
					return err
				}
				if e != nil && used[e.id] {
					e = nil
				}
				if e != nil {
					used[e.id], matched = true, true
					if _, err := t.Exec(`UPDATE items SET key = ? WHERE id = ?`, it.Key, e.id); err != nil {
						return err
					}
				}
			}
			if e != nil && e.removed {
				continue
			}
			// A post without a date keeps the time it was first seen.
			published := it.Published.Unix()
			if e != nil && published > now-120 {
				published = e.published
			}
			if e != nil && e.link == it.Link && e.title == it.Title && e.author == it.Author && e.html == it.HTML && e.thumb == it.Thumbnail &&
				e.excerpt == it.Excerpt && e.aurl == it.AttachURL && e.atype == it.AttachType && e.paid == it.Paid && e.published == published && e.cleaner == clean.Version {
				continue
			}
			changes++
			size := len(it.HTML) + len(it.Title) + len(it.Link) + len(it.Excerpt) + 200
			var id int64
			if e == nil {
				err = t.QueryRow(`INSERT INTO items (feed, key, link, title, author, published, first_seen, html, cleaner, excerpt, text_len, paid, thumbnail, attach_url, attach_type, size, rev)
					VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id`, feed, it.Key, it.Link, it.Title, it.Author, published, now, it.HTML, clean.Version,
					it.Excerpt, it.TextLen, it.Paid, it.Thumbnail, it.AttachURL, it.AttachType, size, t.rev()).Scan(&id)
			} else {
				id = e.id
				_, err = t.Exec(`UPDATE items SET link=?, title=?, author=?, published=?, html=?, cleaner=?, excerpt=?, text_len=?, paid=?, thumbnail=?, attach_url=?, attach_type=?, size=?, rev=? WHERE id=?`,
					it.Link, it.Title, it.Author, published, it.HTML, clean.Version, it.Excerpt, it.TextLen, it.Paid, it.Thumbnail, it.AttachURL, it.AttachType, size, t.rev(), id)
				if err == nil { // even one that was taken out, since that can be undone
					_, err = t.Exec(`UPDATE saved SET (link, title, author, published, html, cleaner, excerpt, paid, thumbnail, attach_url, attach_type) =
						(SELECT link, title, author, published, html, cleaner, excerpt, paid, thumbnail, attach_url, attach_type FROM items WHERE id = ?1), rev = ?2 WHERE item = ?1`, id, t.rev())
				}
			}
			if err != nil {
				return err
			}
			if e == nil || e.html != it.HTML && e.cleaner == clean.Version {
				for _, r := range it.Removed {
					if _, err := t.Exec(`INSERT INTO removals VALUES (?,?,?,1,?,?) ON CONFLICT DO UPDATE SET posts = posts + 1, item = max(item, excluded.item), last_seen = excluded.last_seen`,
						feed, r.Kind, r.Site, id, now); err != nil {
						return err
					}
				}
			}
		}
		if _, err := t.Exec(`DELETE FROM removals WHERE feed = ?1 AND rowid NOT IN (SELECT rowid FROM removals WHERE feed = ?1 ORDER BY posts DESC, last_seen DESC LIMIT ?2)`, feed, maxRemovals); err != nil {
			return err
		}
		if !ready && len(f.Items) > 0 {
			if _, err := t.Exec(`UPDATE feeds SET ready = 1, marker = coalesce((SELECT id FROM items WHERE feed = ?1 ORDER BY id DESC LIMIT 1 OFFSET ?2), 0),
				prev_marker = coalesce((SELECT id FROM items WHERE feed = ?1 ORDER BY id DESC LIMIT 1 OFFSET ?2), 0) WHERE id = ?1`, feed, startUnread); err != nil {
				return err
			}
		}
		if had && !matched && len(f.Items) > 0 {
			if _, err := t.Exec(`UPDATE feeds SET missed_at = ? WHERE id = ?`, now, feed); err != nil {
				return err
			}
			changes++
		}
		if f.Title == "" {
			f.Title = title
		}
		if changes > 0 || f.Title != title || f.Site != site {
			_, err = t.Exec(`UPDATE feeds SET title = ?, site = ?, rev = ? WHERE id = ?`, f.Title, f.Site, t.rev(), feed)
		}
		return err
	})
	return
}

// Retain applies the retention rule and the hard limits to one source.
// Removed items keep their id and key, so a republished archive isn't new.
func (s *Store) Retain(feed int64) error {
	return s.write(func(t *tx) error {
		rows, err := t.Query(`SELECT id, first_seen, size FROM items WHERE feed = ? AND removed = 0 ORDER BY id DESC`, feed)
		if err != nil {
			return err
		}
		cutoff := s.Now().Add(-keepAge).Unix()
		var drop []int64
		n, bytes := 0, 0
		for rows.Next() {
			var id, seen int64
			var size int
			if err := rows.Scan(&id, &seen, &size); err != nil {
				rows.Close()
				return err
			}
			n++
			bytes += size
			if n > maxItems || bytes > maxBytes || n > keepItems && seen < cutoff {
				drop = append(drop, id)
			}
		}
		if err := rows.Close(); err != nil {
			return err
		}
		for _, id := range drop {
			if _, err := t.Exec(`UPDATE items SET removed=1, link='', title='', author='', html='', excerpt='', text_len=0, paid=0, thumbnail='', attach_url='', attach_type='', size=0, rev=? WHERE id=?`, t.rev(), id); err != nil {
				return err
			}
		}
		if len(drop) > 0 {
			if _, err := t.Exec(`UPDATE feeds SET rev = ? WHERE id = ?`, t.rev(), feed); err != nil {
				return err
			}
		}
		_, err = t.Exec(`DELETE FROM items WHERE feed = ?1 AND removed = 1 AND id <= (SELECT id FROM items WHERE feed = ?1 AND removed = 1 ORDER BY id DESC LIMIT 1 OFFSET ?2)`, feed, maxTombstones)
		return err
	})
}

func (s *Store) count(feed int64) (n int) {
	s.read.QueryRow(`SELECT count(*) FROM items WHERE feed = ? AND removed = 0`, feed).Scan(&n)
	return
}

// Housekeep erases sources unsubscribed a week ago and forgets old change ids.
func (s *Store) Housekeep() error {
	return s.write(func(t *tx) error {
		ids, err := column(t, `SELECT id FROM feeds WHERE deleted_at > 0 AND erased = 0 AND deleted_at <= ?`, s.Now().Add(-eraseAfter).Unix())
		if err != nil {
			return err
		}
		for _, id := range ids {
			for _, q := range []string{`DELETE FROM items WHERE feed = ?`, `DELETE FROM events WHERE feed = ?`, `DELETE FROM removals WHERE feed = ?`} {
				if _, err := t.Exec(q, id); err != nil {
					return err
				}
			}
			if _, err := t.Exec(`UPDATE feeds SET erased=1, url='', old_url='', site='', title='', name='', icon=NULL, etag='', last_modified='', validator_host='',
				body_hash='', moved_to='', error='', section='', trial_from=0, trial_until=0, trial_later=0, rev=? WHERE id=?`, t.rev(), id); err != nil {
				return err
			}
		}
		_, err = t.Exec(`DELETE FROM ops WHERE at < ?`, s.Now().Add(-30*24*time.Hour).Unix())
		return err
	})
}

func column(t *tx, q string, args ...any) (out []int64, err error) {
	rows, err := t.Query(q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var n int64
		if err := rows.Scan(&n); err != nil {
			return nil, err
		}
		out = append(out, n)
	}
	return out, rows.Err()
}

// Reclean cleans stored text again after the cleaner has changed.
func (s *Store) Reclean() error {
	for _, table := range []string{"items", "saved"} {
		key := map[string]string{"items": "id", "saved": "item"}[table]
		for {
			n := 0
			err := s.write(func(t *tx) error {
				rows, err := t.Query(`SELECT `+key+`, html, link FROM `+table+` WHERE cleaner <> ? AND html <> '' LIMIT 200`, clean.Version)
				if err != nil {
					return err
				}
				type row struct {
					id         int64
					html, link string
				}
				var all []row
				for rows.Next() {
					var r row
					if err := rows.Scan(&r.id, &r.html, &r.link); err != nil {
						rows.Close()
						return err
					}
					all = append(all, r)
				}
				if err := rows.Close(); err != nil {
					return err
				}
				n = len(all)
				for _, r := range all {
					c := clean.HTML(r.html, r.link)
					if _, err := t.Exec(`UPDATE `+table+` SET html=?, excerpt=?, cleaner=?, rev=? WHERE `+key+`=?`, c.HTML, c.Excerpt, clean.Version, t.rev(), r.id); err != nil {
						return err
					}
					if table == "items" {
						if _, err := t.Exec(`UPDATE items SET text_len=? WHERE id=?`, c.TextLen, r.id); err != nil {
							return err
						}
					}
				}
				return nil
			})
			if err != nil {
				return err
			}
			if n == 0 {
				break
			}
		}
	}
	return nil
}

// DueMode says why a fetch is happening, which decides how fresh is enough.
type DueMode int

const (
	DueOpen   DueMode = iota // the app opened: ten minutes
	DueManual                // pulled to refresh: five minutes
	DueOne                   // one source: one minute
	DueAll                   // the daily run
)

// DueFeed is what the fetcher needs to know about a source.
type DueFeed struct {
	ID                                                     int64
	URL, Site, ETag, LastModified, ValidatorHost, BodyHash string
	NeedsIcon                                              bool
}

// Due lists sources to fetch, those that post most often first.
func (s *Store) Due(mode DueMode, one int64) (out []DueFeed, err error) {
	now := s.Now()
	age := map[DueMode]time.Duration{DueOpen: 10 * time.Minute, DueManual: 5 * time.Minute, DueOne: time.Minute, DueAll: 0}[mode]
	rows, err := s.read.Query(`SELECT id, url, site, etag, last_modified, validator_host, body_hash, cleaner, icon_checked < ?1 FROM feeds
		WHERE deleted_at = 0 AND gone = 0 AND last_fetch <= ?2 AND next_fetch <= ?3 AND (?4 = 0 OR id = ?4)
		ORDER BY (SELECT count(*) FROM items WHERE feed = feeds.id AND removed = 0 AND first_seen > ?5) DESC, id`,
		now.Add(-30*24*time.Hour).Unix(), now.Add(-age).Unix(), now.Unix(), one, now.Add(-30*24*time.Hour).Unix())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var f DueFeed
		var cleaner int
		if err := rows.Scan(&f.ID, &f.URL, &f.Site, &f.ETag, &f.LastModified, &f.ValidatorHost, &f.BodyHash, &cleaner, &f.NeedsIcon); err != nil {
			return nil, err
		}
		if cleaner != clean.Version { // fetch in full once, to clean from the original
			f.ETag, f.LastModified, f.BodyHash = "", "", ""
		}
		out = append(out, f)
	}
	return out, rows.Err()
}

// FetchResult is the outcome of one fetch. Err is a fixed code, never text
// from the network.
type FetchResult struct {
	Err                                         string
	ETag, LastModified, ValidatorHost, BodyHash string
	MovedTo                                     string    // the end of a permanent redirect
	NotBefore                                   time.Time // the publisher's own limit
}

// SetFetched records a fetch and decides when the next may happen.
func (s *Store) SetFetched(id int64, r FetchResult) error {
	now := s.Now()
	return s.write(func(t *tx) error {
		var url, old, prevErr, movedTo string
		var errs, moved int
		var since int64
		if err := t.QueryRow(`SELECT url, old_url, error, moved_to, errors, moved_count, error_since FROM feeds WHERE id = ?`, id).
			Scan(&url, &old, &prevErr, &movedTo, &errs, &moved, &since); err != nil {
			return err
		}
		next := now
		if r.Err != "" {
			switch r.Err {
			case "http_401", "http_403", "http_429":
				next = now.Add(maxWait)
			default:
				wait := maxWait
				if errs < 11 {
					wait = min(maxWait, time.Minute<<errs)
				}
				next = now.Add(wait)
			}
		}
		if r.NotBefore.After(next) {
			next = r.NotBefore
		}
		if next.Sub(now) > maxWait {
			next = now.Add(maxWait)
		}
		if r.Err != "" {
			if since == 0 {
				since = now.Unix()
			}
			if _, err := t.Exec(`UPDATE feeds SET last_fetch=?, next_fetch=?, errors=errors+1, error=?, error_since=?, gone=?, moved_to='', moved_count=0 WHERE id=?`,
				now.Unix(), next.Unix(), r.Err, since, r.Err == "http_410", id); err != nil {
				return err
			}
		} else {
			switch {
			case r.MovedTo == "" || r.MovedTo == url:
				movedTo, moved = "", 0
			case r.MovedTo == movedTo:
				moved++
			default:
				movedTo, moved = r.MovedTo, 1
			}
			changedURL := false
			if moved >= 3 {
				var taken int
				t.QueryRow(`SELECT count(*) FROM feeds WHERE url = ? AND erased = 0`, movedTo).Scan(&taken)
				if taken == 0 {
					old, url, changedURL = url, movedTo, true
				}
				movedTo, moved = "", 0
			}
			if _, err := t.Exec(`UPDATE feeds SET last_fetch=?, next_fetch=?, errors=0, error='', error_since=0, etag=?, last_modified=?, validator_host=?, body_hash=?,
				cleaner=?, moved_to=?, moved_count=?, url=?, old_url=? WHERE id=?`, now.Unix(), next.Unix(), r.ETag, r.LastModified, r.ValidatorHost, r.BodyHash,
				clean.Version, movedTo, moved, url, old, id); err != nil {
				return err
			}
			if !changedURL && prevErr == "" {
				return nil // nothing the phone shows has changed
			}
		}
		if r.Err != "" && r.Err == prevErr {
			return nil
		}
		_, err := t.Exec(`UPDATE feeds SET rev = ? WHERE id = ?`, t.rev(), id)
		return err
	})
}

// SetIcon stores a site icon, or just the fact that it was looked for.
func (s *Store) SetIcon(id int64, png []byte) error {
	return s.write(func(t *tx) error {
		if len(png) == 0 {
			_, err := t.Exec(`UPDATE feeds SET icon_checked = ? WHERE id = ?`, s.Now().Unix(), id)
			return err
		}
		_, err := t.Exec(`UPDATE feeds SET icon_checked = ?, icon = ?, rev = ? WHERE id = ?`, s.Now().Unix(), png, t.rev(), id)
		return err
	})
}

// RemovalRow totals one kind of removed content across all sources.
type RemovalRow struct {
	Kind, Site, Example string
	Posts               int
}

// Removals lists what the cleaner drops, most common first.
func (s *Store) Removals() (out []RemovalRow, err error) {
	rows, err := s.read.Query(`SELECT kind, site, n, coalesce((SELECT link FROM items WHERE id = top), '')
		FROM (SELECT kind, site, sum(posts) AS n, max(item) AS top FROM removals GROUP BY kind, site) ORDER BY n DESC, kind, site`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var r RemovalRow
		if err := rows.Scan(&r.Kind, &r.Site, &r.Posts, &r.Example); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// Op is one change made on a phone.
type Op struct {
	ID        string    `json:"id"`
	Type      string    `json:"type"`
	At        int64     `json:"at"` // milliseconds, by the phone's clock
	Feed      int64     `json:"feed"`
	Item      int64     `json:"item"`
	Marker    int64     `json:"marker"`
	Prev      *int64    `json:"prev"`
	Name      *string   `json:"name"`
	Section   string    `json:"section"`
	Position  *float64  `json:"position"`
	Collapsed *bool     `json:"collapsed"`
	On        bool      `json:"on"`
	Show      string    `json:"show"`
	Action    string    `json:"action"`
	Screen    string    `json:"screen"`
	Event     string    `json:"event"`
	Trial     *Trial    `json:"trial"` // none keeps the source
	Article   *Article  `json:"article"`
	Place     []float64 `json:"place"` // see web/src/ui/place.ts; empty at the start
}

// Article is what a link led to. It's in no source, so what's saved of it comes
// from the app, and its id is below 0, made from its address by
// web/src/core/links.ts.
type Article struct {
	Link      string `json:"link"`
	Title     string `json:"title"`
	Author    string `json:"author"`
	Published int64  `json:"published"`
	HTML      string `json:"html"`
	Via       []Via  `json:"via"`
}

// Via is a post on the way to what a link led to: first the one in a source,
// and then what each link led to. It's as it was then, whatever becomes of it.
type Via struct {
	Feed      int64  `json:"feed,omitempty"`
	Item      int64  `json:"item"`
	Source    string `json:"source"`
	Title     string `json:"title,omitempty"`
	Link      string `json:"link,omitempty"`
	Published int64  `json:"published,omitempty"`
}

const maxVia = 10 // through in web/src/core/links.ts has the same

// Trial is a source being tried, in seconds. Nothing happens when it ends, but
// that the app asks whether to keep it.
type Trial struct {
	From  int64 `json:"from"`
	Until int64 `json:"until"`
	Later int64 `json:"later,omitempty"` // when to ask again
}

// Apply makes one change. A repeated id is a success that does nothing.
func (s *Store) Apply(op Op) error {
	if op.ID == "" || len(op.ID) > 64 {
		return ErrInvalid
	}
	now := s.Now()
	if op.At <= 0 || op.At > now.UnixMilli() { // a fast clock must not win forever
		op.At = now.UnixMilli()
	}
	return s.write(func(t *tx) error {
		res, err := t.Exec(`INSERT OR IGNORE INTO ops VALUES (?, ?)`, op.ID, now.Unix())
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return nil
		}
		return applyOp(t, op)
	})
}

func applyOp(t *tx, op Op) (err error) {
	feed := func(set string, args ...any) error {
		_, err := t.Exec(`UPDATE feeds SET `+set+`, rev = ? WHERE id = ? AND erased = 0`, append(args, t.rev(), op.Feed)...)
		return err
	}
	switch op.Type {
	case "marker":
		var marker, at, latest int64
		err := t.QueryRow(`SELECT marker, marker_at, coalesce((SELECT max(id) FROM items WHERE feed = feeds.id), 0) FROM feeds WHERE id = ?`, op.Feed).Scan(&marker, &at, &latest)
		if errors.Is(err, sql.ErrNoRows) || err == nil && op.At < at {
			return nil
		}
		if err != nil {
			return err
		}
		prev := marker
		if op.Prev != nil {
			prev = min(max(*op.Prev, 0), latest)
		}
		to := min(max(op.Marker, 0), latest)
		return feed(`marker = ?, prev_marker = ?, marker_at = ?`, to, prev, op.At)
	case "save":
		if op.Article != nil {
			return saveArticle(t, op)
		}
		var at int64
		err := t.QueryRow(`SELECT at FROM saved WHERE item = ?`, op.Item).Scan(&at)
		if err == nil {
			if op.At < at {
				return nil
			}
			// Saving again within a minute is Undo, so it goes back to its place.
			// SECOND_THOUGHT in web/src/core/engine.ts is the same minute.
			_, err = t.Exec(`UPDATE saved SET at = ?1, saved_at = CASE WHEN removed_at > 0 AND ?1 - removed_at > 60000 THEN ?1 ELSE saved_at END,
				place = CASE WHEN removed_at > 0 AND ?1 - removed_at > 60000 THEN '[]' ELSE place END, removed_at = 0, rev = ?2 WHERE item = ?3`, op.At, t.rev(), op.Item)
			return err
		}
		if !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		_, err = t.Exec(`INSERT INTO saved (item, feed, feed_title, at, saved_at, link, title, author, published, html, cleaner, excerpt, paid, thumbnail, attach_url, attach_type, rev)
			SELECT i.id, i.feed, CASE WHEN f.name <> '' THEN f.name ELSE f.title END, ?1, ?1, i.link, i.title, i.author, i.published, i.html, i.cleaner, i.excerpt, i.paid, i.thumbnail, i.attach_url, i.attach_type, ?2
			FROM items i JOIN feeds f ON f.id = i.feed WHERE i.id = ?3 AND i.removed = 0`, op.At, t.rev(), op.Item)
		return err
	case "unsave":
		_, err = t.Exec(`UPDATE saved SET at = ?1, removed_at = ?1, rev = ?2 WHERE item = ?3 AND at <= ?1`, op.At, t.rev(), op.Item)
		return err
	case "place":
		if len(op.Place) > 10 {
			return ErrInvalid
		}
		place, err := json.Marshal(append([]float64{}, op.Place...))
		if err != nil {
			return err
		}
		_, err = t.Exec(`UPDATE saved SET place = ?1, place_at = ?2, rev = ?3 WHERE item = ?4 AND removed_at = 0 AND place_at <= ?2`, string(place), op.At, t.rev(), op.Item)
		return err
	case "mute":
		return feed(`muted = ?`, op.On)
	case "private":
		return feed(`private = ?`, op.On)
	case "show":
		switch op.Show {
		case "", "open", "collapsed":
			return feed(`show = ?`, op.Show)
		}
		return ErrInvalid
	case "rename":
		if op.Name == nil {
			return ErrInvalid
		}
		return feed(`name = ?`, clean.Text(*op.Name, clean.MaxText))
	case "move":
		if !sectionExists(t, op.Section) {
			op.Section = ""
		}
		return feed(`section = ?`, op.Section)
	case "trial":
		var v Trial
		if op.Trial != nil && op.Trial.Until > 0 {
			v = *op.Trial
		}
		return feed(`trial_from = ?, trial_until = ?, trial_later = ?`, max(v.From, 0), v.Until, max(v.Later, 0))
	case "restore":
		return feed(`deleted_at = 0`)
	case "section":
		return upsertSection(t, op)
	case "section_delete":
		ids, err := column(t, `SELECT id FROM feeds WHERE section = ?`, op.Section)
		if err != nil {
			return err
		}
		for _, id := range ids {
			if _, err := t.Exec(`UPDATE feeds SET section = '', rev = ? WHERE id = ?`, t.rev(), id); err != nil {
				return err
			}
		}
		_, err = t.Exec(`UPDATE sections SET deleted_at = ?, name = '', rev = ? WHERE id = ?`, time.UnixMilli(op.At).Unix(), t.rev(), op.Section)
		return err
	case "event":
		var one int
		if t.QueryRow(`SELECT 1 FROM ops WHERE id = ?`, "undo:"+op.ID).Scan(&one) == nil {
			return nil
		}
		switch op.Action {
		case "opened", "skipped", "marked read", "saved":
		default:
			return ErrInvalid
		}
		switch op.Screen {
		case "list", "feed", "article", "catchup", "saved":
		default:
			return ErrInvalid
		}
		if _, err := t.Exec(`INSERT OR IGNORE INTO events VALUES (?,?,?,?,?)`, op.ID, op.Feed, op.Action, op.Screen, op.At); err != nil {
			return err
		}
		// Older apps show how Catch up went, and a trial shows what came of it.
		var trial bool
		if t.QueryRow(`SELECT trial_until > 0 FROM feeds WHERE id = ?`, op.Feed).Scan(&trial); !trial && op.Screen != "catchup" {
			return nil
		}
		return feed(`id = id`)
	case "event_undo":
		if len(op.Event) == 0 || len(op.Event) > 64 {
			return ErrInvalid
		}
		if err := t.QueryRow(`DELETE FROM events WHERE id = ? RETURNING feed`, op.Event).Scan(&op.Feed); err == nil {
			return feed(`id = id`)
		} else if !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		_, err := t.Exec(`INSERT OR IGNORE INTO ops SELECT ?, max(at) FROM ops`, "undo:"+op.Event)
		return err
	}
	return ErrInvalid
}

// webLink is an address on the web, or nil if it isn't one.
func webLink(s string) *url.URL {
	u, err := url.Parse(s)
	if err != nil || u.Scheme != "http" && u.Scheme != "https" || u.Hostname() == "" || len(s) > maxLink {
		return nil
	}
	return u
}

// saveArticle saves what a link led to, as it is now.
func saveArticle(t *tx, op Op) error {
	a := op.Article
	u := webLink(a.Link)
	if u == nil || op.Item >= 0 || len(a.Via) > maxVia {
		return ErrInvalid
	}
	for i := range a.Via {
		v := &a.Via[i]
		v.Source, v.Title, v.Published = clean.Text(v.Source, clean.MaxText), clean.Text(v.Title, clean.MaxText), max(v.Published, 0)
		if webLink(v.Link) == nil {
			v.Link = ""
		}
	}
	via, err := json.Marshal(append([]Via{}, a.Via...))
	if err != nil {
		return err
	}
	text := clean.HTML(a.HTML, a.Link)
	if text.HTML == "" {
		return ErrInvalid
	}
	_, err = t.Exec(`INSERT INTO saved (item, feed, feed_title, at, saved_at, link, title, author, published, html, cleaner, excerpt, rev, via)
		VALUES (?1, 0, ?2, ?3, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
		ON CONFLICT DO UPDATE SET at = ?3, saved_at = CASE WHEN removed_at > 0 AND ?3 - removed_at > 60000 THEN ?3 ELSE saved_at END,
			place = CASE WHEN removed_at > 0 AND ?3 - removed_at > 60000 THEN '[]' ELSE place END,
			via = CASE WHEN removed_at > 0 AND ?3 - removed_at > 60000 THEN ?12 ELSE via END, removed_at = 0,
			title = ?5, author = ?6, published = ?7, html = ?8, cleaner = ?9, excerpt = ?10, rev = ?11 WHERE at <= ?3`,
		op.Item, strings.TrimPrefix(u.Hostname(), "www."), op.At, a.Link, clean.Text(a.Title, clean.MaxText), clean.Text(a.Author, clean.MaxText), max(a.Published, 0),
		text.HTML, clean.Version, text.Excerpt, t.rev(), string(via))
	return err
}

func upsertSection(t *tx, op Op) error {
	if len(op.Section) != 36 {
		return ErrInvalid
	}
	name, pos, collapsed := "", 0.0, false
	var deleted int64
	err := t.QueryRow(`SELECT name, position, collapsed, deleted_at FROM sections WHERE id = ?`, op.Section).Scan(&name, &pos, &collapsed, &deleted)
	if deleted > 0 {
		return nil
	}
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	if op.Name != nil {
		if n := SectionName(*op.Name); n != "" {
			name = n
		}
	}
	if name == "" {
		return nil // never empty
	}
	if op.Position != nil {
		pos = *op.Position
	}
	if op.Collapsed != nil {
		collapsed = *op.Collapsed
	}
	_, err = t.Exec(`INSERT INTO sections (id, name, position, collapsed, rev) VALUES (?,?,?,?,?)
		ON CONFLICT (id) DO UPDATE SET name = excluded.name, position = excluded.position, collapsed = excluded.collapsed, rev = excluded.rev`,
		op.Section, name, pos, collapsed, t.rev())
	return err
}

// SectionName trims a name to at most 100 characters.
func SectionName(s string) string {
	r := []rune(clean.Text(s, clean.MaxText))
	if len(r) > 100 {
		r = r[:100]
	}
	return strings.TrimSpace(string(r))
}
