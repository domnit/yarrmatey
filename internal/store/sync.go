package store

import (
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"sort"
)

// Variables, so tests can shrink them.
var (
	pageRows  = 300
	pageBytes = 1536 << 10
	latest    = 50  // items kept on the phone for every source
	fullText  = 500 // unread items per source sent with their text
)

// FeedRow is one source as the phone sees it.
type FeedRow struct {
	ID         int64  `json:"id"`
	URL        string `json:"url,omitempty"`
	OldURL     string `json:"oldUrl,omitempty"`
	Site       string `json:"site,omitempty"`
	Title      string `json:"title"`
	Name       string `json:"name,omitempty"`
	Icon       string `json:"icon,omitempty"`
	Section    string `json:"section,omitempty"`
	Muted      bool   `json:"muted,omitempty"`
	Private    bool   `json:"private,omitempty"`
	Show       string `json:"show,omitempty"` // how its posts start: open, collapsed, or as each device has it
	Marker     int64  `json:"marker"`
	MarkerAt   int64  `json:"markerAt"`
	PrevMarker int64  `json:"prevMarker"`
	Unread     int    `json:"unread"`
	LatestID   int64  `json:"latestId"`
	OldestID   int64  `json:"oldestId"`
	Error      string `json:"error,omitempty"`
	ErrorSince int64  `json:"errorSince,omitempty"`
	MissedAt   int64  `json:"missedAt,omitempty"`
	CatchUp    string `json:"catchUp"` // last 20 appearances, 1 for opened; only older apps use it
	DeletedAt  int64  `json:"deletedAt,omitempty"`
	Erased     bool   `json:"erased,omitempty"`

	Trial *TrialRow `json:"trial,omitempty"`
}

// TrialRow is a trial and what came of it so far.
type TrialRow struct {
	Trial
	Posts  int `json:"posts"`
	Opened int `json:"opened"` // times the source was opened
	Saved  int `json:"saved"`
}

type SectionRow struct {
	ID        string  `json:"id"`
	Name      string  `json:"name"`
	Position  float64 `json:"position"`
	Collapsed bool    `json:"collapsed"`
	Deleted   bool    `json:"deleted,omitempty"`
}

// ItemRow has no HTML when the phone should ask for it only if opened.
type ItemRow struct {
	ID         int64   `json:"id"`
	Feed       int64   `json:"feed"`
	Link       string  `json:"link,omitempty"`
	Title      string  `json:"title,omitempty"`
	Author     string  `json:"author,omitempty"`
	Published  int64   `json:"published,omitempty"`
	HTML       *string `json:"html,omitempty"`
	Excerpt    string  `json:"excerpt,omitempty"`
	TextLen    int     `json:"textLen,omitempty"`
	Paid       bool    `json:"paid,omitempty"` // the rest is for paying subscribers
	Thumbnail  string  `json:"thumbnail,omitempty"`
	AttachURL  string  `json:"attachUrl,omitempty"`
	AttachType string  `json:"attachType,omitempty"`
	Removed    bool    `json:"removed,omitempty"`
}

type SavedRow struct {
	ItemRow
	FeedTitle string          `json:"feedTitle"`
	SavedAt   int64           `json:"savedAt"`
	RemovedAt int64           `json:"removedAt,omitempty"`
	Place     json.RawMessage `json:"place,omitempty"` // where it was left
	PlaceAt   int64           `json:"placeAt,omitempty"`
	Via       json.RawMessage `json:"via,omitempty"` // the posts whose links led to it
}

// list is a stored JSON list to send, or nothing if it's empty.
func list(s string) json.RawMessage {
	if s == "[]" {
		return nil
	}
	return json.RawMessage(s)
}

// SyncPage is one page of everything changed since a revision.
type SyncPage struct {
	Epoch    string       `json:"epoch"`
	Rev      int64        `json:"rev"`
	Next     int64        `json:"next"`
	More     bool         `json:"more"`
	LastRun  int64        `json:"lastRun"`
	DiskLow  bool         `json:"diskLow,omitempty"`
	Feeds    []FeedRow    `json:"feeds"`
	Sections []SectionRow `json:"sections"`
	Items    []ItemRow    `json:"items"`
	Saved    []SavedRow   `json:"saved"`
	App      *AppRow      `json:"app,omitempty"`
	Speaks   bool         `json:"speaks,omitempty"` // it can read posts aloud
	Backup   *BackupRow   `json:"backup,omitempty"` // nothing if none are made elsewhere
}

// BackupRow is when the last backup elsewhere was made, or 0, and whether it's
// been too long. The server fills it in.
type BackupRow struct {
	At   int64 `json:"at"`
	Late bool  `json:"late,omitempty"`
}

// AppRow is the version that answers. The server fills it in.
type AppRow struct {
	Commit string `json:"commit"`
}

type ref struct {
	rev  int64
	kind byte
	id   int64
	key  string
	full bool
}

type window struct{ marker, latestFrom, fullFrom int64 }

// Sync returns what changed after a revision. It never changes anything.
func (s *Store) Sync(since int64) (*SyncPage, error) {
	t, err := s.read.Begin()
	if err != nil {
		return nil, err
	}
	defer t.Rollback()
	p := &SyncPage{Feeds: []FeedRow{}, Sections: []SectionRow{}, Items: []ItemRow{}, Saved: []SavedRow{}}
	if err := t.QueryRow(`SELECT epoch, rev, last_run, disk_low FROM settings`).Scan(&p.Epoch, &p.Rev, &p.LastRun, &p.DiskLow); err != nil {
		return nil, err
	}
	var refs []ref
	collect := func(kind byte, q string, args ...any) error {
		rows, err := t.Query(q, args...)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			r := ref{kind: kind}
			dst := any(&r.id)
			if kind == 's' {
				dst = &r.key
			}
			if err := rows.Scan(&r.rev, dst); err != nil {
				return err
			}
			refs = append(refs, r)
		}
		return rows.Err()
	}
	if err := collect('f', `SELECT rev, id FROM feeds WHERE rev > ? ORDER BY rev LIMIT ?`, since, pageRows+1); err != nil {
		return nil, err
	}
	if err := collect('s', `SELECT rev, id FROM sections WHERE rev > ? ORDER BY rev LIMIT ?`, since, pageRows+1); err != nil {
		return nil, err
	}
	if err := collect('v', `SELECT rev, item FROM saved WHERE rev > ? ORDER BY rev LIMIT ?`, since, pageRows+1); err != nil {
		return nil, err
	}
	if err := itemRefs(t, since, &refs); err != nil {
		return nil, err
	}
	sort.Slice(refs, func(i, j int) bool { return refs[i].rev < refs[j].rev })
	p.Next = p.Rev
	size := 0
	for i, r := range refs {
		if i == pageRows || size > pageBytes {
			p.More, p.Next = true, refs[i-1].rev
			break
		}
		switch r.kind {
		case 'f':
			f, err := readFeed(t, r.id)
			if err != nil {
				return nil, err
			}
			size += len(f.Icon) + 500
			p.Feeds = append(p.Feeds, f)
		case 's':
			var x SectionRow
			if err := t.QueryRow(`SELECT id, name, position, collapsed, deleted_at > 0 FROM sections WHERE id = ?`, r.key).Scan(&x.ID, &x.Name, &x.Position, &x.Collapsed, &x.Deleted); err != nil {
				return nil, err
			}
			p.Sections = append(p.Sections, x)
		case 'i':
			it, err := readItem(t, r.id, r.full)
			if err != nil {
				return nil, err
			}
			if it.HTML != nil {
				size += len(*it.HTML)
			}
			size += 500
			p.Items = append(p.Items, it)
		case 'v':
			var x SavedRow
			var html, place, via string
			if err := t.QueryRow(`SELECT item, feed, link, title, author, published, html, excerpt, paid, thumbnail, attach_url, attach_type, feed_title, saved_at, removed_at, place, place_at, via FROM saved WHERE item = ?`, r.id).
				Scan(&x.ID, &x.Feed, &x.Link, &x.Title, &x.Author, &x.Published, &html, &x.Excerpt, &x.Paid, &x.Thumbnail, &x.AttachURL, &x.AttachType, &x.FeedTitle, &x.SavedAt, &x.RemovedAt, &place, &x.PlaceAt, &via); err != nil {
				return nil, err
			}
			if x.RemovedAt > 0 {
				x = SavedRow{ItemRow: ItemRow{ID: x.ID, Feed: x.Feed}, SavedAt: x.SavedAt, RemovedAt: x.RemovedAt}
			} else {
				x.HTML = &html
				if x.PlaceAt > 0 {
					x.Place = json.RawMessage(place)
				}
				x.Via = list(via)
				size += len(html)
			}
			p.Saved = append(p.Saved, x)
		}
	}
	return p, nil
}

// itemRefs finds changed items the phone keeps: from the first unread one on,
// without gaps, and at least the latest 50 of each source.
func itemRefs(t *sql.Tx, since int64, refs *[]ref) error {
	windows := map[int64]window{}
	rows, err := t.Query(`SELECT id, marker,
		coalesce((SELECT id FROM items WHERE feed = feeds.id AND removed = 0 ORDER BY id DESC LIMIT 1 OFFSET ?), 0),
		coalesce((SELECT id FROM items WHERE feed = feeds.id AND removed = 0 ORDER BY id DESC LIMIT 1 OFFSET ?), 0)
		FROM feeds WHERE erased = 0`, latest, fullText)
	if err != nil {
		return err
	}
	for rows.Next() {
		var id int64
		var w window
		if err := rows.Scan(&id, &w.marker, &w.latestFrom, &w.fullFrom); err != nil {
			rows.Close()
			return err
		}
		windows[id] = w
	}
	if err := rows.Close(); err != nil {
		return err
	}
	rows, err = t.Query(`SELECT rev, id, feed, removed FROM items WHERE rev > ? ORDER BY rev`, since)
	if err != nil {
		return err
	}
	defer rows.Close()
	for n := 0; n <= pageRows && rows.Next(); {
		var r ref
		var feed int64
		var removed bool
		if err := rows.Scan(&r.rev, &r.id, &feed, &removed); err != nil {
			return err
		}
		w, ok := windows[feed]
		switch {
		case !ok, removed && since == 0, !removed && r.id <= w.marker && r.id <= w.latestFrom:
			continue
		}
		r.kind, r.full = 'i', r.id > w.fullFrom
		*refs = append(*refs, r)
		n++
	}
	return rows.Err()
}

func readFeed(t *sql.Tx, id int64) (f FeedRow, err error) {
	var icon []byte
	var trial TrialRow
	err = t.QueryRow(`SELECT id, url, old_url, site, title, name, icon, section, muted, private, show, marker, marker_at, prev_marker,
		(SELECT count(*) FROM items WHERE feed = feeds.id AND removed = 0 AND id > marker),
		coalesce((SELECT max(id) FROM items WHERE feed = feeds.id AND removed = 0), 0),
		coalesce((SELECT min(id) FROM items WHERE feed = feeds.id AND removed = 0), 0),
		error, error_since, missed_at, deleted_at, erased,
		coalesce((SELECT group_concat(x, '') FROM (SELECT x FROM (SELECT action = 'opened' AS x, at, rowid AS r FROM events WHERE feed = feeds.id AND screen = 'catchup' ORDER BY at DESC, rowid DESC LIMIT 20) ORDER BY at, r)), ''),
		trial_from, trial_until, trial_later
		FROM feeds WHERE id = ?`, id).Scan(&f.ID, &f.URL, &f.OldURL, &f.Site, &f.Title, &f.Name, &icon, &f.Section, &f.Muted, &f.Private, &f.Show,
		&f.Marker, &f.MarkerAt, &f.PrevMarker, &f.Unread, &f.LatestID, &f.OldestID, &f.Error, &f.ErrorSince, &f.MissedAt, &f.DeletedAt, &f.Erased, &f.CatchUp,
		&trial.From, &trial.Until, &trial.Later)
	if err == nil && trial.Until > 0 {
		f.Trial = &trial
		// Posts let go of since still count. Opened and saved are as in Stats.
		err = t.QueryRow(`SELECT (SELECT count(*) FROM items WHERE feed = ?1 AND published >= ?2),
			(SELECT count(*) FROM events WHERE feed = ?1 AND action = 'opened' AND screen IN ('list', 'catchup') AND at >= ?2 * 1000),
			(SELECT count(*) FROM events WHERE feed = ?1 AND action = 'saved' AND at >= ?2 * 1000)`, id, trial.From).Scan(&trial.Posts, &trial.Opened, &trial.Saved)
	}
	if len(icon) > 0 {
		f.Icon = "data:image/png;base64," + base64.StdEncoding.EncodeToString(icon)
	}
	return
}

type querier interface {
	QueryRow(string, ...any) *sql.Row
}

func readItem(t querier, id int64, full bool) (it ItemRow, err error) {
	var html string
	err = t.QueryRow(`SELECT id, feed, link, title, author, published, html, excerpt, text_len, paid, thumbnail, attach_url, attach_type, removed FROM items WHERE id = ?`, id).
		Scan(&it.ID, &it.Feed, &it.Link, &it.Title, &it.Author, &it.Published, &html, &it.Excerpt, &it.TextLen, &it.Paid, &it.Thumbnail, &it.AttachURL, &it.AttachType, &it.Removed)
	if full && !it.Removed {
		it.HTML = &html
	}
	return
}

// Post returns a post's text, whether it's still in its source or only saved.
func (s *Store) Post(id int64) (html string, err error) {
	err = s.read.QueryRow(`SELECT html FROM items WHERE id = ? AND removed = 0 UNION ALL SELECT html FROM saved WHERE item = ? AND removed_at = 0 LIMIT 1`, id, id).Scan(&html)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	return
}

// History pages back through one source's older items, oldest first.
func (s *Store) History(feed, before int64, limit int) ([]ItemRow, error) {
	rows, err := s.read.Query(`SELECT id FROM (SELECT id FROM items WHERE feed = ? AND removed = 0 AND id < ? ORDER BY id DESC LIMIT ?) ORDER BY id`, feed, before, min(limit, 100))
	if err != nil {
		return nil, err
	}
	var ids []int64
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return nil, err
		}
		ids = append(ids, id)
	}
	if err := rows.Close(); err != nil {
		return nil, err
	}
	out := []ItemRow{}
	for _, id := range ids {
		it, err := readItem(s.read, id, true)
		if err != nil {
			return nil, err
		}
		out = append(out, it)
	}
	return out, nil
}
