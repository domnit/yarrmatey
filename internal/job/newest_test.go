package job

import (
	"errors"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/domnit/yarrmatey/internal/fetch"
	"github.com/domnit/yarrmatey/internal/store"
)

func TestLooksForANewerVersion(t *testing.T) {
	const runs = "https://api.github.com/repos/o/r/actions/workflows/check.yml/runs?branch=main&event=push&status=success&per_page=1"
	const compare = "https://api.github.com/repos/o/r/compare/old...new"
	since, down := "", false
	e := setup(t, func(u string, _ *fetch.Validators) (*fetch.Response, error) {
		switch {
		case down:
			return nil, errors.New("down")
		case u == runs:
			return &fetch.Response{Body: []byte(`{"workflow_runs":[{"head_sha":"new","updated_at":"2026-12-25T15:32:11Z"}]}`)}, nil
		case u == compare:
			return &fetch.Response{Body: []byte(since)}, nil
		}
		return &fetch.Response{Status: 404}, nil
	})
	get := func() store.Newest {
		t.Helper()
		n, err := e.s.Newest()
		if err != nil {
			t.Fatal(err)
		}
		return n
	}
	e.run(store.DueAll)
	if len(e.f.calls) != 0 {
		t.Error("a version built by hand asks for others", e.f.calls)
	}

	e.r.Source, e.r.Commit = "o/r", "old"
	since = `{"status":"ahead","total_commits":3,"commits":[
		{"parents":[{}],"commit":{"message":"First\n\nWhy."}},
		{"parents":[{},{}],"commit":{"message":"Merge it"}},
		{"parents":[{}],"commit":{"message":"` + strings.Repeat("é", 300) + `"}}]}`
	first := e.now
	e.run(store.DueOpen)
	n := get()
	if n.Changes != 2 || !slices.Equal(n.Titles, []string{strings.Repeat("é", 200) + "…", "First"}) || n.Checked != e.now.Unix() || time.Unix(n.Passed, 0).UTC().Hour() != 15 {
		t.Errorf("%+v", n)
	}

	e.now = first.Add(9 * time.Minute)
	e.run(store.DueManual)
	if e.f.calls[runs] != 1 {
		t.Error("asks too often")
	}
	e.now, down = first.Add(11*time.Minute), true
	e.run(store.DueOpen)
	if got := get(); got.Changes != 2 || got.Checked != first.Unix() || got.Tried != e.now.Unix() {
		t.Errorf("no answer took the last one away: %+v", got)
	}
	down = false
	for _, status := range []string{"identical", "behind", "diverged"} {
		e.now = e.now.Add(11 * time.Minute)
		since = `{"status":"` + status + `","total_commits":4}`
		e.run(store.DueOpen)
		if got := get(); got.Changes != 0 || got.Titles != nil || got.Checked != e.now.Unix() {
			t.Errorf("%s: %+v", status, got)
		}
	}

	e.r.Commit = "unknown to GitHub" // and just started, so it doesn't wait
	e.run(store.DueOpen)
	if got := get(); got.From != e.r.Commit || got.Checked != 0 || got.Tried != e.now.Unix() {
		t.Errorf("%+v", got)
	}
}
