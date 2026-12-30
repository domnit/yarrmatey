// Package api is the web server: the app's files, and the endpoints it
// syncs through. It never makes an outside request; that is the fetch
// command's job, started through Child.
package api

import (
	"archive/zip"
	"compress/gzip"
	"context"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"log"
	"net/http"
	"path"
	"strconv"
	"strings"
	"time"

	"github.com/domnit/yarrmatey/internal/fetch"
	"github.com/domnit/yarrmatey/internal/job"
	"github.com/domnit/yarrmatey/internal/opml"
	"github.com/domnit/yarrmatey/internal/platform"
	"github.com/domnit/yarrmatey/internal/store"
)

// Version is the sync format. The server accepts the previous one too, so a
// deploy can't lose queued changes. Keep it equal to web/src/core/version.ts.
const Version = 1

const csp = "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' https: data:; media-src https: blob:; frame-src https://www.youtube-nocookie.com https://player.vimeo.com; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

// Child starts the commands that do what the server may not.
type Child interface {
	Refresh(ctx context.Context, mode store.DueMode, one int64, emit func(job.Line)) error
	Preview(ctx context.Context, addr string) ([]fetch.Candidate, error)
	Article(ctx context.Context, addr string) (*fetch.Article, error)
	// Speaks reports whether there's a voice here. Speak has it read a cleaned
	// post aloud, from its nth piece on.
	Speaks() bool
	Speak(ctx context.Context, post string, from int, w io.Writer) error
}

type Config struct {
	Store    *store.Store
	Platform platform.Platform
	Origin   string // the app's own address, from configuration only
	Child    Child
	Assets   fs.FS
	Commit   string // what this was built from
}

type server struct {
	Config
	refresher
	voice chan struct{} // held by the one post being read aloud
}

// New returns the complete handler, access checks included.
func New(c Config) http.Handler {
	s := &server{Config: c, voice: make(chan struct{}, 1)}
	s.refresher.config = &s.Config
	api := http.NewServeMux()
	api.HandleFunc("GET /api/sync", s.sync)
	api.HandleFunc("GET /api/stats", s.stats)
	api.HandleFunc("GET /api/linked", s.linked)
	api.HandleFunc("POST /api/ops", s.ops)
	api.HandleFunc("POST /api/refresh", s.refresh)
	api.HandleFunc("POST /api/feeds/preview", s.preview)
	api.HandleFunc("POST /api/article", s.article)
	api.HandleFunc("POST /api/feeds", s.subscribe)
	api.HandleFunc("DELETE /api/feeds/{id}", s.unsubscribe)
	api.HandleFunc("GET /api/opml", s.export)
	api.HandleFunc("POST /api/opml", s.importOPML)
	api.HandleFunc("GET /api/spoken/{item}", s.spoken)
	api.HandleFunc("POST /api/spoken/{item}", s.spoken)
	api.HandleFunc("POST /api/update", s.update)
	api.HandleFunc("GET /api/update", s.updating)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Content-Security-Policy", csp)
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("Cross-Origin-Resource-Policy", "same-origin")
		isAPI := strings.HasPrefix(r.URL.Path, "/api/")
		if isAPI {
			h.Set("Cache-Control", "no-store")
		}
		if !c.Platform.Private() {
			h.Set("Cache-Control", "no-store")
			h.Set("Content-Type", "text/plain; charset=utf-8")
			w.WriteHeader(http.StatusServiceUnavailable)
			io.WriteString(w, "YarrMatey has stopped serving because it can't confirm that this address is private.\n\nSet the Sprite's URL back to private, then reload.\n")
			return
		}
		if !c.Platform.HostOK(r.Host) {
			fail(w, http.StatusForbidden, "host")
			return
		}
		if r.URL.Path == "/signin" { // reaches here only once Fly has signed you in
			h.Set("Cache-Control", "no-store")
			http.Redirect(w, r, "/", http.StatusFound)
			return
		}
		if !isAPI {
			s.asset(w, r)
			return
		}
		site := r.Header.Get("Sec-Fetch-Site")
		if r.Header.Get("X-Reader") != "1" || site != "" && site != "same-origin" ||
			r.Method != "GET" && r.Method != "HEAD" && r.Header.Get("Origin") != c.Origin {
			fail(w, http.StatusForbidden, "forbidden")
			return
		}
		limit := int64(1 << 20)
		if r.URL.Path == "/api/opml" || r.URL.Path == "/api/ops" || strings.HasPrefix(r.URL.Path, "/api/spoken/") { // these have whole texts
			limit = 5 << 20
		}
		r.Body = http.MaxBytesReader(w, r.Body, limit)
		api.ServeHTTP(w, r)
	})
}

func reply(w http.ResponseWriter, r *http.Request, status int, v any) {
	h := w.Header()
	h.Set("Content-Type", "application/json")
	var out io.Writer = w
	if r != nil && strings.Contains(r.Header.Get("Accept-Encoding"), "gzip") {
		h.Set("Content-Encoding", "gzip")
		zw, _ := gzip.NewWriterLevel(w, gzip.BestSpeed)
		defer zw.Close()
		out = zw
	}
	w.WriteHeader(status)
	json.NewEncoder(out).Encode(v)
}

func fail(w http.ResponseWriter, status int, code string) {
	reply(w, nil, status, map[string]string{"error": code})
}

// broken reports a storage failure. The log gets the operation, not the error
// text, which could quote an address.
func broken(w http.ResponseWriter, op string) {
	log.Printf("storage error during %s", op)
	fail(w, http.StatusInternalServerError, "storage")
}

func read(w http.ResponseWriter, r *http.Request, v any) bool {
	b, ok := readAll(w, r)
	if !ok {
		return false
	}
	if json.Unmarshal(b, v) != nil {
		fail(w, http.StatusBadRequest, "invalid")
		return false
	}
	return true
}

func readAll(w http.ResponseWriter, r *http.Request) ([]byte, bool) {
	b, err := io.ReadAll(r.Body)
	var big *http.MaxBytesError
	if errors.As(err, &big) {
		fail(w, http.StatusRequestEntityTooLarge, "too_large")
		return nil, false
	}
	if err != nil {
		fail(w, http.StatusBadRequest, "invalid")
		return nil, false
	}
	return b, true
}

func number(r *http.Request, key string) int64 {
	n, _ := strconv.ParseInt(r.FormValue(key), 10, 64)
	return n
}

func (s *server) sync(w http.ResponseWriter, r *http.Request) {
	if v, err := strconv.Atoi(r.Header.Get("X-App-Version")); err != nil || v < Version-1 {
		fail(w, http.StatusUpgradeRequired, "reload")
		return
	}
	if feed := number(r, "feed"); feed > 0 {
		items, err := s.Store.History(feed, number(r, "before"), 50)
		if err != nil {
			broken(w, "history")
			return
		}
		reply(w, r, 200, map[string]any{"items": items})
		return
	}
	p, err := s.Store.Sync(number(r, "since"))
	if err != nil {
		broken(w, "sync")
		return
	}
	n, err := s.Store.Newest()
	if err != nil {
		broken(w, "sync")
		return
	}
	p.Speaks = s.Child.Speaks()
	if b := s.Platform.Backup(); b != nil {
		p.Backup = &store.BackupRow{At: b.At, Late: b.Late}
	}
	p.App = &store.AppRow{Commit: s.Commit}
	if n.From == s.Commit { // what another version found out says nothing about this one
		p.App.Checked, p.App.Passed, p.App.Changes, p.App.Titles = n.Checked, n.Passed, n.Changes, n.Titles
	}
	reply(w, r, 200, p)
}

func (s *server) stats(w http.ResponseWriter, r *http.Request) {
	v, err := s.Store.Stats()
	if err != nil {
		broken(w, "stats")
		return
	}
	reply(w, r, 200, v)
}

func (s *server) linked(w http.ResponseWriter, r *http.Request) {
	v, err := s.Store.Linked()
	if err != nil {
		broken(w, "linked")
		return
	}
	reply(w, r, 200, v)
}

func (s *server) ops(w http.ResponseWriter, r *http.Request) {
	var in struct{ Ops []store.Op }
	if !read(w, r, &in) {
		return
	}
	epoch, err := s.Store.Epoch()
	if err != nil {
		broken(w, "ops")
		return
	}
	if e := r.Header.Get("X-Epoch"); e != "" && e != epoch {
		reply(w, r, http.StatusConflict, map[string]string{"error": "epoch", "epoch": epoch})
		return
	}
	rejected := []string{}
	for _, op := range in.Ops {
		if err := s.Store.Apply(op); errors.Is(err, store.ErrInvalid) {
			rejected = append(rejected, op.ID)
		} else if err != nil {
			broken(w, "ops")
			return
		}
	}
	reply(w, r, 200, map[string]any{"epoch": epoch, "rejected": rejected})
}

// update has the machine fetch and start the newest version. The request says
// nothing about which.
func (s *server) update(w http.ResponseWriter, r *http.Request) {
	if err := s.Platform.Update(); err != nil {
		log.Print("the update didn't start")
		reply(w, r, 200, platform.Progress{State: platform.UpdateFailed})
		return
	}
	s.updating(w, r)
}

func (s *server) updating(w http.ResponseWriter, r *http.Request) {
	reply(w, r, 200, s.Platform.Updating())
}

func (s *server) preview(w http.ResponseWriter, r *http.Request) {
	var in struct{ URL string }
	if !read(w, r, &in) {
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 90*time.Second)
	defer cancel()
	got, err := s.Child.Preview(ctx, in.URL)
	if err != nil {
		unread(w, err)
		return
	}
	reply(w, r, 200, map[string]any{"feeds": got})
}

// article reads what a link leads to. Nothing of it is kept.
func (s *server) article(w http.ResponseWriter, r *http.Request) {
	var in struct{ URL string }
	if !read(w, r, &in) {
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second) // someone is looking at an empty screen
	defer cancel()
	got, err := s.Child.Article(ctx, in.URL)
	if err != nil {
		unread(w, err)
		return
	}
	reply(w, r, 200, got)
}

// unread says why there's nothing from an address, as a fixed code.
func unread(w http.ResponseWriter, err error) {
	code := "internal"
	var e fetch.Error
	if errors.As(err, &e) {
		code = string(e)
	}
	fail(w, http.StatusUnprocessableEntity, code)
}

func (s *server) subscribe(w http.ResponseWriter, r *http.Request) {
	var in struct {
		URL, Title, Section string
		Days                int // to try it for, or 0 for good
	}
	if !read(w, r, &in) {
		return
	}
	u, err := fetch.CheckURL(strings.TrimSpace(in.URL))
	if err != nil {
		fail(w, http.StatusBadRequest, "blocked")
		return
	}
	id, err := s.Store.Subscribe(u.String(), in.Title, in.Section, in.Days)
	if errors.Is(err, store.ErrExists) {
		reply(w, r, http.StatusConflict, map[string]any{"error": "exists", "id": id})
		return
	}
	if err != nil {
		broken(w, "subscribe")
		return
	}
	reply(w, r, 200, map[string]int64{"id": id})
}

func (s *server) unsubscribe(w http.ResponseWriter, r *http.Request) {
	id, _ := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err := s.Store.Unsubscribe(id); err != nil {
		broken(w, "unsubscribe")
		return
	}
	reply(w, r, 200, map[string]bool{"ok": true})
}

func (s *server) export(w http.ResponseWriter, r *http.Request) {
	list, err := s.Store.Export()
	if err != nil {
		broken(w, "export")
		return
	}
	if r.FormValue("backup") == "" {
		w.Header().Set("Content-Type", "text/x-opml; charset=utf-8")
		w.Write(opml.Write(list))
		return
	}
	saved, err := s.Store.AllSaved()
	if err != nil {
		broken(w, "export")
		return
	}
	w.Header().Set("Content-Type", "application/zip")
	z := zip.NewWriter(w)
	defer z.Close()
	if f, err := z.Create("subscriptions.opml"); err == nil {
		f.Write(opml.Write(list))
	}
	if f, err := z.Create("read-later.json"); err == nil {
		e := json.NewEncoder(f)
		e.SetIndent("", "  ")
		e.Encode(saved)
	}
}

func (s *server) importOPML(w http.ResponseWriter, r *http.Request) {
	b, ok := readAll(w, r)
	if !ok {
		return
	}
	list, report, err := opml.Parse(b)
	if err != nil {
		fail(w, http.StatusUnprocessableEntity, "not_opml")
		return
	}
	valid := list[:0]
	invalid := []string{}
	for _, x := range list {
		u, err := fetch.CheckURL(x.URL)
		if err != nil {
			invalid = append(invalid, x.Title)
			continue
		}
		x.URL = u.String()
		valid = append(valid, x)
	}
	added, existing, err := s.Store.Import(valid)
	if err != nil {
		broken(w, "import")
		return
	}
	reply(w, r, 200, map[string]any{"added": added, "existing": existing, "invalid": len(invalid), "invalidNames": invalid[:min(len(invalid), 50)], "skipped": report})
}

var types = map[string]string{
	".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
	".png": "image/png", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json",
}

func (s *server) asset(w http.ResponseWriter, r *http.Request) {
	name := strings.TrimPrefix(path.Clean("/"+r.URL.Path), "/")
	if name == "" || name == "share" { // sharing only fills in a box
		name = "index.html"
	}
	ctype := types[path.Ext(name)]
	b, err := fs.ReadFile(s.Assets, name)
	if err != nil || ctype == "" || r.Method != "GET" && r.Method != "HEAD" {
		fail(w, http.StatusNotFound, "not_found")
		return
	}
	h := w.Header()
	h.Set("Content-Type", ctype)
	h.Set("Cache-Control", "no-cache")
	if strings.HasPrefix(name, "assets/") {
		h.Set("Cache-Control", "public, max-age=31536000, immutable")
	}
	if len(b) > 1024 && path.Ext(name) != ".png" && strings.Contains(r.Header.Get("Accept-Encoding"), "gzip") {
		h.Set("Content-Encoding", "gzip")
		zw := gzip.NewWriter(w)
		defer zw.Close()
		zw.Write(b)
		return
	}
	w.Write(b)
}
