package store

import (
	"crypto/rand"
	"fmt"

	"github.com/domnit/yarrmatey/internal/clean"
	"github.com/domnit/yarrmatey/internal/opml"
)

func uuid() string {
	b := make([]byte, 16)
	rand.Read(b)
	b[6], b[8] = b[6]&0x0f|0x40, b[8]&0x3f|0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[:4], b[4:6], b[6:8], b[8:10], b[10:])
}

// Import subscribes to a list, merging into sections with the same name.
func (s *Store) Import(list []opml.Source) (added, existing int, err error) {
	err = s.write(func(t *tx) error {
		added, existing = 0, 0
		sections := map[string]string{}
		var last float64
		rows, err := t.Query(`SELECT id, name, position FROM sections WHERE deleted_at = 0 ORDER BY position DESC`)
		if err != nil {
			return err
		}
		for rows.Next() {
			var id, name string
			var pos float64
			if err := rows.Scan(&id, &name, &pos); err != nil {
				rows.Close()
				return err
			}
			sections[name], last = id, max(last, pos)
		}
		if err := rows.Close(); err != nil {
			return err
		}
		for _, src := range list {
			var id, deleted int64
			if t.QueryRow(`SELECT id, deleted_at FROM feeds WHERE url = ? AND erased = 0`, src.URL).Scan(&id, &deleted) == nil {
				if deleted == 0 {
					existing++
					continue
				}
				if _, err := t.Exec(`UPDATE feeds SET deleted_at = 0, gone = 0, rev = ? WHERE id = ?`, t.rev(), id); err != nil {
					return err
				}
				added++
				continue
			}
			section := ""
			if name := SectionName(src.Section); name != "" {
				if section = sections[name]; section == "" {
					section = uuid()
					sections[name] = section
					last++
					if _, err := t.Exec(`INSERT INTO sections (id, name, position, rev) VALUES (?,?,?,?)`, section, name, last, t.rev()); err != nil {
						return err
					}
				}
			}
			if _, err := t.Exec(`INSERT INTO feeds (url, title, section, cleaner, rev) VALUES (?,?,?,?,?)`, src.URL, src.Title, section, clean.Version, t.rev()); err != nil {
				return err
			}
			added++
		}
		return nil
	})
	return
}

// Export lists every subscription, in section order.
func (s *Store) Export() (out []opml.Source, err error) {
	rows, err := s.read.Query(`SELECT f.url, CASE WHEN f.name <> '' THEN f.name ELSE f.title END AS title, coalesce(s.name, '')
		FROM feeds f LEFT JOIN sections s ON s.id = f.section AND s.deleted_at = 0
		WHERE f.deleted_at = 0 AND f.erased = 0 ORDER BY s.id IS NULL, s.position, s.name, title COLLATE NOCASE`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var x opml.Source
		if err := rows.Scan(&x.URL, &x.Title, &x.Section); err != nil {
			return nil, err
		}
		out = append(out, x)
	}
	return out, rows.Err()
}

// AllSaved returns Read later with its text, newest saved first.
func (s *Store) AllSaved() ([]SavedRow, error) {
	rows, err := s.read.Query(`SELECT item, feed, link, title, author, published, html, excerpt, paid, thumbnail, attach_url, attach_type, feed_title, saved_at, via FROM saved WHERE removed_at = 0 ORDER BY saved_at DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []SavedRow{}
	for rows.Next() {
		var x SavedRow
		var html, via string
		if err := rows.Scan(&x.ID, &x.Feed, &x.Link, &x.Title, &x.Author, &x.Published, &html, &x.Excerpt, &x.Paid, &x.Thumbnail, &x.AttachURL, &x.AttachType, &x.FeedTitle, &x.SavedAt, &via); err != nil {
			return nil, err
		}
		x.HTML, x.Via = &html, list(via)
		out = append(out, x)
	}
	return out, rows.Err()
}
