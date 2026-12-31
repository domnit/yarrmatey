// Command e2e serves the real app with made-up sources, for the browser
// tests. Its fetches read from memory; it never makes an outside request and
// is never part of the reader binary.
package main

import (
	"context"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"log"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing/fstest"
	"time"

	"github.com/domnit/yarrmatey/internal/api"
	"github.com/domnit/yarrmatey/internal/clean"
	"github.com/domnit/yarrmatey/internal/fetch"
	"github.com/domnit/yarrmatey/internal/job"
	"github.com/domnit/yarrmatey/internal/platform"
	"github.com/domnit/yarrmatey/internal/speak"
	"github.com/domnit/yarrmatey/internal/store"
	"github.com/domnit/yarrmatey/internal/webapp"
)

// machine is this computer, but updates can be made to go some way.
type machine struct {
	platform.Platform
	mu    sync.Mutex
	state platform.Progress
	next  func() string // what an update does; nil when there's nothing new
}

func (m *machine) set(state string, next func() string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.next = next
	m.state = platform.Progress{State: state}
	if state != platform.UpdateNone {
		m.state.At = time.Now().Unix()
	}
}

func (m *machine) at(step string, ago time.Duration) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.state = platform.Progress{State: platform.UpdateRunning, Step: step, At: time.Now().Add(-ago).Unix()}
}

func (m *machine) Update() error {
	m.mu.Lock()
	next := m.next
	m.mu.Unlock()
	if next == nil {
		return nil
	}
	m.set(platform.UpdateRunning, nil)
	go func() {
		time.Sleep(time.Second)
		m.set(next(), nil)
	}()
	return nil
}

func (m *machine) Updating() platform.Progress {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.state
}

type world struct {
	store   *store.Store
	mu      sync.Mutex
	waiting map[int64][]fetch.Item // found by the next refresh
	previews,
	posts,
	spoken int
	speaks, cut, slow bool
}

func item(feed string, n int, title, html string) fetch.Item {
	src := html
	if src == "" {
		src = fmt.Sprintf("<p>This is the text of post %d in %s. %s</p><p>A second paragraph.</p>", n, feed, strings.Repeat("It goes on for a while so that it wraps. ", 1+n%4))
	}
	return linked(feed, n, title, src, fmt.Sprintf("https://example.com/%d", n))
}

func linked(feed string, n int, title, src, link string) fetch.Item {
	r := clean.HTML(src, link)
	return fetch.Item{
		Key: fmt.Sprintf("%s-%d", feed, n), Title: title, Link: link,
		Published: time.Now().Add(time.Duration(n-1000) * time.Hour),
		Author:    map[string]string{"Notes": "Someone With Quite a Long Name, and Someone Else"}[feed],
		HTML:      r.HTML, Excerpt: r.Excerpt, TextLen: r.TextLen, Paid: r.CutOff, Removed: r.Removed,
	}
}

func (w *world) add(name, section string, posts, read int, html func(int) string) int64 {
	id := must(w.store.Subscribe("https://"+strings.ReplaceAll(strings.ToLower(name), " ", "-")+".example/feed", name, section, 0))
	f := &fetch.Feed{Title: name, Site: "https://example.com/"}
	for n := 1; n <= posts; n++ {
		body := ""
		if html != nil {
			body = html(n)
		}
		f.Items = append(f.Items, item(name, n, fmt.Sprintf("%s post %d", name, n), body))
	}
	must(w.store.Ingest(id, f))
	page := must(w.store.Sync(0))
	for _, row := range page.Feeds {
		if row.ID == id {
			m := row.LatestID - int64(posts-read)
			check(w.store.Apply(store.Op{ID: "seed-" + name, Type: "marker", Feed: id, Marker: m, Prev: &m, At: 1}))
		}
	}
	return id
}

const hostile = `<p>Before</p><script>window.pwned=1</script><img src="x" onerror="window.pwned=2"><svg onload="window.pwned=3"></svg><a href="javascript:window.pwned=4">bad link</a><style>body{display:none}</style><p onclick="window.pwned=5">After</p>`

func wide(int) string {
	return "<p>" + strings.Repeat("Some words to read first. ", 40) + "</p><table><tr>" + strings.Repeat("<td>a wide table cell</td>", 14) + "</tr></table><p>" + strings.Repeat("More words. ", 80) + "</p>"
}

func long(n int) string {
	return fmt.Sprintf("<h2>Part %d</h2><p>%s</p><blockquote>%s</blockquote><p>%s</p>", n, strings.Repeat("Some words to read. ", 30), strings.Repeat("Quoted words. ", 10), strings.Repeat("More words. ", 30))
}

func pictures(n int) string {
	more := ""
	if n == 1 {
		more = ` <a href="https://example.com/nothing">without text</a>, <a href="https://www.youtube.com/watch?v=aaaaaaaaaa1">a video</a>`
	}
	return `<p>Look at <a href="https://example.com/cats">this</a>.` + more + `</p><img src="https://example.com/cat.png" alt="A cat asleep on a keyboard" width="300" height="2000">`
}

// Many screens long, with a picture near its start that says nothing of its size.
func essay(int) string {
	out := `<p>It begins.</p><img src="https://example.com/late.png" alt="A map">`
	for n := range 60 {
		out += fmt.Sprintf("<p>Paragraph %d. %s</p>", n+1, strings.Repeat("Some words to read. ", 20))
	}
	return out
}

// Footnotes as Substack sends them. The third post is short.
func notes(n int) string {
	more, end := strings.Repeat("Some words to read. ", 40), "<p>The end.</p>"
	if n == 3 {
		more, end = "", ""
	}
	mark := func(n int) string {
		return fmt.Sprintf(`<a class="footnote-anchor" id="footnote-anchor-%d" href="#footnote-%d" target="_self">%d</a>`, n, n, n)
	}
	note := func(n int, body string) string {
		return fmt.Sprintf(`<div class="footnote"><a id="footnote-%d" href="#footnote-anchor-%d" class="footnote-number">%d</a><div class="footnote-content">%s</div></div>`, n, n, n, body)
	}
	return `<p>The first line says something` + mark(1) + ` and then goes on for long enough that it wraps onto another line or two of the display.</p><p>` + more + `Another` + mark(2) + ` and one that is paid for` + mark(3) + `.</p>` + end +
		`<p><a href="https://both.example/">One</a> and <a href="https://blog.example/p/a">two</a>.</p>` +
		note(1, `<p>A note with <a href="https://example.com/note">a link</a>.</p><p>And a second part.</p>`) + note(2, `<p>The other note.</p>`)
}

// As Substack sends them.
func embeds(n int) string {
	if n == 1 { // taller than what a closed post shows
		return `<p>Watch.</p><img src="https://example.com/cat.png" width="300" height="200"><iframe src="https://www.youtube.com/embed/aaaaaaaaaa1?start=90"></iframe><p>` + strings.Repeat("More words. ", 30) + `</p>`
	}
	more := ""
	if n == 3 { // long enough to fold
		more = "<p>" + strings.Repeat("More words. ", 60) + "</p>"
	}
	return `<p>Watch this.</p><div class="youtube-wrap"><iframe src="https://www.youtube-nocookie.com/embed/aaaaaaaaaa2?rel=0" title="A talk"></iframe></div>` +
		`<div class="twitter-embed" data-attrs="{&quot;url&quot;:&quot;https://x.com/ann/status/1&quot;,&quot;full_text&quot;:&quot;First line.\n\nSecond line &lt;img src=x onerror=window.pwned=6&gt;.&quot;,&quot;username&quot;:&quot;ann&quot;,&quot;name&quot;:&quot;Ann&quot;,&quot;date&quot;:&quot;2026-12-19T20:10:32.000Z&quot;,&quot;photos&quot;:[],&quot;quoted_tweet&quot;:{&quot;full_text&quot;:&quot;What Bob said.&quot;,&quot;username&quot;:&quot;bob&quot;,&quot;name&quot;:&quot;Bob&quot;}}"></div>` + more
}

func seed(dir, profile string) *world {
	w := &world{store: must(store.Open(filepath.Join(dir, "reader.db"))), waiting: map[int64][]fetch.Item{}}
	for i, n := range []string{"News", "People"} {
		check(w.store.Apply(store.Op{ID: "section-" + n, Type: "section", Section: section(i + 1), Name: &n, Position: ptr(float64(i + 1))}))
	}
	switch profile {
	case "embeds":
		id := w.add("Embeds", "", 3, 0, embeds)
		for _, n := range []int{4, 6} {
			it := item("Embeds", n, fmt.Sprintf("Embeds post %d", n), "<p>Listen.</p>")
			it.AttachURL, it.AttachType = fmt.Sprintf("https://example.com/%d.wav", n), "audio/wav"
			must(w.store.Ingest(id, &fetch.Feed{Items: []fetch.Item{it}}))
		}
		must(w.store.Ingest(id, &fetch.Feed{Items: []fetch.Item{item("Embeds", 5, "Embeds post 5", `<p>Watch.</p><p><iframe src="https://player.vimeo.com/video/123456789?h=0a1b2c3d4e" title="A film"></iframe></p><p>The end.</p>`)}}))
	case "talks":
		id := w.add("Talks", "", 1, 1, nil)
		for n := 2; n <= 3; n++ {
			it := item("Talks", n, fmt.Sprintf("Talks post %d", n), "<p>Notes.</p>")
			it.AttachURL, it.AttachType = fmt.Sprintf("https://example.com/%d.wav", n), "audio/wav"
			must(w.store.Ingest(id, &fetch.Feed{Items: []fetch.Item{it}}))
		}
		w.add("Essays", "", 2, 1, essay)
		w.add("Lists", "", 1, 1, func(int) string {
			out := "<p>It begins.</p><ol>"
			for n := range 60 {
				out += fmt.Sprintf("<li>Item %d. %s</li>", n+1, strings.Repeat("Some words to read. ", 5+n%20)) // of all lengths, so it's not in proportion
			}
			return out + "</ol><p>The end.</p>"
		})
	case "notes":
		w.add("Notes", "", 3, 1, notes)
		w.add("Others", "", 1, 1, func(int) string { return `<p><a href="https://both.example/">x</a></p>` })
	case "trials":
		w.add("Friend", "", 6, 3, nil)
		w.add("Quiet", "", 2, 2, nil)
		w.add("Quieter", "", 2, 2, nil)
		for i, name := range []string{"Some Blog", "Another Site", "Third One", "Just Begun"} {
			id := w.add(name, "", 5, 5-i%2*2, nil)
			now := time.Now().Unix()
			t := store.Trial{From: now - 60*86400, Until: now - 86400}
			if name == "Just Begun" {
				t.Until = now + 9*86400
			}
			check(w.store.Apply(store.Op{ID: "trial-" + name, Type: "trial", Feed: id, Trial: &t}))
			for n := range i {
				check(w.store.Apply(store.Op{ID: fmt.Sprint("opened-", name, n), Type: "event", Feed: id, Action: "opened", Screen: "list"}))
			}
		}
	case "spoken":
		w.speaks = true
		w.add("Essays", "", 3, 0, essay)
		w.add("Shorts", "", 2, 0, nil)
	case "empty":
	case "large":
		for i := range 300 {
			posts := 33
			if i == 0 {
				posts = 200
			}
			w.add(fmt.Sprintf("Source %03d", i), section(i%3), posts, posts-i%7, long)
		}
	default:
		w.add("Daily", section(1), 80, 20, nil)
		w.add("Weekly", section(1), 5, 5, nil)
		w.add("Friend", section(2), 6, 3, nil)
		w.add("Tables", "", 3, 1, wide)
		w.add("Hostile", "", 3, 1, func(int) string { return hostile })
		w.add("Pictures", "", 2, 2, pictures)
	}
	return w
}

func (w *world) Refresh(_ context.Context, _ store.DueMode, one int64, emit func(job.Line)) error {
	w.mu.Lock()
	defer w.mu.Unlock()
	for id, items := range w.waiting {
		if one != 0 && one != id {
			continue
		}
		n, err := w.store.Ingest(id, &fetch.Feed{Items: items})
		check(err)
		check(w.store.SetFetched(id, store.FetchResult{}))
		emit(job.Line{Feed: id, Changed: n > 0})
		delete(w.waiting, id)
	}
	return nil
}

func (w *world) Preview(_ context.Context, addr string) ([]fetch.Candidate, error) {
	w.mu.Lock()
	w.previews++
	w.mu.Unlock()
	if strings.Contains(addr, "nothing") {
		return nil, fetch.Error("not_feed")
	}
	return []fetch.Candidate{{URL: "https://new.example/feed", Title: "New Source",
		Items: []fetch.PreviewItem{{Title: "A first post", Published: time.Now().Unix()}}}}, nil
}

// Article reads any page but those with "nothing" in their address, and those
// with "photo", which are pictures.
func (w *world) Article(_ context.Context, addr string) (*fetch.Article, error) {
	if strings.Contains(addr, "nothing") {
		return nil, fetch.Error("not_article")
	}
	if strings.Contains(addr, "photo") {
		return nil, fetch.Error("picture")
	}
	r := clean.HTML(essay(0)+`<p><a href="/more">More</a></p>`+hostile, addr)
	return &fetch.Article{Title: "The article at " + addr, Author: "Ann", Published: time.Now().Add(-3 * time.Hour).Unix(), Excerpt: r.Excerpt, HTML: r.HTML}, nil
}

// says is the sentences of a piece of an essay: two seconds each. The first
// piece has only what's before its picture and the start of what's after.
func says(n int) []speak.Start {
	return [][]speak.Start{
		{{At: 0, Text: "It begins."}, {At: 2000, Text: "Paragraph 1."}},
		{{At: 0, Text: "Some words to read."}, {At: 2000, Text: "Some words to  read."}},
		{{At: 0, Text: "Not in it."}, {At: 2000, Text: "Paragraph 2."}},
	}[n]
}

// Speak hums for four seconds in each of three pieces, a while apart. It breaks
// off after one if /test/cut said so. After /test/slow it's six of a second, each
// a little later than it's needed.
func (w *world) Speaks() bool { return w.speaks }

func (w *world) Speak(ctx context.Context, post string, from int, out io.Writer) error {
	w.mu.Lock()
	w.spoken++
	cut, slow := w.cut, w.slow
	w.cut = false
	w.mu.Unlock()
	const rate = 24000
	long, count, pause := 4, 3, 700*time.Millisecond
	if slow {
		long, count, pause = 1, 6, 1050*time.Millisecond
	}
	for n := from; n < count; n++ {
		hum := make([]int16, long*rate)
		for i := range hum {
			hum[i] = int16(3000 * math.Sin(float64(i)*float64(n+2)/40))
		}
		if err := speak.Send(out, hum, rate, (count-1-n)*long*1100, says(n%3)); err != nil {
			return err
		}
		select {
		case <-time.After(pause):
		case <-ctx.Done():
			return ctx.Err()
		}
		if cut { // not at once, or the browser drops what it just got
			return speak.ErrVoice
		}
	}
	return nil
}

func main() {
	port := flag.Int("port", 8099, "")
	flag.Parse()
	p := &machine{Platform: must(platform.New("local"))}
	var mu sync.RWMutex
	var now *world
	var app http.Handler
	var dir string
	serve := func(assets fs.FS, commit string) {
		app = api.New(api.Config{Store: now.store, Platform: p, Origin: p.Origin("", *port), Assets: assets, Child: now, Commit: commit})
	}
	reset := func(profile string) {
		mu.Lock()
		defer mu.Unlock()
		if now != nil {
			now.store.Close()
			os.RemoveAll(dir)
		}
		dir = must(os.MkdirTemp("", "yarrmatey-e2e-"))
		now = seed(dir, profile)
		p.set(platform.UpdateNone, nil)
		serve(webapp.Files(), "first")
	}
	reset("small")
	http.HandleFunc("/test/reset", func(_ http.ResponseWriter, r *http.Request) { reset(r.FormValue("profile")) })
	http.HandleFunc("/test/post", func(_ http.ResponseWriter, r *http.Request) { // the next refresh finds a post
		now.mu.Lock()
		defer now.mu.Unlock()
		id := must(strconv.ParseInt(r.FormValue("feed"), 10, 64))
		now.posts++
		it := item("late", 1000+now.posts, r.FormValue("title"), "")
		if r.FormValue("paid") != "" { // cut off the way Substack does it
			link := fmt.Sprintf("https://example.com/p/%d", 1000+now.posts)
			it = linked("late", 1000+now.posts, r.FormValue("title"), long(1)+`<p><a href="`+link+`">Read more</a></p>`, link)
		}
		now.waiting[id] = append(now.waiting[id], it)
	})
	http.HandleFunc("/test/ship", func(_ http.ResponseWriter, r *http.Request) { // a new version of the app
		mu.Lock()
		defer mu.Unlock()
		serve(ship(r.FormValue("name"), r.FormValue("broken") != ""), r.FormValue("name"))
	})
	http.HandleFunc("/test/merge", func(_ http.ResponseWriter, r *http.Request) { // a new version that isn't here yet
		name, state := r.FormValue("name"), r.FormValue("state")
		p.set(platform.UpdateNone, func() string {
			mu.Lock()
			defer mu.Unlock()
			if name != "" {
				app = http.HandlerFunc(func(http.ResponseWriter, *http.Request) { panic(http.ErrAbortHandler) }) // it restarts
				time.AfterFunc(3*time.Second, func() {
					mu.Lock()
					defer mu.Unlock()
					serve(ship(name, false), name)
				})
			}
			return state
		})
	})
	http.HandleFunc("/test/newest", func(_ http.ResponseWriter, r *http.Request) { // what the fetcher found out
		r.ParseForm()
		t := time.Now()
		check(now.store.SetNewest(store.Newest{From: "first", Checked: t.Add(-5 * time.Minute).Unix(), Passed: t.Add(-2 * time.Hour).Unix(), Changes: len(r.Form["title"]), Titles: r.Form["title"]}))
	})
	http.HandleFunc("/test/step", func(_ http.ResponseWriter, r *http.Request) { // an update is at a step; without one, it ended
		if r.FormValue("name") == "" {
			p.set(r.FormValue("state"), nil)
			return
		}
		p.at(r.FormValue("name"), 3*time.Minute)
	})
	http.HandleFunc("/test/down", func(http.ResponseWriter, *http.Request) { // until the next reset
		mu.Lock()
		defer mu.Unlock()
		app = http.HandlerFunc(func(http.ResponseWriter, *http.Request) { panic(http.ErrAbortHandler) })
	})
	http.HandleFunc("/test/cut", func(http.ResponseWriter, *http.Request) { // the next speech, once
		now.mu.Lock()
		defer now.mu.Unlock()
		now.cut = true
	})
	http.HandleFunc("/test/edit", func(_ http.ResponseWriter, r *http.Request) { // a post of Essays, on the server alone
		n := must(strconv.Atoi(r.FormValue("n")))
		page := must(now.store.Sync(0))
		for _, f := range page.Feeds {
			if f.Title == "Essays" {
				must(now.store.Ingest(f.ID, &fetch.Feed{Title: f.Title, Site: f.Site, Items: []fetch.Item{item(f.Title, n, fmt.Sprintf("Essays post %d", n), "<p>"+strings.Repeat("Something new. ", 60)+"</p>"+essay(n))}}))
			}
		}
	})
	http.HandleFunc("/test/slow", func(http.ResponseWriter, *http.Request) { // all speech, until the next reset
		now.mu.Lock()
		defer now.mu.Unlock()
		now.slow = true
	})
	http.HandleFunc("/test/spoken", func(w http.ResponseWriter, _ *http.Request) { // how often it was asked to
		now.mu.Lock()
		defer now.mu.Unlock()
		fmt.Fprint(w, now.spoken)
	})
	http.HandleFunc("/test/previews", func(w http.ResponseWriter, _ *http.Request) { fmt.Fprint(w, now.previews) })
	http.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		mu.RLock()
		defer mu.RUnlock()
		app.ServeHTTP(w, r)
	})
	log.Fatal(http.ListenAndServe(p.Listen(*port), nil))
}

// ship is the app under another version, named on its page. A broken one lists
// a file that isn't there.
func ship(name string, broken bool) fs.FS {
	app := fstest.MapFS{}
	check(fs.WalkDir(webapp.Files(), ".", func(f string, d fs.DirEntry, err error) error {
		if err == nil && !d.IsDir() {
			app[f] = &fstest.MapFile{Data: must(fs.ReadFile(webapp.Files(), f))}
		}
		return err
	}))
	change := func(f, old, new string) {
		was := string(app[f].Data)
		if !strings.Contains(was, old) {
			log.Fatalf("%s has no %s", f, old)
		}
		app[f].Data = []byte(strings.Replace(was, old, new, 1))
	}
	change("index.html", "<html", `<html data-version="`+name+`"`)
	change("sw.js", `version:"`, `version:"`+name)
	if broken {
		change("sw.js", `files:[`, `files:["/gone.js",`)
	}
	return app
}

func section(n int) string {
	if n == 0 {
		return ""
	}
	return fmt.Sprintf("00000000-0000-4000-8000-%012d", n)
}

func ptr[T any](v T) *T { return &v }

func must[T any](v T, err error) T {
	check(err)
	return v
}

func check(err error) {
	if err != nil {
		log.Panic(err)
	}
}
