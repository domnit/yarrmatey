package job

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/domnit/yarrmatey/internal/fetch"
	"github.com/domnit/yarrmatey/internal/store"
)

type fake struct {
	mu    sync.Mutex
	calls map[string]int
	last  map[string]*fetch.Validators
	h     func(url string, v *fetch.Validators) (*fetch.Response, error)
}

func (f *fake) Get(_ context.Context, u string, v *fetch.Validators) (*fetch.Response, error) {
	f.mu.Lock()
	if f.calls == nil {
		f.calls, f.last = map[string]int{}, map[string]*fetch.Validators{}
	}
	f.calls[u]++
	f.last[u] = v
	f.mu.Unlock()
	res, err := f.h(u, v)
	if res != nil {
		if res.FinalURL == "" {
			res.FinalURL = u
		}
		if res.Header == nil {
			res.Header = http.Header{}
		}
		if res.Status == 0 {
			res.Status = 200
		}
	}
	return res, err
}

func rss(ids ...int) []byte {
	var b strings.Builder
	b.WriteString(`<rss version="2.0"><channel><title>T</title>`)
	for _, i := range ids {
		fmt.Fprintf(&b, `<item><guid>%d</guid><title>t%d</title></item>`, i, i)
	}
	return []byte(b.String() + `</channel></rss>`)
}

type env struct {
	*testing.T
	s     *store.Store
	f     *fake
	r     *Runner
	lines []Line
	now   time.Time
}

func setup(t *testing.T, h func(string, *fetch.Validators) (*fetch.Response, error)) *env {
	dir := t.TempDir()
	s, err := store.Open(filepath.Join(dir, "r.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	e := &env{T: t, s: s, f: &fake{h: h}, now: time.Now()}
	s.Now = func() time.Time { return e.now }
	var mu sync.Mutex
	e.r = &Runner{Store: s, Client: e.f, DataDir: dir, Emit: func(l Line) { mu.Lock(); e.lines = append(e.lines, l); mu.Unlock() }}
	return e
}

func (e *env) add(url string) int64 {
	id, err := e.s.Subscribe(url, "", "", 0)
	if err != nil {
		e.Fatal(err)
	}
	return id
}

func (e *env) run(mode store.DueMode) {
	e.Helper()
	if err := e.r.Run(context.Background(), mode, 0); err != nil {
		e.Fatal(err)
	}
}

func (e *env) feed(id int64) store.FeedRow {
	p, err := e.s.Sync(0)
	if err != nil {
		e.Fatal(err)
	}
	for _, f := range p.Feeds {
		if f.ID == id {
			return f
		}
	}
	e.Fatal("no feed")
	return store.FeedRow{}
}

func TestRunFetchesAndReports(t *testing.T) {
	e := setup(t, func(u string, _ *fetch.Validators) (*fetch.Response, error) {
		if strings.Contains(u, "bad") {
			return nil, fetch.Error("timeout")
		}
		return &fetch.Response{Body: rss(1, 2)}, nil
	})
	good, bad := e.add("https://good.example/f"), e.add("https://bad.example/f")
	e.run(store.DueAll)
	if e.feed(good).Unread != 2 || e.feed(bad).Error != "timeout" {
		t.Errorf("%+v %+v", e.feed(good), e.feed(bad))
	}
	got := map[int64]Line{}
	for _, l := range e.lines {
		got[l.Feed] = l
	}
	if !got[good].Changed || got[bad].Error != "timeout" || !got[bad].Changed {
		t.Errorf("%+v", e.lines)
	}
}

func TestValidatorsHashAndNotModified(t *testing.T) {
	mode := "etag"
	e := setup(t, func(u string, v *fetch.Validators) (*fetch.Response, error) {
		if mode == "304" {
			return &fetch.Response{Status: 304}, nil
		}
		return &fetch.Response{Body: rss(1), Header: http.Header{"Etag": {`"v1"`}, "Last-Modified": {"x"}}, FinalURL: "https://cdn.example/f"}, nil
	})
	e.add("https://a.example/f")
	e.run(store.DueAll)
	mode = "304"
	for range 2 { // validators must survive a 304
		e.lines = nil
		e.run(store.DueAll)
		v := e.f.last["https://a.example/f"]
		if v == nil || v.ETag != `"v1"` || v.LastModified != "x" || v.Host != "cdn.example" {
			t.Fatalf("%+v", v)
		}
		if e.lines[0].Changed {
			t.Error("304 reported as a change")
		}
	}
	mode = "same body"
	e.lines = nil
	e.run(store.DueAll)
	if e.lines[0].Changed {
		t.Error("same body reported as a change")
	}
}

func TestPublisherLimits(t *testing.T) {
	var h http.Header
	status := 200
	e := setup(t, func(string, *fetch.Validators) (*fetch.Response, error) {
		return &fetch.Response{Status: status, Body: rss(1), Header: h}, nil
	})
	id := e.add("https://a.example/f")
	for _, c := range []struct {
		h      http.Header
		status int
		wait   time.Duration
	}{
		{http.Header{"Cache-Control": {"public, max-age=7200"}, "Age": {"1200"}}, 200, 100 * time.Minute},
		{http.Header{"Cache-Control": {"max-age=0"}}, 200, 0},
		{http.Header{"Cache-Control": {"max-age=99999999"}}, 200, 24 * time.Hour},
		{http.Header{"Retry-After": {"315360000"}}, 503, 24 * time.Hour},
		{http.Header{"Retry-After": {"-5"}}, 503, 2 * time.Minute},
		{http.Header{"Retry-After": {"99999999999999999999999"}}, 503, 4 * time.Minute},
	} {
		h, status = c.h, c.status
		e.run(store.DueAll)
		start := e.now
		early := func(d time.Duration) int {
			e.now = start.Add(d)
			due, _ := e.s.Due(store.DueAll, id)
			return len(due)
		}
		if c.wait > 0 && early(c.wait-3*time.Second) != 0 {
			t.Errorf("%v: due early", c.h)
		}
		if early(c.wait+3*time.Second) != 1 {
			t.Errorf("%v: still not due", c.h)
		}
	}
}

func TestCrashAffectsOneSourceOnly(t *testing.T) {
	e := setup(t, func(u string, _ *fetch.Validators) (*fetch.Response, error) {
		if strings.Contains(u, "crash") {
			panic("SECRET in a panic")
		}
		return &fetch.Response{Body: rss(1)}, nil
	})
	a, b := e.add("https://crash.example/f"), e.add("https://ok.example/f")
	e.run(store.DueAll)
	if e.feed(a).Error != "internal" || e.feed(b).Unread != 1 {
		t.Errorf("%+v %+v", e.feed(a), e.feed(b))
	}
	if _, ok, _ := e.s.Lock(); !ok {
		t.Error("lock not released")
	}
}

func TestOnePerHostAndSixteenAtOnce(t *testing.T) {
	var mu sync.Mutex
	busy, most, total := map[string]bool{}, 0, 0
	e := setup(t, func(u string, _ *fetch.Validators) (*fetch.Response, error) {
		host := strings.Split(u, "/")[2]
		mu.Lock()
		if busy[host] {
			t.Error("two requests to one host")
		}
		busy[host] = true
		if !strings.HasSuffix(u, ".ico") && strings.Count(u, "/") == 3 && !strings.HasSuffix(u, "/") {
			total++
		}
		most = max(most, len(busy))
		mu.Unlock()
		time.Sleep(5 * time.Millisecond)
		mu.Lock()
		delete(busy, host)
		mu.Unlock()
		return &fetch.Response{Body: rss(1)}, nil
	})
	for i := range 60 {
		e.add(fmt.Sprintf("https://h%d.example/%d", i%30, i))
	}
	e.run(store.DueAll)
	if most != 16 || total != 60 {
		t.Errorf("at once %d, total %d", most, total)
	}
}

func TestSecondRunJoinsTheFirst(t *testing.T) {
	gate := make(chan bool)
	e := setup(t, func(string, *fetch.Validators) (*fetch.Response, error) {
		<-gate
		return &fetch.Response{Body: rss(1)}, nil
	})
	e.add("https://a.example/f")
	done := make(chan error, 2)
	go func() { done <- e.r.Run(context.Background(), store.DueOpen, 0) }()
	time.Sleep(50 * time.Millisecond)
	go func() { done <- e.r.Run(context.Background(), store.DueOpen, 0) }()
	time.Sleep(50 * time.Millisecond)
	close(gate)
	if err := errors.Join(<-done, <-done); err != nil {
		t.Fatal(err)
	}
	if n := e.f.calls["https://a.example/f"]; n != 1 {
		t.Errorf("fetched %d times", n)
	}
}

func TestLowDiskSavesNothing(t *testing.T) {
	e := setup(t, func(string, *fetch.Validators) (*fetch.Response, error) { return &fetch.Response{Body: rss(1)}, nil })
	id := e.add("https://a.example/f")
	free := int64(100 << 20)
	e.r.FreeDisk = func(string) int64 { return free }
	e.run(store.DueAll)
	if p, _ := e.s.Sync(0); !p.DiskLow || e.feed(id).Unread != 0 {
		t.Error("saved items on a full disk")
	}
	free = 1 << 40
	e.run(store.DueAll)
	if p, _ := e.s.Sync(0); p.DiskLow || e.feed(id).Unread != 1 {
		t.Error("didn't recover")
	}
}

func TestDailyRunBacksUp(t *testing.T) {
	e := setup(t, func(string, *fetch.Validators) (*fetch.Response, error) { return &fetch.Response{Body: rss(1)}, nil })
	e.add("https://a.example/f")
	e.run(store.DueOpen)
	if m, _ := filepath.Glob(e.r.DataDir + "/backups/*.db"); len(m) != 0 {
		t.Error("backup outside the daily run")
	}
	e.run(store.DueAll)
	if m, _ := filepath.Glob(e.r.DataDir + "/backups/*.db"); len(m) != 1 {
		t.Error("no backup")
	}
}

func TestErrorsAreCodesOnly(t *testing.T) {
	e := setup(t, func(u string, _ *fetch.Validators) (*fetch.Response, error) {
		switch {
		case strings.Contains(u, "raw"):
			return nil, errors.New("Get " + u + ": connection refused")
		case strings.Contains(u, "parse"):
			return &fetch.Response{Body: []byte("<rss><token>SECRET")}, nil
		}
		return &fetch.Response{Status: 500, Body: []byte("SECRET")}, nil
	})
	for _, h := range []string{"raw", "parse", "status"} {
		e.add("https://" + h + ".example/?token=SECRET")
	}
	e.run(store.DueAll)
	out, _ := json.Marshal(e.lines)
	p, _ := e.s.Sync(0)
	for _, f := range p.Feeds {
		if f.Error == "" || strings.Contains(f.Error, "SECRET") {
			t.Errorf("stored error %q", f.Error)
		}
	}
	if strings.Contains(string(out), "SECRET") {
		t.Errorf("%s", out)
	}
}

func TestIcons(t *testing.T) {
	e := setup(t, func(u string, _ *fetch.Validators) (*fetch.Response, error) {
		if strings.HasSuffix(u, "/f") {
			return &fetch.Response{Body: rss(1)}, nil
		}
		return &fetch.Response{Status: 404}, nil
	})
	e.add("https://a.example/f")
	e.run(store.DueAll)
	e.run(store.DueAll)
	if n := e.f.calls["https://a.example/favicon.ico"]; n != 1 {
		t.Errorf("looked for an icon %d times", n)
	}
}

func TestMaximumSizeFeedsDontBlockReads(t *testing.T) {
	var b strings.Builder
	b.WriteString(`<rss version="2.0"><channel><title>T</title>`)
	for i := 0; b.Len() < 9<<20; i++ {
		fmt.Fprintf(&b, `<item><guid>%d</guid><title>t</title><description>%s</description></item>`, i, strings.Repeat("word ", 200))
	}
	body := []byte(b.String() + `</channel></rss>`)
	e := setup(t, func(string, *fetch.Validators) (*fetch.Response, error) { return &fetch.Response{Body: body}, nil })
	for i := range 16 {
		e.add(fmt.Sprintf("https://h%d.example/f", i))
	}
	done := make(chan bool)
	go func() { e.run(store.DueAll); close(done) }()
	var worst time.Duration
	for {
		select {
		case <-done:
			if worst > 3*time.Second {
				t.Errorf("a read took %v", worst)
			}
			return
		case <-time.After(20 * time.Millisecond):
			start := time.Now()
			if _, err := e.s.Epoch(); err != nil {
				t.Fatal(err)
			}
			worst = max(worst, time.Since(start))
		}
	}
}
