package api

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"testing/fstest"
	"time"

	"github.com/domnit/yarrmatey/internal/fetch"
	"github.com/domnit/yarrmatey/internal/job"
	"github.com/domnit/yarrmatey/internal/platform"
	"github.com/domnit/yarrmatey/internal/speak"
	"github.com/domnit/yarrmatey/internal/store"
)

const origin = "https://reader.example"

type plat struct {
	private, host bool
	updates       int
	broken        bool
	backup        *platform.Backup
}

func (plat) Name() string                  { return "test" }
func (plat) Listen(int) string             { return "" }
func (p *plat) Private() bool              { return p.private }
func (p *plat) HostOK(string) bool         { return p.host }
func (plat) Origin(c string, _ int) string { return c }
func (plat) KeepAwake() func()             { return func() {} }
func (p *plat) Updating() platform.Progress {
	return platform.Progress{State: "running", Step: "building", At: 5}
}
func (p *plat) Backup() *platform.Backup { return p.backup }
func (p *plat) Update() error {
	p.updates++
	if p.broken {
		return io.EOF
	}
	return nil
}

type child struct {
	refreshes, previews atomic.Int32
	gate                chan bool
	mute                bool
	spoke               []string
	speak               func(ctx context.Context, w io.Writer) error
}

func (c *child) Speaks() bool { return !c.mute }

func (c *child) Speak(ctx context.Context, post string, from int, w io.Writer) error {
	c.spoke = append(c.spoke, fmt.Sprint(from, " ", post))
	if c.speak == nil {
		return speak.ErrVoice
	}
	return c.speak(ctx, w)
}

func (c *child) Refresh(_ context.Context, mode store.DueMode, one int64, emit func(job.Line)) error {
	c.refreshes.Add(1)
	if c.gate != nil {
		<-c.gate
	}
	emit(job.Line{Feed: max(one, 1), Changed: true})
	return nil
}

func (c *child) Preview(_ context.Context, addr string) ([]fetch.Candidate, error) {
	c.previews.Add(1)
	if strings.Contains(addr, "bad") {
		return nil, fetch.Error("not_feed")
	}
	return []fetch.Candidate{{URL: addr, Title: "<b>"}}, nil
}

func (c *child) Article(_ context.Context, addr string) (*fetch.Article, error) {
	c.previews.Add(1)
	if strings.Contains(addr, "bad") {
		return nil, fetch.Error("not_article")
	}
	return &fetch.Article{Title: addr, HTML: "<p>x</p>"}, nil
}

type env struct {
	*testing.T
	s *store.Store
	p *plat
	c *child
	h http.Handler
}

func setup(t *testing.T) *env {
	s, err := store.Open(filepath.Join(t.TempDir(), "r.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	e := &env{t, s, &plat{private: true, host: true}, &child{}, nil}
	e.h = New(Config{Store: s, Platform: e.p, Origin: origin, Child: e.c, Commit: "this", Assets: fstest.MapFS{
		"index.html": {Data: []byte("<!doctype html>app")}, "assets/a-1.js": {Data: []byte("js")}, "sw.js": {Data: []byte("sw")}, "manifest.webmanifest": {Data: []byte("{}")},
	}})
	return e
}

func (e *env) do(method, path, body string, change ...func(http.Header)) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	r.Header.Set("X-Reader", "1")
	r.Header.Set("X-App-Version", fmt.Sprint(Version))
	if method != "GET" {
		r.Header.Set("Origin", origin)
	}
	for _, f := range change {
		f(r.Header)
	}
	w := httptest.NewRecorder()
	e.h.ServeHTTP(w, r)
	return w
}

func set(k, v string) func(http.Header) {
	return func(h http.Header) {
		if v == "" {
			h.Del(k)
		} else {
			h.Set(k, v)
		}
	}
}

var routes = [][2]string{{"GET", "/"}, {"GET", "/share?url=https://x.example"}, {"GET", "/assets/a-1.js"}, {"GET", "/nope"}, {"GET", "/signin"}, {"GET", "/api/nope"},
	{"GET", "/api/sync"}, {"POST", "/api/ops"}, {"POST", "/api/refresh"}, {"POST", "/api/feeds/preview"}, {"POST", "/api/article"}, {"POST", "/api/feeds"},
	{"DELETE", "/api/feeds/1"}, {"GET", "/api/opml"}, {"POST", "/api/opml"}, {"GET", "/api/spoken/1"}, {"POST", "/api/spoken/-1"}, {"GET", "/api/update"}, {"POST", "/api/update"}, {"PUT", "/api/sync"}, {"GET", "/debug/pprof/"}, {"GET", "/../../etc/passwd"}}

func checkHeaders(t *testing.T, name string, w *httptest.ResponseRecorder) {
	t.Helper()
	for k, v := range map[string]string{
		"Content-Security-Policy":      "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' https: data:; media-src https: blob:; frame-src https://www.youtube-nocookie.com https://player.vimeo.com; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
		"X-Content-Type-Options":       "nosniff",
		"Referrer-Policy":              "no-referrer",
		"Cross-Origin-Resource-Policy": "same-origin",
	} {
		if w.Header().Get(k) != v {
			t.Errorf("%s: %s = %q", name, k, w.Header().Get(k))
		}
	}
	for k := range w.Header() {
		if strings.HasPrefix(k, "Access-Control-") {
			t.Errorf("%s: sends %s", name, k)
		}
	}
}

func TestSecurityHeadersEverywhere(t *testing.T) {
	e := setup(t)
	for _, private := range []bool{true, false} {
		e.p.private = private
		for _, r := range routes {
			w := e.do(r[0], r[1], "{}")
			checkHeaders(t, r[0]+" "+r[1], w)
			if strings.HasPrefix(r[1], "/api/") && w.Header().Get("Cache-Control") != "no-store" {
				t.Errorf("%s may be cached", r[1])
			}
		}
	}
}

func TestNothingServedUnlessPrivate(t *testing.T) {
	e := setup(t)
	e.p.private = false
	for _, r := range routes {
		if w := e.do(r[0], r[1], "{}"); w.Code != 503 || strings.Contains(w.Body.String(), "epoch") || strings.Contains(w.Body.String(), "app") && !strings.Contains(w.Body.String(), "private") {
			t.Errorf("%s: %d %s", r[1], w.Code, w.Body)
		}
	}
	e.p.private, e.p.host = true, false
	for _, r := range routes {
		if w := e.do(r[0], r[1], "{}"); w.Code != 403 {
			t.Errorf("wrong host %s: %d", r[1], w.Code)
		}
	}
}

func TestRequestsFromOtherSites(t *testing.T) {
	e := setup(t)
	for _, r := range routes {
		if !strings.HasPrefix(r[1], "/api/") {
			continue
		}
		bad := map[string]func(http.Header){"no header": set("X-Reader", ""), "wrong header": set("X-Reader", "2"), "cross-site": set("Sec-Fetch-Site", "cross-site"),
			"same-site": set("Sec-Fetch-Site", "same-site"), "none": set("Sec-Fetch-Site", "none")}
		if r[0] != "GET" {
			bad["no origin"], bad["null origin"], bad["other origin"] = set("Origin", ""), set("Origin", "null"), set("Origin", "https://evil.example")
			bad["prefix origin"] = set("Origin", origin+".evil.example")
		}
		for name, f := range bad {
			if w := e.do(r[0], r[1], "{}", f); w.Code != 403 {
				t.Errorf("%s %s with %s: %d", r[0], r[1], name, w.Code)
			}
		}
	}
	if w := e.do("GET", "/api/sync?since=0", "", set("Sec-Fetch-Site", "same-origin")); w.Code != 200 {
		t.Errorf("legitimate request: %d", w.Code)
	}
	if e.c.refreshes.Load()+e.c.previews.Load() != 0 {
		t.Error("a refused request started a fetch")
	}
}

func TestArticle(t *testing.T) {
	e := setup(t)
	w := e.do("POST", "/api/article", `{"url":"https://x.example/a"}`)
	if w.Code != 200 || strings.TrimSpace(w.Body.String()) != `{"title":"https://x.example/a","html":"\u003cp\u003ex\u003c/p\u003e"}` {
		t.Errorf("%d %s", w.Code, w.Body)
	}
	if w = e.do("POST", "/api/article", `{"url":"https://bad.example/a"}`); w.Code != 422 || !strings.Contains(w.Body.String(), "not_article") {
		t.Errorf("%d %s", w.Code, w.Body)
	}
}

func TestShareAddressDoesNothing(t *testing.T) {
	e := setup(t)
	w := e.do("GET", "/share?url=https://x.example/feed&text=y", "")
	if w.Code != 200 || !strings.Contains(w.Body.String(), "app") {
		t.Error(w.Code)
	}
	p, _ := e.s.Sync(0)
	if e.c.previews.Load() != 0 || e.c.refreshes.Load() != 0 || len(p.Feeds) != 0 {
		t.Error("opening the share address did something")
	}
}

func TestSignInReturnsToTheApp(t *testing.T) {
	if w := setup(t).do("GET", "/signin", ""); w.Code != 302 || w.Header().Get("Location") != "/" {
		t.Error(w.Code, w.Header())
	}
}

func TestAssets(t *testing.T) {
	e := setup(t)
	for path, want := range map[string]struct {
		code         int
		cache, ctype string
	}{
		"/": {200, "no-cache", "text/html; charset=utf-8"}, "/assets/a-1.js": {200, "public, max-age=31536000, immutable", "text/javascript; charset=utf-8"},
		"/sw.js": {200, "no-cache", "text/javascript; charset=utf-8"}, "/manifest.webmanifest": {200, "no-cache", "application/manifest+json"}, "/assets/": {404, "", ""}, "/nope": {404, "", ""},
	} {
		w := e.do("GET", path, "")
		if w.Code != want.code || want.cache != "" && w.Header().Get("Cache-Control") != want.cache || want.ctype != "" && w.Header().Get("Content-Type") != want.ctype {
			t.Errorf("%s: %d %v", path, w.Code, w.Header())
		}
	}
}

func TestSubscribeSyncOps(t *testing.T) {
	e := setup(t)
	w := e.do("POST", "/api/feeds", `{"url":"https://A.example/feed#x","title":"A","days":7}`)
	var res struct{ ID int64 }
	json.Unmarshal(w.Body.Bytes(), &res)
	if w.Code != 200 || res.ID == 0 {
		t.Fatalf("%d %s", w.Code, w.Body)
	}
	if w := e.do("POST", "/api/feeds", `{"url":"https://a.example/feed"}`); w.Code != 409 {
		t.Errorf("duplicate: %d", w.Code)
	}
	for _, u := range []string{"http://127.0.0.1/", "file:///x", "", "http://sprite.internal/"} {
		if w := e.do("POST", "/api/feeds", `{"url":"`+u+`"}`); w.Code != 400 {
			t.Errorf("%q: %d", u, w.Code)
		}
	}
	var p store.SyncPage
	w = e.do("GET", "/api/sync?since=0", "")
	json.Unmarshal(w.Body.Bytes(), &p)
	if len(p.Feeds) != 1 || p.Feeds[0].URL != "https://a.example/feed" || p.Feeds[0].Trial == nil || p.Feeds[0].Trial.Until-p.Feeds[0].Trial.From != 7*24*3600 {
		t.Fatalf("%s", w.Body)
	}
	w = e.do("POST", "/api/ops", fmt.Sprintf(`{"ops":[{"id":"1","type":"mute","feed":%d,"on":true},{"id":"2","type":"bogus"},{"id":"3","type":"rename","feed":%d,"name":"N"}]}`, res.ID, res.ID), set("X-Epoch", p.Epoch))
	if w.Code != 200 || !strings.Contains(w.Body.String(), `"rejected":["2"]`) {
		t.Errorf("%d %s", w.Code, w.Body)
	}
	if q, _ := e.s.Sync(p.Next); len(q.Feeds) != 1 || !q.Feeds[0].Muted || q.Feeds[0].Name != "N" {
		t.Error("ops around a bad one were lost")
	}
	if w := e.do("POST", "/api/ops", `{"ops":[{"id":"9","type":"mute","feed":1}]}`, set("X-Epoch", "old")); w.Code != 409 || !strings.Contains(w.Body.String(), p.Epoch) {
		t.Errorf("old epoch: %d %s", w.Code, w.Body)
	}
	if w := e.do("DELETE", fmt.Sprintf("/api/feeds/%d", res.ID), ""); w.Code != 200 {
		t.Error(w.Code)
	}
	if w := e.do("GET", fmt.Sprintf("/api/sync?feed=%d&before=100", res.ID), ""); w.Code != 200 || !strings.Contains(w.Body.String(), `"items":[]`) {
		t.Errorf("%s", w.Body)
	}
}

func TestVersions(t *testing.T) {
	e := setup(t)
	for v, want := range map[int]int{Version + 1: 200, Version: 200, Version - 1: 200, Version - 2: 426} {
		h := set("X-App-Version", fmt.Sprint(v))
		if w := e.do("GET", "/api/sync?since=0", "", h); w.Code != want {
			t.Errorf("sync from version %d: %d", v, w.Code)
		}
		if w := e.do("POST", "/api/ops", `{"ops":[]}`, h); w.Code != 200 {
			t.Errorf("version %d couldn't send its queue: %d", v, w.Code)
		}
	}
}

func TestPreview(t *testing.T) {
	e := setup(t)
	if w := e.do("POST", "/api/feeds/preview", `{"url":"x.example"}`); w.Code != 200 || !strings.Contains(w.Body.String(), "x.example") {
		t.Errorf("%d %s", w.Code, w.Body)
	}
	if w := e.do("POST", "/api/feeds/preview", `{"url":"bad.example"}`); w.Code != 422 || !strings.Contains(w.Body.String(), `"not_feed"`) {
		t.Errorf("%d %s", w.Code, w.Body)
	}
}

func TestRefreshStreamsAndJoins(t *testing.T) {
	e := setup(t)
	e.c.gate = make(chan bool)
	srv := httptest.NewServer(e.h)
	defer srv.Close()
	out := make(chan string, 2)
	for range 2 {
		go func() {
			r, _ := http.NewRequest("POST", srv.URL+"/api/refresh", strings.NewReader(`{"mode":"open"}`))
			r.Header.Set("X-Reader", "1")
			r.Header.Set("Origin", origin)
			res, err := http.DefaultClient.Do(r)
			if err != nil {
				out <- err.Error()
				return
			}
			b, _ := io.ReadAll(res.Body)
			out <- string(b)
		}()
	}
	time.Sleep(100 * time.Millisecond)
	close(e.c.gate)
	for range 2 {
		if got := <-out; got != "{\"feed\":1,\"changed\":true}\n{\"done\":true}\n" {
			t.Errorf("%q", got)
		}
	}
	if n := e.c.refreshes.Load(); n != 1 {
		t.Errorf("%d runs", n)
	}
	if w := e.do("POST", "/api/refresh", `{"mode":"nope"}`); w.Code != 400 {
		t.Error(w.Code)
	}
}

func TestSpoken(t *testing.T) {
	e := setup(t)
	id, err := e.s.Subscribe("https://a.example/feed", "A", "", 0)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := e.s.Ingest(id, &fetch.Feed{Items: []fetch.Item{{Key: "1", Title: "One", HTML: "<p>Hello</p>"}}}); err != nil {
		t.Fatal(err)
	}
	p, _ := e.s.Sync(0)
	path := fmt.Sprint("/api/spoken/", p.Items[0].ID)
	e.c.speak = func(_ context.Context, w io.Writer) error {
		io.WriteString(w, "one")
		io.WriteString(w, "two")
		return nil
	}
	if w := e.do("GET", path+"?from=2", ""); w.Code != 200 || w.Body.String() != "onetwo" || !w.Flushed || len(e.c.spoke) != 1 || e.c.spoke[0] != "2 <p>Hello</p>" {
		t.Error(w.Code, w.Body, e.c.spoke)
	}
	if w := e.do("GET", "/api/sync?since=0", ""); !strings.Contains(w.Body.String(), `"speaks":true`) {
		t.Error("the app isn't told")
	}
	for want, err := range map[string]error{"nothing": speak.ErrNothing, "voice": speak.ErrVoice} {
		e.c.speak = func(context.Context, io.Writer) error { return err }
		if w := e.do("GET", path, ""); w.Code < 400 || !strings.Contains(w.Body.String(), want) {
			t.Error(want, w.Code, w.Body)
		}
	}
	e.c.mute = true
	if w := e.do("GET", path, ""); w.Code != 404 {
		t.Error(w.Code)
	}
	if w := e.do("GET", "/api/sync?since=0", ""); strings.Contains(w.Body.String(), "speaks") {
		t.Error("the app is told there's a voice")
	}
}

func TestSpokenReadsWhatItIsGiven(t *testing.T) {
	e := setup(t)
	e.c.speak = func(_ context.Context, w io.Writer) error { io.WriteString(w, "x"); return nil }
	tag := speak.Tag("<p>Hi</p>")
	w := e.do("POST", "/api/spoken/-5?from=1&v="+tag, `{"html":"<p>Hi</p>"}`)
	if w.Code != 200 || w.Header().Get("X-Spoken") != tag || strings.Join(e.c.spoke, "|") != "1 <p>Hi</p>" {
		t.Error(w.Code, w.Body, e.c.spoke)
	}
	if w := e.do("POST", "/api/spoken/-5", `{`); w.Code != 400 {
		t.Error(w.Code)
	}
}

func TestSpokenIsCachedByItsText(t *testing.T) {
	e := setup(t)
	id, err := e.s.Subscribe("https://a.example/feed", "A", "", 0)
	if err != nil {
		t.Fatal(err)
	}
	post := func(html string) {
		t.Helper()
		if _, err := e.s.Ingest(id, &fetch.Feed{Items: []fetch.Item{{Key: "1", Title: "One", HTML: html}}}); err != nil {
			t.Fatal(err)
		}
	}
	post("<p>Old</p>")
	p, _ := e.s.Sync(0)
	item := p.Items[0].ID
	e.c.speak = func(_ context.Context, w io.Writer) error { io.WriteString(w, "x"); return nil }
	old, now := speak.Tag("<p>Old</p>"), speak.Tag("<p>New</p>")
	get := func(query string, code int, cached bool, says, tag string) {
		t.Helper()
		e.c.spoke = nil
		w := e.do("GET", fmt.Sprintf("/api/spoken/%d?%s", item, query), "")
		cache := map[bool]string{true: "private, max-age=31536000, immutable", false: "no-store"}[cached]
		if w.Code != code || w.Header().Get("Cache-Control") != cache || w.Header().Get("X-Spoken") != tag || strings.Join(e.c.spoke, "|") != says {
			t.Errorf("%s: %d %v %q", query, w.Code, w.Header(), e.c.spoke)
		}
	}
	get("v="+old+"&from=0", 200, true, "0 <p>Old</p>", old)
	get("v="+old+"&from=2", 200, true, "2 <p>Old</p>", old)
	get("from=2", 200, false, "2 <p>Old</p>", old) // the app before this

	// Once it was edited, the new text never goes under the old one's name, and
	// never after a part of it.
	post("<p>New</p>")
	get("v="+old+"&from=0", 200, false, "0 <p>New</p>", now)
	get("v="+old+"&from=2", 409, false, "", "")
	get("v="+now+"&from=2", 200, true, "2 <p>New</p>", now)

	// What went wrong is never kept.
	e.c.speak = func(context.Context, io.Writer) error { return speak.ErrVoice }
	get("v="+now+"&from=0", 500, false, "0 <p>New</p>", "")
}

func TestSpokenTakesItsTime(t *testing.T) {
	e := setup(t)
	srv := httptest.NewUnstartedServer(e.h)
	srv.Config.ReadTimeout = 50 * time.Millisecond
	srv.Start()
	defer srv.Close()
	get := func(ctx context.Context) (string, error) {
		r, _ := http.NewRequestWithContext(ctx, "GET", srv.URL+"/api/spoken/1", nil)
		r.Header.Set("X-Reader", "1")
		res, err := http.DefaultClient.Do(r)
		if err != nil {
			return "", err
		}
		defer res.Body.Close()
		b, err := io.ReadAll(res.Body)
		return string(b), err
	}

	e.c.speak = func(ctx context.Context, w io.Writer) error {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(300 * time.Millisecond):
		}
		_, err := io.WriteString(w, "said")
		return err
	}
	if got, err := get(context.Background()); got != "said" || err != nil {
		t.Errorf("%q %v", got, err)
	}

	// Half of it doesn't look like all of it.
	e.c.speak = func(_ context.Context, w io.Writer) error { io.WriteString(w, "sa"); return speak.ErrVoice }
	if got, err := get(context.Background()); got != "sa" || err == nil {
		t.Errorf("%q %v", got, err)
	}

	// It stops when the app has gone, and the next can start.
	stopped := make(chan bool)
	e.c.speak = func(ctx context.Context, _ io.Writer) error { <-ctx.Done(); close(stopped); return ctx.Err() }
	ctx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
	defer cancel()
	get(ctx)
	select {
	case <-stopped:
	case <-time.After(5 * time.Second):
		t.Fatal("it goes on for nobody")
	}
	e.c.speak = func(_ context.Context, w io.Writer) error { io.WriteString(w, "next"); return nil }
	if got, err := get(context.Background()); got != "next" || err != nil {
		t.Errorf("%q %v", got, err)
	}
}

func TestBodyLimits(t *testing.T) {
	e := setup(t)
	if w := e.do("POST", "/api/ops", `{"ops":[],"x":"`+strings.Repeat("a", 3<<20)+`"}`); w.Code != 200 {
		t.Errorf("3 MB of ops: %d", w.Code)
	}
	for _, path := range []string{"/api/ops", "/api/spoken/-1"} {
		if w := e.do("POST", path, `{"x":"`+strings.Repeat("a", 5<<20)+`"}`); w.Code != 413 {
			t.Errorf("%s: %d", path, w.Code)
		}
	}
	if w := e.do("POST", "/api/article", `{"x":"`+strings.Repeat("a", 1<<20)+`"}`); w.Code != 413 {
		t.Errorf("article: %d", w.Code)
	}
	if w := e.do("POST", "/api/opml", "<opml><body>"+strings.Repeat(" ", 3<<20)+"</body></opml>"); w.Code != 200 {
		t.Errorf("3 MB OPML: %d", w.Code)
	}
	if w := e.do("POST", "/api/opml", strings.Repeat(" ", 5<<20+1)); w.Code != 413 {
		t.Errorf("OPML: %d", w.Code)
	}
}

func TestOPML(t *testing.T) {
	e := setup(t)
	in := `<opml version="2.0"><body><outline text="News"><outline text="A" xmlUrl="https://a.example/f"/><outline text="B" xmlUrl="http://127.0.0.1/f"/></outline><outline text="C &amp;amp; D" xmlUrl="https://c.example/f"/></body></opml>`
	w := e.do("POST", "/api/opml", in)
	if w.Code != 200 || !strings.Contains(w.Body.String(), `"added":2`) || !strings.Contains(w.Body.String(), `"invalid":1`) {
		t.Fatalf("%d %s", w.Code, w.Body)
	}
	w = e.do("POST", "/api/opml", strings.Replace(in, "https://c.example/f", "https://d.example/f", 1))
	if !strings.Contains(w.Body.String(), `"added":1`) || !strings.Contains(w.Body.String(), `"existing":1`) {
		t.Errorf("%s", w.Body)
	}
	p, _ := e.s.Sync(0)
	if len(p.Sections) != 1 || len(p.Feeds) != 3 {
		t.Errorf("%d sections, %d feeds", len(p.Sections), len(p.Feeds))
	}
	w = e.do("GET", "/api/opml", "")
	if body := w.Body.String(); !strings.Contains(body, `text="News"`) || !strings.Contains(body, "https://a.example/f") {
		t.Errorf("%s", body)
	}
	if w := e.do("POST", "/api/opml", "hello"); w.Code != 422 {
		t.Error(w.Code)
	}
	w = e.do("GET", "/api/opml?backup=1", "")
	z, err := zip.NewReader(bytes.NewReader(w.Body.Bytes()), int64(w.Body.Len()))
	if err != nil || len(z.File) != 2 || z.File[0].Name != "subscriptions.opml" || z.File[1].Name != "read-later.json" {
		t.Errorf("%v", err)
	}
}

func TestStats(t *testing.T) {
	e := setup(t)
	r := e.do("GET", "/api/stats", "")
	if r.Code != 200 || !strings.Contains(r.Body.String(), `"feeds":[]`) || !strings.Contains(r.Body.String(), `"times":[]`) {
		t.Errorf("%d %s", r.Code, r.Body)
	}
	if r := e.do("GET", "/api/stats", "", func(h http.Header) { h.Del("X-Reader") }); r.Code != http.StatusForbidden {
		t.Errorf("without its header: %d", r.Code)
	}
}

func TestUpdate(t *testing.T) {
	e := setup(t)
	says := func(method, want string, updates int) {
		t.Helper()
		w := e.do(method, "/api/update", "")
		if w.Code != 200 || strings.TrimSpace(w.Body.String()) != want || e.p.updates != updates {
			t.Errorf("%s: %d %s, %d updates", method, w.Code, w.Body, e.p.updates)
		}
	}
	going := `{"state":"running","step":"building","at":5}`
	says("GET", going, 0) // looking starts nothing
	says("POST", going, 1)
	e.p.broken = true
	says("POST", `{"state":"failed"}`, 2)
	if w := e.do("POST", "/api/update", "", set("Origin", "https://evil.example")); w.Code != 403 || e.p.updates != 2 {
		t.Error("another site can start an update")
	}
}

func TestSyncSaysWhatIsNewer(t *testing.T) {
	e := setup(t)
	app := func(want string) {
		t.Helper()
		var p struct{ App json.RawMessage }
		json.Unmarshal(e.do("GET", "/api/sync", "").Body.Bytes(), &p)
		if string(p.App) != want {
			t.Errorf("%s, want %s", p.App, want)
		}
	}
	app(`{"commit":"this"}`)
	n := store.Newest{From: "this", Checked: 9, Passed: 8, Changes: 1, Titles: []string{"It’s new"}}
	e.s.SetNewest(n)
	app(`{"commit":"this","checked":9,"passed":8,"changes":1,"titles":["It’s new"]}`)
	n.From = "the one before"
	e.s.SetNewest(n)
	app(`{"commit":"this"}`)
}

func TestSyncSaysHowBackupsGo(t *testing.T) {
	e := setup(t)
	if s := e.do("GET", "/api/sync", "").Body.String(); strings.Contains(s, "backup") {
		t.Error("it says there are backups")
	}
	e.p.backup = &platform.Backup{At: 7, Late: true}
	if s := e.do("GET", "/api/sync", "").Body.String(); !strings.Contains(s, `"backup":{"at":7,"late":true}`) {
		t.Error(s)
	}
}

func TestLinked(t *testing.T) {
	e := setup(t)
	if r := e.do("GET", "/api/linked", ""); r.Code != 200 || strings.TrimSpace(r.Body.String()) != `[]` {
		t.Errorf("%d %s", r.Code, r.Body)
	}
}
