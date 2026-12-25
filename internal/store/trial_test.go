package store

import (
	"testing"
	"time"

	"github.com/domnit/yarrmatey/internal/fetch"
)

func TestTrial(t *testing.T) {
	s := open(t)
	const day = 24 * 3600
	start, end := t0.Unix(), t0.Unix()+30*day
	id := must(s.Subscribe("https://try.example/feed", "Try", "", 30))
	if plain := feedRow(t, s, addFeed(t, s, 1)); plain.Trial != nil {
		t.Errorf("an ordinary source is on trial: %+v", plain.Trial)
	}
	posts := batch(1, 5) // from before it
	for i := range 3 {
		it := item("new"+string(rune('a'+i)), 0)
		it.Published = t0.Add(time.Duration(i+1) * time.Hour)
		posts = append(posts, it)
	}
	s.Now = func() time.Time { return t0.Add(4 * time.Hour) }
	must(s.Ingest(id, &fetch.Feed{Title: "Try", Items: posts}))

	apply := func(op Op) {
		t.Helper()
		if op.Feed = id; op.At == 0 {
			op.At = t0.Add(3 * time.Hour).UnixMilli()
		}
		if err := s.Apply(op); err != nil {
			t.Fatal(err)
		}
	}
	apply(Op{ID: "e1", Type: "event", Action: "opened", Screen: "list"})
	apply(Op{ID: "e2", Type: "event", Action: "opened", Screen: "catchup"})
	apply(Op{ID: "e3", Type: "event", Action: "opened", Screen: "feed"}) // a post, not the source
	rev := must(s.Sync(0)).Rev
	apply(Op{ID: "e4", Type: "event", Action: "saved", Screen: "feed"})
	if p := must(s.Sync(rev)); len(p.Feeds) != 1 {
		t.Error("the phone isn't told what happened during a trial")
	}
	want := TrialRow{Trial: Trial{From: start, Until: end}, Posts: 3, Opened: 2, Saved: 1}
	if got := feedRow(t, s, id).Trial; got == nil || *got != want {
		t.Fatalf("got %+v, want %+v", got, want)
	}

	// Put off, dropped and taken back, it's as it was.
	want.Later = end + day
	apply(Op{ID: "t1", Type: "trial", Trial: &want.Trial})
	if err := s.Unsubscribe(id); err != nil {
		t.Fatal(err)
	}
	apply(Op{ID: "r1", Type: "restore"})
	if got := feedRow(t, s, id).Trial; got == nil || *got != want {
		t.Errorf("got %+v, want %+v", got, want)
	}

	// Kept, and back on trial by Undo.
	apply(Op{ID: "t2", Type: "trial"})
	if got := feedRow(t, s, id).Trial; got != nil {
		t.Errorf("kept, but on trial: %+v", got)
	}
	apply(Op{ID: "t3", Type: "trial", Trial: &want.Trial})
	if got := feedRow(t, s, id).Trial; got == nil || *got != want {
		t.Errorf("got %+v, want %+v", got, want)
	}

	// Followed again after it was dropped, only what was asked for then counts.
	if err := s.Unsubscribe(id); err != nil {
		t.Fatal(err)
	}
	must(s.Subscribe("https://try.example/feed", "Try", "", 0))
	if got := feedRow(t, s, id).Trial; got != nil {
		t.Errorf("followed for good, but on trial: %+v", got)
	}
	long := must(s.Subscribe("https://long.example/feed", "", "", 1e9))
	if got := feedRow(t, s, long).Trial; got == nil || got.Until-got.From != maxTrial*day {
		t.Errorf("no limit: %+v", got)
	}
}
