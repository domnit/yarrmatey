package store

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/domnit/yarrmatey/internal/clean"
	"github.com/domnit/yarrmatey/internal/fetch"
)

var t0 = time.Date(2026, 12, 24, 12, 0, 0, 0, time.UTC)

func open(t *testing.T) *Store {
	t.Helper()
	s, err := Open(filepath.Join(t.TempDir(), "r.db"))
	if err != nil {
		t.Fatal(err)
	}
	s.Now = func() time.Time { return t0 }
	t.Cleanup(func() { s.Close() })
	return s
}

func must[T any](v T, err error) T {
	if err != nil {
		panic(err)
	}
	return v
}

func item(key string, age int) fetch.Item {
	return fetch.Item{Key: "g:" + key, Link: "https://a.example/" + key, Title: "t" + key, HTML: "<p>" + key + "</p>", Excerpt: key,
		TextLen: len(key), Published: t0.Add(-time.Duration(age) * time.Hour)}
}

func batch(from, to int) (out []fetch.Item) {
	for i := from; i <= to; i++ {
		out = append(out, item(fmt.Sprint(i), 1000-i))
	}
	return
}

func addFeed(t *testing.T, s *Store, n int) int64 {
	t.Helper()
	id := must(s.Subscribe(fmt.Sprintf("https://f%d.example/feed", n), fmt.Sprintf("F%d", n), "", 0))
	return id
}

func ingest(t *testing.T, s *Store, feed int64, items []fetch.Item) int {
	t.Helper()
	return must(s.Ingest(feed, &fetch.Feed{Title: "F", Site: "https://a.example/", Items: items}))
}

func feedRow(t *testing.T, s *Store, id int64) FeedRow {
	t.Helper()
	for _, f := range syncAll(t, s, 0).Feeds {
		if f.ID == id {
			return f
		}
	}
	t.Fatalf("feed %d not in sync", id)
	return FeedRow{}
}

func syncAll(t *testing.T, s *Store, since int64) *SyncPage {
	t.Helper()
	all := &SyncPage{Next: since}
	for {
		p := must(s.Sync(all.Next))
		all.Feeds = append(all.Feeds, p.Feeds...)
		all.Sections = append(all.Sections, p.Sections...)
		all.Items = append(all.Items, p.Items...)
		all.Saved = append(all.Saved, p.Saved...)
		if p.More && p.Next <= all.Next {
			t.Fatal("paging doesn't advance")
		}
		all.Next, all.Rev, all.Epoch = p.Next, p.Rev, p.Epoch
		if !p.More {
			return all
		}
	}
}

func apply(t *testing.T, s *Store, ops ...string) {
	t.Helper()
	for _, o := range ops {
		var op Op
		if err := json.Unmarshal([]byte(o), &op); err != nil {
			t.Fatal(err)
		}
		if err := s.Apply(op); err != nil {
			t.Fatalf("%s: %v", o, err)
		}
	}
}

func ms(offset time.Duration) int64 { return t0.Add(offset).UnixMilli() }

func TestNewSourceStartsWithThreeUnread(t *testing.T) {
	s := open(t)
	f := addFeed(t, s, 1)
	ingest(t, s, f, batch(1, 10))
	if r := feedRow(t, s, f); r.Unread != 3 {
		t.Errorf("unread %d", r.Unread)
	}
	g := addFeed(t, s, 2)
	ingest(t, s, g, batch(1, 2))
	if r := feedRow(t, s, g); r.Unread != 2 {
		t.Errorf("small feed unread %d", r.Unread)
	}
	ingest(t, s, f, batch(1, 12))
	if r := feedRow(t, s, f); r.Unread != 5 {
		t.Errorf("after two more: %d", r.Unread)
	}
}

func TestIdsFollowPublishDateAndLatePostsArriveUnread(t *testing.T) {
	s := open(t)
	f := addFeed(t, s, 1)
	ingest(t, s, f, batch(5, 10))
	top := feedRow(t, s, f).LatestID
	apply(t, s, fmt.Sprintf(`{"id":"a","type":"marker","feed":%d,"marker":%d,"at":%d}`, f, top, ms(0)))
	ingest(t, s, f, append(batch(1, 1), batch(5, 10)...)) // published before everything we have
	r := feedRow(t, s, f)
	if r.Unread != 1 || r.LatestID <= top {
		t.Errorf("%+v", r)
	}
	var last int64
	for _, it := range syncAll(t, s, 0).Items {
		if it.ID == r.LatestID && it.Title != "t1" {
			t.Errorf("late post should be last, got %s", it.Title)
		}
		last = max(last, it.ID)
	}
}

func TestMatching(t *testing.T) {
	s := open(t)
	a, b := addFeed(t, s, 1), addFeed(t, s, 2)
	ingest(t, s, a, batch(1, 5))
	ingest(t, s, b, batch(1, 5)) // same ids and links, separate source
	if n := len(syncAll(t, s, 0).Items); n != 10 {
		t.Fatalf("%d items", n)
	}
	rev := syncAll(t, s, 0).Next

	// Unchanged: nothing moves.
	if n := ingest(t, s, a, batch(1, 5)); n != 0 {
		t.Errorf("%d changes from an identical fetch", n)
	}
	if p := syncAll(t, s, rev); len(p.Items) != 0 {
		t.Errorf("unchanged fetch synced %d items", len(p.Items))
	}

	// Edited: text updates in place, not unread again.
	apply(t, s, fmt.Sprintf(`{"id":"a","type":"marker","feed":%d,"marker":%d,"at":%d}`, a, feedRow(t, s, a).LatestID, ms(0)))
	edited := batch(1, 5)
	edited[2].HTML = "<p>edited</p>"
	ingest(t, s, a, edited)
	p := syncAll(t, s, rev)
	if len(p.Items) != 1 || *p.Items[0].HTML != "<p>edited</p>" || feedRow(t, s, a).Unread != 0 {
		t.Errorf("edit: %d items, unread %d", len(p.Items), feedRow(t, s, a).Unread)
	}

	// All ids change at once: match by link.
	changed := batch(1, 6)
	for i := range changed {
		changed[i].Key = "g:new" + changed[i].Key
	}
	ingest(t, s, a, changed)
	if r := feedRow(t, s, a); r.Unread != 1 {
		t.Errorf("changed ids: unread %d", r.Unread)
	}
	// ...and the new ids are remembered.
	ingest(t, s, a, changed)
	if r := feedRow(t, s, a); r.Unread != 1 {
		t.Errorf("second fetch with new ids: unread %d", r.Unread)
	}
	// Two posts may share a link when their ids differ.
	extra := append(changed, item("7", 1), item("8", 1))
	extra[6].Link, extra[7].Link = "https://same.example/", "https://same.example/"
	ingest(t, s, a, extra)
	if r := feedRow(t, s, a); r.Unread != 3 {
		t.Errorf("shared link: unread %d", r.Unread)
	}
}

func TestMissedPosts(t *testing.T) {
	s := open(t)
	f := addFeed(t, s, 1)
	ingest(t, s, f, batch(1, 5))
	ingest(t, s, f, batch(5, 9))
	if feedRow(t, s, f).MissedAt != 0 {
		t.Error("overlap reported as missed")
	}
	ingest(t, s, f, batch(20, 25))
	if feedRow(t, s, f).MissedAt == 0 {
		t.Error("gap not reported")
	}
}

func TestMarkerRules(t *testing.T) {
	s := open(t)
	f := addFeed(t, s, 1)
	ingest(t, s, f, batch(1, 10))
	top := feedRow(t, s, f).LatestID
	op := func(id string, marker int64, at time.Duration) string {
		return fmt.Sprintf(`{"id":"%s","type":"marker","feed":%d,"marker":%d,"prev":%d,"at":%d}`, id, f, marker, 3, ms(at))
	}
	apply(t, s, op("1", top, -time.Minute))
	if r := feedRow(t, s, f); r.Marker != top || r.PrevMarker != 3 || r.Unread != 0 {
		t.Fatalf("%+v", r)
	}
	apply(t, s, op("2", 4, -2*time.Minute)) // older action from another device
	if r := feedRow(t, s, f); r.Marker != top {
		t.Error("an older action won")
	}
	apply(t, s, op("3", 4, 0))
	if r := feedRow(t, s, f); r.Marker != 4 || r.Unread != int(top-4) {
		t.Errorf("mark unread from here: %+v", r)
	}
	apply(t, s, op("1", top, -time.Minute)) // same change sent twice
	if r := feedRow(t, s, f); r.Marker != 4 {
		t.Error("repeat applied twice")
	}
	// Offline: marker stops at what the phone knew.
	ingest(t, s, f, batch(1, 12))
	apply(t, s, op("5", top, 0))
	if r := feedRow(t, s, f); r.Unread != 2 {
		t.Errorf("unread %d", r.Unread)
	}
	// A clock running fast can't lock out later actions.
	apply(t, s, op("6", 2, 1000*time.Hour), op("7", top, 0))
	if r := feedRow(t, s, f); r.Marker != top {
		t.Error("future clock won")
	}
	apply(t, s, op("8", 1<<50, 0))
	if r := feedRow(t, s, f); r.Marker > r.LatestID {
		t.Error("marker beyond the newest item")
	}
}

func TestSections(t *testing.T) {
	s := open(t)
	f := addFeed(t, s, 1)
	const A, B = "11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"
	apply(t, s,
		`{"id":"1","type":"section","section":"`+A+`","name":"  News \n ","position":2}`,
		fmt.Sprintf(`{"id":"2","type":"move","feed":%d,"section":"%s"}`, f, A))
	if r := feedRow(t, s, f); r.Section != A {
		t.Fatalf("%+v", r)
	}
	if sec := syncAll(t, s, 0).Sections[0]; sec.Name != "News" || sec.Position != 2 {
		t.Errorf("%+v", sec)
	}
	apply(t, s, `{"id":"3","type":"section","section":"`+A+`","collapsed":true}`)
	if sec := syncAll(t, s, 0).Sections[0]; sec.Name != "News" || !sec.Collapsed {
		t.Errorf("partial change lost data: %+v", sec)
	}
	apply(t, s, `{"id":"4","type":"section","section":"`+A+`","name":"   "}`)
	if sec := syncAll(t, s, 0).Sections[0]; sec.Name != "News" {
		t.Errorf("empty name accepted")
	}
	apply(t, s, `{"id":"5","type":"section","section":"`+B+`","name":"`+strings.Repeat("é", 200)+`"}`)
	for _, sec := range syncAll(t, s, 0).Sections {
		if sec.ID == B && len([]rune(sec.Name)) != 100 {
			t.Errorf("name is %d characters", len([]rune(sec.Name)))
		}
	}
	apply(t, s, `{"id":"6","type":"section_delete","section":"`+A+`"}`)
	if r := feedRow(t, s, f); r.Section != "" || r.DeletedAt != 0 {
		t.Errorf("%+v", r)
	}
	// A move still queued for a deleted or unknown section lands in Other.
	apply(t, s, fmt.Sprintf(`{"id":"7","type":"move","feed":%d,"section":"%s"}`, f, B),
		fmt.Sprintf(`{"id":"8","type":"move","feed":%d,"section":"%s"}`, f, A))
	if r := feedRow(t, s, f); r.Section != "" {
		t.Errorf("section %q", r.Section)
	}
}

func TestFeedOps(t *testing.T) {
	s := open(t)
	f := addFeed(t, s, 1)
	apply(t, s, fmt.Sprintf(`{"id":"1","type":"rename","feed":%d,"name":" <b>Mine</b> "}`, f),
		fmt.Sprintf(`{"id":"2","type":"mute","feed":%d,"on":true}`, f),
		fmt.Sprintf(`{"id":"3","type":"private","feed":%d,"on":true}`, f),
		fmt.Sprintf(`{"id":"4","type":"show","feed":%d,"show":"collapsed"}`, f))
	if err := s.Apply(Op{ID: "5", Type: "show", Feed: f, Show: "sideways"}); err == nil {
		t.Error("unknown way to show posts accepted")
	}
	if r := feedRow(t, s, f); r.Name != "<b>Mine</b>" || !r.Muted || !r.Private || r.Show != "collapsed" {
		t.Errorf("%+v", r)
	}
	if err := s.Apply(Op{ID: "x", Type: "nonsense"}); err == nil {
		t.Error("unknown op accepted")
	}
	if err := s.Apply(Op{Type: "mute", Feed: f}); err == nil {
		t.Error("op without id accepted")
	}
}

func TestSavedSurviveEverything(t *testing.T) {
	s := open(t)
	f := addFeed(t, s, 1)
	ingest(t, s, f, batch(1, 5))
	id := feedRow(t, s, f).LatestID
	apply(t, s, fmt.Sprintf(`{"id":"1","type":"save","item":%d,"at":%d}`, id, ms(0)))
	must(0, s.Unsubscribe(f))
	s.Now = func() time.Time { return t0.Add(8 * 24 * time.Hour) }
	must(0, s.Housekeep())
	p := syncAll(t, s, 0)
	if len(p.Saved) != 1 || *p.Saved[0].HTML != "<p>5</p>" || p.Saved[0].FeedTitle != "F" {
		t.Fatalf("%+v", p.Saved)
	}
	if len(p.Feeds) != 1 || !p.Feeds[0].Erased || p.Feeds[0].URL != "" {
		t.Errorf("%+v", p.Feeds)
	}
	var n int
	s.db.QueryRow(`SELECT count(*) FROM items`).Scan(&n)
	if n != 0 {
		t.Errorf("%d items left", n)
	}
	apply(t, s, fmt.Sprintf(`{"id":"2","type":"unsave","item":%d,"at":%d}`, id, ms(time.Minute)),
		fmt.Sprintf(`{"id":"3","type":"save","item":%d,"at":%d}`, id, ms(0))) // older save loses
	if p := syncAll(t, s, 0); p.Saved[0].RemovedAt == 0 {
		t.Error("older save won")
	}
}

func TestSaveArticle(t *testing.T) {
	s := open(t)
	save := func(id string, item int64, link, html string, at time.Duration) error {
		return s.Apply(Op{ID: id, Type: "save", Item: item, At: ms(at), Article: &Article{Link: link, Title: "T", Author: "Ann", Published: 5, HTML: html}})
	}
	s.Now = func() time.Time { return t0.Add(24 * time.Hour) }
	for i, bad := range []struct {
		item       int64
		link, html string
	}{{5, "https://www.b.example/a", "<p>x</p>"}, {-5, "javascript:alert(1)", "<p>x</p>"}, {-5, "https:", "<p>x</p>"}, {-5, "https://b.example/a", "<script>x</script>"}} {
		if err := save(fmt.Sprint("bad", i), bad.item, bad.link, bad.html, 0); !errors.Is(err, ErrInvalid) {
			t.Errorf("%+v: %v", bad, err)
		}
	}
	must(0, save("1", -5, "https://www.b.example/a", `<p onclick="x()">One <a href="/more">more</a></p><script>x()</script>`, 0))
	got := syncAll(t, s, 0).Saved
	if len(got) != 1 || got[0].ID != -5 || got[0].Feed != 0 || got[0].FeedTitle != "b.example" || got[0].Title != "T" || got[0].Author != "Ann" || got[0].Published != 5 || got[0].Excerpt == "" ||
		strings.Contains(*got[0].HTML, "script") || strings.Contains(*got[0].HTML, "onclick") || !strings.Contains(*got[0].HTML, `href="https://www.b.example/more"`) {
		t.Fatalf("%+v", got)
	}
	if text, err := s.Post(-5); err != nil || text != *got[0].HTML {
		t.Error(text, err)
	}
	if got[0].Via != nil {
		t.Errorf("via %s", got[0].Via)
	}
	first := got[0].SavedAt
	// Taken out and put back at once, it's in its place. Later it's new, and says what it says then.
	apply(t, s, fmt.Sprintf(`{"id":"2","type":"unsave","item":-5,"at":%d}`, ms(time.Hour)), fmt.Sprintf(`{"id":"3","type":"save","item":-5,"at":%d}`, ms(time.Hour+time.Second)))
	if got := syncAll(t, s, 0).Saved; got[0].RemovedAt != 0 || got[0].SavedAt != first {
		t.Errorf("%+v", got)
	}
	apply(t, s, fmt.Sprintf(`{"id":"4","type":"unsave","item":-5,"at":%d}`, ms(2*time.Hour)))
	must(0, save("5", -5, "https://www.b.example/a", "<p>Two</p>", time.Hour)) // an older one loses
	if got := syncAll(t, s, 0).Saved; got[0].RemovedAt == 0 {
		t.Errorf("%+v", got)
	}
	must(0, save("6", -5, "https://www.b.example/a", "<p>Two</p>", 3*time.Hour))
	if got := syncAll(t, s, 0).Saved; got[0].RemovedAt != 0 || got[0].SavedAt != ms(3*time.Hour) || *got[0].HTML != "<p>Two</p>" {
		t.Errorf("%+v", got)
	}
	must(0, s.Housekeep())
	if got := syncAll(t, s, 0).Saved; len(got) != 1 {
		t.Errorf("%+v", got)
	}
}

// What led to it stays what it was found through first, until it's found anew.
func TestSavedVia(t *testing.T) {
	s := open(t)
	s.Now = func() time.Time { return t0.Add(24 * time.Hour) }
	n := 0
	save := func(source string, at time.Duration) string {
		n++
		must(0, s.Apply(Op{ID: fmt.Sprint(n), Type: "save", Item: -5, At: ms(at), Article: &Article{Link: "https://b.example/a", HTML: "<p>x</p>",
			Via: []Via{{Feed: 1, Item: 7, Source: source, Title: " T ", Link: "javascript:alert(1)"}, {Item: -9, Source: "c.example", Link: "https://c.example/a", Published: 4}}}}))
		x := syncAll(t, s, 0).Saved[0]
		if all := must(s.AllSaved()); string(all[0].Via) != string(x.Via) {
			t.Errorf("a backup has %s", all[0].Via)
		}
		return string(x.Via)
	}
	first := `[{"feed":1,"item":7,"source":"A","title":"T"},{"item":-9,"source":"c.example","link":"https://c.example/a","published":4}]`
	if got := save("A", 0); got != first {
		t.Error(got)
	}
	if got := save("B", time.Hour); got != first {
		t.Error(got)
	}
	apply(t, s, fmt.Sprintf(`{"id":"u","type":"unsave","item":-5,"at":%d}`, ms(2*time.Hour)))
	if got := save("B", 3*time.Hour); got == first {
		t.Error(got)
	}
}

// A source is unread from one place on. Versions before this one could also
// keep single posts before it.
func TestAMarkerIsAllThatIsUnread(t *testing.T) {
	s := open(t)
	f := addFeed(t, s, 1)
	ingest(t, s, f, batch(1, 80))
	top := feedRow(t, s, f).LatestID
	s.Now = func() time.Time { return t0.Add(time.Hour) }
	apply(t, s, fmt.Sprintf(`{"id":"1","type":"marker","feed":%d,"marker":%d,"prev":0,"kept":[%d],"at":%d}`, f, top, top-3, ms(time.Second)))
	if r := feedRow(t, s, f); r.Unread != 0 {
		t.Errorf("kept by a phone that hasn't updated yet: %+v", r)
	}
	apply(t, s, fmt.Sprintf(`{"id":"2","type":"marker","feed":%d,"marker":%d,"prev":0,"at":%d}`, f, top-71, ms(2*time.Second)))
	if r := feedRow(t, s, f); r.Unread != 71 {
		t.Errorf("unread from there on: %+v", r)
	}
	// A new phone gets everything from the first unread one on, without gaps.
	if n := len(syncAll(t, s, 0).Items); n != 71 {
		t.Errorf("%d items", n)
	}
}

func TestPostsKeptBeforeAreSentAsRead(t *testing.T) {
	s := open(t)
	f, other := addFeed(t, s, 1), addFeed(t, s, 2)
	ingest(t, s, f, batch(1, 5))
	since := must(s.Sync(0)).Rev
	must(s.db.Exec(`UPDATE feeds SET kept = '[2]', marker = (SELECT max(id) FROM items) WHERE id = ?`, f))
	must(s.db.Exec(`ALTER TABLE saved DROP COLUMN place; ALTER TABLE saved DROP COLUMN place_at; ALTER TABLE saved DROP COLUMN via; ALTER TABLE feeds DROP COLUMN show`)) // so that it can be added again
	must(s.db.Exec(fmt.Sprintf(`PRAGMA user_version = %d`, len(migrations)-4)))
	if err := s.migrate(); err != nil {
		t.Fatal(err)
	}
	p := must(s.Sync(since))
	if len(p.Feeds) != 1 || p.Feeds[0].ID != f || p.Feeds[0].Unread != 0 {
		t.Errorf("sent again, without %d: %+v", other, p.Feeds)
	}
}

func TestWhereASavedPostWasLeft(t *testing.T) {
	s := open(t)
	f := addFeed(t, s, 1)
	ingest(t, s, f, batch(1, 5))
	id := feedRow(t, s, f).LatestID
	s.Now = func() time.Time { return t0.Add(24 * time.Hour) }
	do := func(n int, kind, place string, after time.Duration) {
		apply(t, s, fmt.Sprintf(`{"id":"%d","type":%q,"item":%d,"place":%s,"at":%d}`, n, kind, id, place, ms(after)))
	}
	for n, c := range []struct {
		kind, place string
		after       time.Duration
		want        string
	}{
		{"save", "null", 0, ""},
		{"place", "[3,0.5]", 2 * time.Minute, "[3,0.5]"},
		{"place", "[1,0]", time.Minute, "[3,0.5]"}, // from a device that was offline
		{"place", "[2,4,0.25]", 3 * time.Minute, "[2,4,0.25]"},
		{"unsave", "null", time.Hour, ""},
		{"save", "null", time.Hour + time.Second, "[2,4,0.25]"}, // Undo
		{"unsave", "null", 2 * time.Hour, ""},
		{"save", "null", 3 * time.Hour, "[]"}, // a new decision
	} {
		do(n, c.kind, c.place, c.after)
		if got := string(syncAll(t, s, 0).Saved[0].Place); got != c.want {
			t.Errorf("%d, %s: %s, not %s", n, c.kind, got, c.want)
		}
	}
}

func TestUndoingARemovalKeepsItsPlace(t *testing.T) {
	s := open(t)
	f := addFeed(t, s, 1)
	ingest(t, s, f, batch(1, 5))
	id := feedRow(t, s, f).LatestID
	s.Now = func() time.Time { return t0.Add(24 * time.Hour) }
	do := func(n int, kind string, after time.Duration) {
		apply(t, s, fmt.Sprintf(`{"id":"%d","type":%q,"item":%d,"at":%d}`, n, kind, id, ms(after)))
	}
	do(1, "save", 0)
	do(2, "unsave", time.Hour)
	do(3, "save", time.Hour+5*time.Second)
	if got := syncAll(t, s, 0).Saved[0]; got.SavedAt != ms(0) || got.RemovedAt != 0 {
		t.Errorf("undone: %+v", got)
	}
	do(4, "unsave", 2*time.Hour)
	do(5, "save", 3*time.Hour) // a new decision
	if got := syncAll(t, s, 0).Saved[0]; got.SavedAt != ms(3*time.Hour) {
		t.Errorf("saved again: %+v", got)
	}
}

func TestUnsubscribeUndo(t *testing.T) {
	s := open(t)
	f := addFeed(t, s, 1)
	ingest(t, s, f, batch(1, 5))
	must(0, s.Unsubscribe(f))
	if feedRow(t, s, f).DeletedAt == 0 {
		t.Fatal("not deleted")
	}
	if due := must(s.Due(DueAll, 0)); len(due) != 0 {
		t.Error("deleted source still fetched")
	}
	apply(t, s, fmt.Sprintf(`{"id":"1","type":"restore","feed":%d}`, f))
	if r := feedRow(t, s, f); r.DeletedAt != 0 || r.Unread != 3 {
		t.Errorf("%+v", r)
	}
	must(0, s.Unsubscribe(f))
	again := addFeed(t, s, 1) // subscribing to the same address brings it back
	if again != f {
		t.Errorf("%d != %d", again, f)
	}
	if _, err := s.Subscribe("https://f1.example/feed", "", "", 0); err != ErrExists {
		t.Error(err)
	}
}

func TestEventsScoreAndUndo(t *testing.T) {
	s := open(t)
	f := addFeed(t, s, 1)
	for i := range 25 {
		action := "skipped"
		if i >= 20 {
			action = "opened"
		}
		apply(t, s, fmt.Sprintf(`{"id":"e%d","type":"event","feed":%d,"action":"%s","screen":"catchup","at":%d}`, i, f, action, ms(time.Duration(i)*time.Second)))
	}
	apply(t, s, fmt.Sprintf(`{"id":"l","type":"event","feed":%d,"action":"opened","screen":"list","at":%d}`, f, ms(0)))
	if r := feedRow(t, s, f); r.CatchUp != "00000000000000011111" {
		t.Errorf("%q", r.CatchUp)
	}
	apply(t, s, `{"id":"u","type":"event_undo","event":"e24"}`)
	if r := feedRow(t, s, f); r.CatchUp != "00000000000000001111" {
		t.Errorf("after undo %q", r.CatchUp)
	}
	// An undo that overtakes its event still cancels it.
	apply(t, s, `{"id":"u2","type":"event_undo","event":"late"}`, fmt.Sprintf(`{"id":"late","type":"event","feed":%d,"action":"opened","screen":"catchup","at":%d}`, f, ms(0)))
	if r := feedRow(t, s, f); r.CatchUp != "00000000000000001111" {
		t.Errorf("undone event counted: %q", r.CatchUp)
	}
}

func TestRetention(t *testing.T) {
	s := open(t)
	f := addFeed(t, s, 1)
	for i := 0; i < 700; i += 100 {
		ingest(t, s, f, batch(i+1, i+100))
	}
	must(0, s.Retain(f))
	if n := s.count(f); n != 700 {
		t.Fatalf("within 90 days, kept %d", n)
	}
	first := syncAll(t, s, 0).Next
	s.Now = func() time.Time { return t0.Add(91 * 24 * time.Hour) }
	must(0, s.Retain(f))
	if n := s.count(f); n != 500 {
		t.Errorf("kept %d", n)
	}
	gone := 0
	for _, it := range syncAll(t, s, first).Items {
		if it.Removed {
			gone++
		}
	}
	if gone != 200 {
		t.Errorf("%d removals synced", gone)
	}
	ingest(t, s, f, batch(1, 100)) // the archive comes back
	if n := s.count(f); n != 500 {
		t.Errorf("republished archive returned: %d", n)
	}
}

func TestHardLimits(t *testing.T) {
	defer func(a, b, c int) { maxItems, maxBytes, maxTombstones = a, b, c }(maxItems, maxBytes, maxTombstones)
	maxItems, maxBytes, maxTombstones = 50, 1<<20, 30
	s := open(t)
	f := addFeed(t, s, 1)
	for i := range 20 { // new ids on every fetch
		ingest(t, s, f, batch(i*10+1, i*10+10))
		must(0, s.Retain(f))
	}
	var rows int
	s.db.QueryRow(`SELECT count(*) FROM items`).Scan(&rows)
	if n := s.count(f); n != 50 || rows != 80 {
		t.Errorf("%d items, %d rows", n, rows)
	}
	maxBytes = 1000
	big := batch(900, 909)
	for i := range big {
		big[i].HTML = strings.Repeat("x", 300)
	}
	ingest(t, s, f, big)
	must(0, s.Retain(f))
	if n := s.count(f); n < 1 || n > 3 {
		t.Errorf("%d items within the size limit", n)
	}
}

func TestSyncPagingAndText(t *testing.T) {
	defer func(a int) { pageRows = a }(pageRows)
	pageRows = 37
	s := open(t)
	f := addFeed(t, s, 1)
	ingest(t, s, f, batch(1, 400))
	apply(t, s, fmt.Sprintf(`{"id":"a","type":"marker","feed":%d,"marker":%d,"at":%d}`, f, feedRow(t, s, f).LatestID, ms(0)))
	p := syncAll(t, s, 0)
	if len(p.Items) != 50 {
		t.Errorf("read source sent %d items, want the latest 50", len(p.Items))
	}
	apply(t, s, fmt.Sprintf(`{"id":"b","type":"marker","feed":%d,"marker":1,"at":%d}`, f, ms(0)))
	p = syncAll(t, s, 0)
	if len(p.Items) != 399 {
		t.Errorf("unread source sent %d items", len(p.Items))
	}
	seen := map[int64]bool{}
	for _, it := range p.Items {
		if seen[it.ID] {
			t.Fatal("item sent twice")
		}
		seen[it.ID] = true
	}
	defer func(a int) { fullText = a }(fullText)
	fullText = 100
	full := 0
	for _, it := range syncAll(t, s, 0).Items {
		if it.HTML != nil {
			full++
		}
	}
	if full != 100 {
		t.Errorf("%d with full text", full)
	}
	old := must(s.History(f, 101, 40))
	if len(old) != 40 || old[0].ID != 61 || old[39].ID != 100 || old[0].HTML == nil {
		t.Errorf("history: %d from %d", len(old), old[0].ID)
	}
}

func TestReadsNeverChangeData(t *testing.T) {
	s := open(t)
	f := addFeed(t, s, 1)
	ingest(t, s, f, batch(1, 5))
	a := syncAll(t, s, 0)
	must(s.History(f, 100, 10))
	if b := syncAll(t, s, 0); a.Rev != b.Rev || a.Epoch != b.Epoch || a.Epoch == "" {
		t.Error("reading changed the revision")
	}
}

func TestBackupRestore(t *testing.T) {
	s := open(t)
	f := addFeed(t, s, 1)
	ingest(t, s, f, batch(1, 5))
	stop := make(chan bool)
	done := make(chan bool)
	go func() { // a fetch running at the same time
		other := must(Open(s.path))
		defer other.Close()
		defer close(done)
		for i := 10; ; i++ {
			select {
			case <-stop:
				return
			default:
				must(other.Ingest(f, &fetch.Feed{Items: batch(i, i+5)}))
			}
		}
	}()
	dir := t.TempDir()
	var last string
	for i := range 9 {
		s.Now = func() time.Time { return t0.Add(time.Duration(i) * 24 * time.Hour) }
		last = must(s.Backup(dir))
	}
	close(stop)
	<-done
	if files, _ := filepath.Glob(dir + "/*.db"); len(files) != 7 {
		t.Errorf("%d copies kept", len(files))
	}
	target := filepath.Join(t.TempDir(), "restored.db")
	must(0, Restore(last, target))
	r := must(Open(target))
	defer r.Close()
	if a, b := syncAll(t, s, 0).Epoch, syncAll(t, r, 0).Epoch; a == b {
		t.Error("restored copy kept its epoch")
	}
	if len(syncAll(t, r, 0).Items) == 0 {
		t.Error("restored copy is empty")
	}
	os.WriteFile(filepath.Join(dir, "bad.db"), []byte("not a database"), 0o600)
	if Restore(filepath.Join(dir, "bad.db"), target) == nil {
		t.Error("restored a damaged file")
	}
}

func TestLock(t *testing.T) {
	s := open(t)
	a, ok, _ := s.Lock()
	if !ok {
		t.Fatal("first lock refused")
	}
	if _, ok, _ = s.Lock(); ok {
		t.Fatal("second lock granted")
	}
	s.Now = func() time.Time { return t0.Add(5 * time.Minute) }
	must(0, s.Renew(a))
	s.Now = func() time.Time { return t0.Add(10 * time.Minute) }
	if _, ok, _ = s.Lock(); ok {
		t.Fatal("renewed lock was taken")
	}
	s.Now = func() time.Time { return t0.Add(12 * time.Minute) }
	b, ok, _ := s.Lock()
	if !ok {
		t.Fatal("crashed run still blocks")
	}
	s.Unlock(a) // the old holder can't release the new one's lock
	if _, ok, _ = s.Lock(); ok {
		t.Fatal("lock released by the wrong holder")
	}
	s.Unlock(b)
	if _, ok, _ = s.Lock(); !ok {
		t.Fatal("lock not released")
	}
}

func TestRemovals(t *testing.T) {
	s := open(t)
	f := addFeed(t, s, 1)
	it := item("1", 1)
	it.Removed = []clean.Removal{{Kind: "frame", Site: "youtube.com"}, {Kind: "script", Site: ""}}
	for range 3 {
		ingest(t, s, f, []fetch.Item{it})
	}
	got := must(s.Removals())
	if len(got) != 2 || got[0].Posts != 1 || got[1].Posts != 1 {
		t.Fatalf("%+v", got)
	}
	it.HTML = "<p>changed</p>"
	ingest(t, s, f, []fetch.Item{it})
	if got = must(s.Removals()); got[0].Posts != 2 {
		t.Errorf("changed post not counted: %+v", got)
	}
}

func TestRecleanAfterCleanerChange(t *testing.T) {
	s := open(t)
	f := addFeed(t, s, 1)
	ingest(t, s, f, batch(1, 5))
	id := feedRow(t, s, f).LatestID
	apply(t, s, fmt.Sprintf(`{"id":"1","type":"save","item":%d,"at":%d}`, id, ms(0)))
	must(0, s.SetFetched(f, FetchResult{ETag: `"x"`, BodyHash: "h", ValidatorHost: "f1.example"}))
	for _, table := range []string{"items", "saved"} {
		must(s.db.Exec(`UPDATE ` + table + ` SET cleaner = 0, html = '<p>old</p><script>alert(1)</script>'`))
	}
	must(s.db.Exec(`UPDATE feeds SET cleaner = 0`))
	unread := feedRow(t, s, f).Unread
	must(0, s.Reclean())
	p := syncAll(t, s, 0)
	for _, it := range p.Items {
		if *it.HTML != "<p>old</p>" || it.TextLen != 3 {
			t.Fatalf("item not cleaned: %s, %d", *it.HTML, it.TextLen)
		}
	}
	if *p.Saved[0].HTML != "<p>old</p>" {
		t.Error("saved copy not cleaned")
	}
	if feedRow(t, s, f).Unread != unread {
		t.Error("cleaning changed what's unread")
	}
	due := must(s.Due(DueAll, 0))
	if due[0].ETag != "" || due[0].BodyHash != "" {
		t.Error("validators kept, so posts wouldn't be cleaned from the original")
	}
}

func TestPaidPosts(t *testing.T) {
	s := open(t)
	f := addFeed(t, s, 1)
	posts := batch(1, 2)
	posts[1].Paid = true
	ingest(t, s, f, posts)
	id := feedRow(t, s, f).LatestID
	apply(t, s, fmt.Sprintf(`{"id":"1","type":"save","item":%d,"at":%d}`, id, ms(0)))
	marked := func(when string, want bool) {
		t.Helper()
		p := syncAll(t, s, 0)
		for _, it := range p.Items {
			if it.Paid != (want && it.ID == id) {
				t.Errorf("%s: post %s is %v", when, it.Title, it.Paid)
			}
		}
		if p.Saved[0].Paid != want || must(s.AllSaved())[0].Paid != want {
			t.Errorf("%s: saved copy isn't %v", when, want)
		}
	}
	marked("fetched", true)

	// Cleaning again can't tell who made the feed, so it changes nothing.
	for _, table := range []string{"items", "saved"} {
		must(s.db.Exec(`UPDATE ` + table + ` SET cleaner = 0`))
	}
	must(0, s.Reclean())
	marked("cleaned again", true)

	// A post from before this was looked for is marked when next fetched,
	// though nothing else about it has changed.
	must(s.db.Exec(`UPDATE items SET paid = 0`))
	if n := ingest(t, s, f, posts); n != 1 {
		t.Errorf("%d changes", n)
	}
	marked("fetched again", true)

	// The writer opens it to everyone.
	posts[1].Paid, posts[1].HTML = false, "<p>all of it</p>"
	ingest(t, s, f, posts)
	for _, it := range syncAll(t, s, 0).Items {
		if it.Paid {
			t.Error("still paid once open to everyone")
		}
	}
}

func TestDue(t *testing.T) {
	s := open(t)
	a, b, c := addFeed(t, s, 1), addFeed(t, s, 2), addFeed(t, s, 3)
	ingest(t, s, b, batch(1, 9))
	ids := func(m DueMode, id int64) (out []int64) {
		for _, f := range must(s.Due(m, id)) {
			out = append(out, f.ID)
		}
		return
	}
	if got := fmt.Sprint(ids(DueOpen, 0)); got != fmt.Sprint([]int64{b, a, c}) {
		t.Errorf("busiest first: %s", got)
	}
	for _, f := range []int64{a, b, c} {
		must(0, s.SetFetched(f, FetchResult{}))
	}
	at := func(d time.Duration) { s.Now = func() time.Time { return t0.Add(d) } }
	for _, x := range []struct {
		after time.Duration
		mode  DueMode
		one   int64
		want  int
	}{
		{30 * time.Second, DueOne, a, 0}, {2 * time.Minute, DueOne, a, 1}, {4 * time.Minute, DueManual, 0, 0},
		{6 * time.Minute, DueManual, 0, 3}, {6 * time.Minute, DueOpen, 0, 0}, {11 * time.Minute, DueOpen, 0, 3}, {time.Minute, DueAll, 0, 3},
	} {
		at(x.after)
		if got := len(ids(x.mode, x.one)); got != x.want {
			t.Errorf("%v mode %v: %d due, want %d", x.after, x.mode, got, x.want)
		}
	}
	at(0)
	must(0, s.SetFetched(a, FetchResult{NotBefore: t0.Add(3 * time.Hour)}))
	at(time.Hour)
	if got := len(ids(DueManual, 0)); got != 2 {
		t.Error("publisher's limit ignored")
	}
	if got := len(ids(DueOne, a)); got != 0 {
		t.Error("publisher's limit ignored for one source")
	}
}

func TestFailureBackoff(t *testing.T) {
	s := open(t)
	f := addFeed(t, s, 1)
	next := func() time.Duration {
		var n int64
		s.db.QueryRow(`SELECT next_fetch FROM feeds WHERE id = ?`, f).Scan(&n)
		return time.Unix(n, 0).Sub(s.Now()).Round(time.Second)
	}
	fail := func(code string, after time.Duration) {
		t.Helper()
		r := FetchResult{Err: code}
		if after > 0 {
			r.NotBefore = s.Now().Add(after)
		}
		must(0, s.SetFetched(f, r))
	}
	for i, want := range []time.Duration{1, 2, 4, 8} {
		fail("timeout", 0)
		if got := next(); got != want*time.Minute {
			t.Errorf("failure %d: %v", i, got)
		}
	}
	for range 20 {
		fail("http_500", 0)
	}
	if next() != 24*time.Hour {
		t.Errorf("cap: %v", next())
	}
	r := feedRow(t, s, f)
	if r.Error != "http_500" || r.ErrorSince != t0.Unix() {
		t.Errorf("%+v", r)
	}
	must(0, s.SetFetched(f, FetchResult{}))
	if r := feedRow(t, s, f); r.Error != "" || r.ErrorSince != 0 {
		t.Errorf("%+v", r)
	}
	fail("http_429", 0)
	if next() != 24*time.Hour {
		t.Errorf("429: %v", next())
	}
	fail("http_503", 10*365*24*time.Hour)
	if next() != 24*time.Hour {
		t.Errorf("ten-year retry: %v", next())
	}
	fail("http_410", 0)
	s.Now = func() time.Time { return t0.Add(1000 * time.Hour) }
	if len(must(s.Due(DueAll, 0))) != 0 {
		t.Error("ended feed still fetched")
	}
}

func TestPermanentRedirect(t *testing.T) {
	s := open(t)
	f := addFeed(t, s, 1)
	to := func(u string) { must(0, s.SetFetched(f, FetchResult{MovedTo: u})) }
	to("https://new.example/")
	to("https://new.example/")
	to("https://other.example/")
	to("https://new.example/")
	to("https://new.example/")
	if feedRow(t, s, f).URL != "https://f1.example/feed" {
		t.Fatal("moved too early")
	}
	to("https://new.example/")
	if r := feedRow(t, s, f); r.URL != "https://new.example/" || r.OldURL != "https://f1.example/feed" {
		t.Errorf("%+v", r)
	}
}

func TestPost(t *testing.T) {
	s := open(t)
	f := addFeed(t, s, 1)
	ingest(t, s, f, batch(1, 2))
	id := must(s.Sync(0)).Items[0].ID
	want := must(s.Post(id))
	if want == "" || must(s.Post(id+99)) != "" {
		t.Errorf("%q", want)
	}
	if err := s.Apply(Op{ID: "save", Type: "save", Item: id, At: t0.UnixMilli()}); err != nil {
		t.Fatal(err)
	}
	must(s.db.Exec(`DELETE FROM items WHERE id = ?`, id)) // long ago
	if got := must(s.Post(id)); got != want {
		t.Errorf("only saved: %q", got)
	}
	if err := s.Apply(Op{ID: "unsave", Type: "unsave", Item: id, At: t0.UnixMilli() + 1}); err != nil {
		t.Fatal(err)
	}
	if got := must(s.Post(id)); got != "" {
		t.Errorf("taken out: %q", got)
	}
}

func TestSavedFollowsItsSource(t *testing.T) {
	s := open(t)
	f := addFeed(t, s, 1)
	ingest(t, s, f, batch(1, 3))
	page := must(s.Sync(0))
	for i, it := range page.Items[:3] {
		check := s.Apply(Op{ID: fmt.Sprint("save", i), Type: "save", Item: it.ID, At: t0.UnixMilli()})
		if check != nil {
			t.Fatal(check)
		}
	}
	since := must(s.Sync(0)).Rev
	edited := batch(1, 3)
	edited[0].HTML, edited[0].Title = "<p>edited</p>", "Edited"
	ingest(t, s, f, edited)
	got := must(s.Sync(since)).Saved
	if len(got) != 1 || got[0].Title != "Edited" || got[0].HTML == nil || *got[0].HTML != "<p>edited</p>" || got[0].SavedAt != t0.UnixMilli() {
		t.Errorf("%+v", got)
	}

	// Those that were edited before that catch up once.
	since = must(s.Sync(0)).Rev
	must(s.db.Exec(`UPDATE saved SET html = 'was' WHERE item <> ?`, page.Items[0].ID))
	must(s.db.Exec(`ALTER TABLE saved DROP COLUMN place; ALTER TABLE saved DROP COLUMN place_at; ALTER TABLE saved DROP COLUMN via; ALTER TABLE feeds DROP COLUMN show`)) // so that it can be added again
	must(s.db.Exec(fmt.Sprintf(`PRAGMA user_version = %d`, len(migrations)-5)))
	if err := s.migrate(); err != nil {
		t.Fatal(err)
	}
	next := must(s.Sync(since))
	if len(next.Saved) != 2 || *next.Saved[0].HTML == "was" || *next.Saved[1].HTML == "was" || next.Rev <= since {
		t.Errorf("%+v", next)
	}
	revs := must(s.db.Query(`SELECT count(DISTINCT rev) FROM saved`))
	defer revs.Close()
	var n int
	if revs.Next(); revs.Scan(&n) != nil || n != 3 {
		t.Errorf("%d revisions", n)
	}
}

// The version before can't open what a newer one upgraded, so going back to it
// takes the data as it was. If nothing was upgraded, what came since stays.
func TestGoingBackAVersion(t *testing.T) {
	dir := t.TempDir()
	path, kept := filepath.Join(dir, "r.db"), filepath.Join(dir, "kept.db")
	s := must(Open(path))
	must(s.Subscribe("https://a.example/f", "A", "", 0))
	if n := must(Copy(path, kept)); n != 1 { // while it's in use
		t.Error(n)
	}
	if must(Upgraded(path, kept)) {
		t.Error("upgraded by nobody")
	}
	must(s.db.Exec(fmt.Sprintf(`PRAGMA user_version = %d`, len(migrations)+1)))
	must(0, s.Close())
	if _, err := Open(path); err == nil {
		t.Fatal("opened a newer one")
	}
	if !must(Upgraded(path, kept)) {
		t.Error("nobody noticed")
	}
	must(0, Restore(kept, path))
	s = must(Open(path))
	defer s.Close()
	if list := must(s.Export()); len(list) != 1 {
		t.Error(list)
	}
}
