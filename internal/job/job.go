// Package job runs a fetch: it takes the lock, visits the sources that are
// due, stores what they return, and on the daily run makes the backup.
package job

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"net/http"
	"net/url"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/domnit/yarrmatey/internal/fetch"
	"github.com/domnit/yarrmatey/internal/store"
)

const (
	atOnce    = 16
	parseOnce = 2
	runFor    = 4 * time.Minute
	minFree   = 500 << 20
)

// Line reports one finished source. It holds an id and a code, never an
// address.
type Line struct {
	Feed    int64  `json:"feed"`
	Changed bool   `json:"changed,omitempty"`
	Error   string `json:"error,omitempty"`
}

// Runner holds what a run needs.
type Runner struct {
	Store    *store.Store
	Client   fetch.Getter
	DataDir  string
	Emit     func(Line)
	FreeDisk func(dir string) int64 // nil outside tests
	// The commit this was built from, and its owner/name on GitHub. Without
	// that, nobody asks for newer versions.
	Commit, Source string
}

// Run fetches everything due, or one source. If another run holds the lock,
// it waits for that one first, so nothing is fetched twice.
func (r *Runner) Run(ctx context.Context, mode store.DueMode, one int64) error {
	ctx, cancel := context.WithTimeout(ctx, runFor)
	defer cancel()
	holder, err := r.lock(ctx)
	if err != nil {
		return err
	}
	defer r.Store.Unlock(holder)
	stop := make(chan struct{})
	defer close(stop)
	go func() {
		for {
			select {
			case <-stop:
				return
			case <-time.After(time.Minute):
				r.Store.Renew(holder)
			}
		}
	}()
	if mode == store.DueAll {
		if err := r.Store.Housekeep(); err != nil {
			return err
		}
	}
	if err := r.Store.Reclean(); err != nil {
		return err
	}
	free := r.FreeDisk
	if free == nil {
		free = freeDisk
	}
	low := free(r.DataDir) < minFree
	if err := r.Store.SetDiskLow(low); err != nil {
		return err
	}
	if low {
		return nil
	}
	due, err := r.Store.Due(mode, one)
	if err != nil {
		return err
	}
	r.fetchAll(ctx, due)
	if mode != store.DueOne {
		if err := r.look(ctx); err != nil {
			return err
		}
	}
	if mode == store.DueAll {
		if _, err := r.Store.Backup(filepath.Join(r.DataDir, "backups")); err != nil {
			return errors.New("backup failed")
		}
	}
	return nil
}

func (r *Runner) lock(ctx context.Context) (string, error) {
	for {
		holder, ok, err := r.Store.Lock()
		if err != nil {
			return "", err
		}
		if ok {
			return holder, nil
		}
		select {
		case <-ctx.Done():
			return "", errors.New("another fetch is still running")
		case <-time.After(200 * time.Millisecond):
		}
	}
}

func (r *Runner) fetchAll(ctx context.Context, due []store.DueFeed) {
	parse := make(chan struct{}, parseOnce)
	var mu sync.Mutex
	free := sync.NewCond(&mu)
	busy := map[string]bool{}
	// next hands out the first source whose host is idle.
	next := func() (f store.DueFeed, host string, ok bool) {
		mu.Lock()
		defer mu.Unlock()
		for len(due) > 0 && ctx.Err() == nil {
			for i := range due {
				if h := hostOf(due[i].URL); !busy[h] {
					f = due[i]
					due = append(due[:i:i], due[i+1:]...)
					busy[h] = true
					return f, h, true
				}
			}
			free.Wait()
		}
		return
	}
	var wg sync.WaitGroup
	for range min(atOnce, len(due)) {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for {
				f, host, ok := next()
				if !ok {
					return
				}
				r.Emit(r.fetchOne(ctx, f, parse))
				mu.Lock()
				delete(busy, host)
				mu.Unlock()
				free.Broadcast()
			}
		}()
	}
	wg.Wait()
}

func hostOf(raw string) string {
	u, err := url.Parse(raw)
	if err != nil {
		return ""
	}
	return strings.ToLower(u.Hostname())
}

// codeOf turns any error into a fixed code, dropping the rest.
func codeOf(err error) string {
	var e fetch.Error
	if errors.As(err, &e) {
		return string(e)
	}
	return "network"
}

func (r *Runner) fetchOne(ctx context.Context, f store.DueFeed, parse chan struct{}) (line Line) {
	line.Feed = f.ID
	fail := func(code string, until time.Time) Line {
		if r.Store.SetFetched(f.ID, store.FetchResult{Err: code, NotBefore: until}) != nil {
			code = "storage"
		}
		return Line{Feed: f.ID, Changed: true, Error: code}
	}
	defer func() {
		if recover() != nil {
			line = fail("internal", time.Time{})
		}
	}()
	res, err := r.Client.Get(ctx, f.URL, &fetch.Validators{Host: f.ValidatorHost, ETag: f.ETag, LastModified: f.LastModified})
	if err != nil {
		if ctx.Err() != nil { // our own time limit, not the source's fault
			return Line{Feed: f.ID, Error: "stopped"}
		}
		return fail(codeOf(err), time.Time{})
	}
	now := r.Store.Now()
	until := notBefore(res.Header, now)
	done := store.FetchResult{ETag: f.ETag, LastModified: f.LastModified, ValidatorHost: f.ValidatorHost, BodyHash: f.BodyHash, NotBefore: until}
	if res.Permanent {
		done.MovedTo = res.FinalURL
	}
	switch {
	case res.Status == http.StatusNotModified:
	case res.Status != http.StatusOK:
		return fail("http_"+strconv.Itoa(res.Status), until)
	default:
		sum := sha256.Sum256(res.Body)
		hash := hex.EncodeToString(sum[:])
		if hash != f.BodyHash {
			changes, err := r.ingest(f, res, parse)
			if err != nil {
				return fail(codeOf(err), until)
			}
			line.Changed = changes > 0
		}
		done.BodyHash = hash
		done.ETag, done.LastModified, done.ValidatorHost = header(res, "ETag"), header(res, "Last-Modified"), ""
		if u, err := url.Parse(res.FinalURL); err == nil {
			done.ValidatorHost = u.Host
		}
	}
	if err := r.Store.SetFetched(f.ID, done); err != nil {
		return Line{Feed: f.ID, Error: "storage"}
	}
	if f.NeedsIcon {
		site := f.Site
		if site == "" {
			if u, err := url.Parse(f.URL); err == nil {
				site = u.Scheme + "://" + u.Host + "/"
			}
		}
		icon := fetch.FetchIcon(ctx, r.Client, site)
		if r.Store.SetIcon(f.ID, icon) == nil && icon != nil {
			line.Changed = true
		}
	}
	return line
}

func header(res *fetch.Response, k string) string {
	if v := res.Header.Get(k); len(v) <= 1024 {
		return v
	}
	return ""
}

func (r *Runner) ingest(f store.DueFeed, res *fetch.Response, parse chan struct{}) (int, error) {
	parse <- struct{}{}
	defer func() { <-parse }()
	feed, err := fetch.Parse(res.Body, res.FinalURL, r.Store.Now())
	if err != nil {
		return 0, err
	}
	n, err := r.Store.Ingest(f.ID, feed)
	if err != nil {
		return 0, fetch.Error("storage")
	}
	if n > 0 {
		if err := r.Store.Retain(f.ID); err != nil {
			return 0, fetch.Error("storage")
		}
	}
	return n, nil
}

// notBefore reads the publisher's own limits. The store caps them at a day.
func notBefore(h http.Header, now time.Time) time.Time {
	seconds := func(s string) time.Duration {
		n, err := strconv.ParseInt(strings.TrimSpace(s), 10, 64)
		if err != nil || n < 0 {
			return 0
		}
		return time.Duration(min(n, 7*24*3600)) * time.Second
	}
	if v := h.Get("Retry-After"); v != "" {
		if at, err := http.ParseTime(v); err == nil {
			return at
		}
		if d := seconds(v); d > 0 {
			return now.Add(d)
		}
	}
	cc := strings.ToLower(h.Get("Cache-Control"))
	if strings.Contains(cc, "no-cache") || strings.Contains(cc, "no-store") {
		return time.Time{}
	}
	for _, part := range strings.Split(cc, ",") {
		if v, ok := strings.CutPrefix(strings.TrimSpace(part), "max-age="); ok {
			if d := seconds(v) - seconds(h.Get("Age")); d > 0 {
				return now.Add(d)
			}
			return time.Time{}
		}
	}
	if at, err := http.ParseTime(h.Get("Expires")); err == nil && at.After(now) {
		return at
	}
	return time.Time{}
}

func freeDisk(dir string) int64 {
	var st syscall.Statfs_t
	if syscall.Statfs(dir, &st) != nil {
		return 1 << 62
	}
	return int64(st.Bavail) * st.Bsize
}
