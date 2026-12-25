package store

import (
	"fmt"
	"testing"
	"time"
)

func TestStats(t *testing.T) {
	s := open(t)
	a, b, gone := addFeed(t, s, 1), addFeed(t, s, 2), addFeed(t, s, 3)
	ingest(t, s, a, batch(1, 900)) // the last 720 hours of them are recent
	ingest(t, s, gone, batch(990, 999))
	n := 0
	event := func(feed int64, action, screen string, ago time.Duration) {
		n++
		if err := s.Apply(Op{ID: fmt.Sprint("e", n), Type: "event", Feed: feed, Action: action, Screen: screen, At: t0.Add(-ago).UnixMilli()}); err != nil {
			t.Fatal(err)
		}
	}
	event(a, "opened", "list", time.Hour)
	event(a, "opened", "catchup", time.Hour)
	event(a, "opened", "feed", 50*time.Minute)
	event(a, "saved", "feed", time.Hour)
	event(a, "opened", "list", 31*24*time.Hour) // too long ago
	event(b, "skipped", "catchup", 2*time.Hour)
	event(gone, "opened", "list", time.Hour)
	if err := s.Unsubscribe(gone); err != nil {
		t.Fatal(err)
	}
	before := must(s.Sync(0)).Rev
	got := must(s.Stats())
	if got.Days != 30 || got.First != t0.Add(-31*24*time.Hour).Unix() {
		t.Errorf("days %d, first %d", got.Days, got.First)
	}
	want := []FeedStats{{ID: a, Visits: 2, Opened: 1, Saved: 1, New: 621}, {ID: b, Skipped: 1}}
	if fmt.Sprint(got.Feeds) != fmt.Sprint(want) {
		t.Errorf("got %+v, want %+v", got.Feeds, want)
	}
	// Half hours, since not every time zone is a whole number of hours away.
	if want := [][2]int64{{t0.Add(-time.Hour).Unix(), 3}}; fmt.Sprint(got.Times) != fmt.Sprint(want) {
		t.Errorf("times %v, want %v", got.Times, want)
	}
	if after := must(s.Sync(0)).Rev; after != before {
		t.Error("reading changed something")
	}
}
