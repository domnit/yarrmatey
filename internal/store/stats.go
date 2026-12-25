package store

import "time"

const (
	statDays = 30
	halfHour = 1800 // seconds; no time zone needs anything finer
)

// Stats is what the last 30 days' events and posts add up to.
type Stats struct {
	Days  int         `json:"days"`
	First int64       `json:"first"` // when the first event ever was, or 0
	Feeds []FeedStats `json:"feeds"`
	Times [][2]int64  `json:"times"` // half hours in which anything was opened, and how often
}

type FeedStats struct {
	ID      int64 `json:"id"`
	Visits  int   `json:"visits"`  // times the source was opened
	Opened  int   `json:"opened"`  // posts opened in it
	Skipped int   `json:"skipped"` // in Catch up
	Saved   int   `json:"saved"`
	New     int   `json:"new"` // posts it published
}

// Stats adds them up. Sources no longer followed are left out.
func (s *Store) Stats() (Stats, error) {
	out := Stats{Days: statDays, Feeds: []FeedStats{}, Times: [][2]int64{}}
	since := s.Now().Add(-statDays * 24 * time.Hour)
	if err := s.read.QueryRow(`SELECT coalesce(min(at), 0) / 1000 FROM events`).Scan(&out.First); err != nil {
		return out, err
	}
	rows, err := s.read.Query(`SELECT f.id, coalesce(visits, 0), coalesce(opened, 0), coalesce(skipped, 0), coalesce(saved, 0), coalesce(new, 0) FROM feeds f
		LEFT JOIN (SELECT feed, sum(action = 'opened' AND screen IN ('list', 'catchup')) AS visits, sum(action = 'opened' AND screen NOT IN ('list', 'catchup')) AS opened,
			sum(action = 'skipped') AS skipped, sum(action = 'saved') AS saved FROM events WHERE at >= ?1 GROUP BY feed) e ON e.feed = f.id
		LEFT JOIN (SELECT feed, count(*) AS new FROM items WHERE removed = 0 AND published >= ?2 GROUP BY feed) i ON i.feed = f.id
		WHERE f.deleted_at = 0 AND f.erased = 0 AND (e.feed IS NOT NULL OR i.feed IS NOT NULL) ORDER BY f.id`, since.UnixMilli(), since.Unix())
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var f FeedStats
		if err := rows.Scan(&f.ID, &f.Visits, &f.Opened, &f.Skipped, &f.Saved, &f.New); err != nil {
			return out, err
		}
		out.Feeds = append(out.Feeds, f)
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	times, err := s.read.Query(`SELECT at / 1000 / ?1 * ?1 AS t, count(*) FROM events JOIN feeds f ON f.id = feed
		WHERE at >= ?2 AND action = 'opened' AND f.deleted_at = 0 GROUP BY t ORDER BY t`, halfHour, since.UnixMilli())
	if err != nil {
		return out, err
	}
	defer times.Close()
	for times.Next() {
		var t [2]int64
		if err := times.Scan(&t[0], &t[1]); err != nil {
			return out, err
		}
		out.Times = append(out.Times, t)
	}
	return out, times.Err()
}
