package api

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"os"
	"os/exec"
	"strconv"
	"sync"
	"time"

	"github.com/domnit/yarrmatey/internal/fetch"
	"github.com/domnit/yarrmatey/internal/job"
	"github.com/domnit/yarrmatey/internal/store"
)

// run is a refresh in progress, which later requests join.
type run struct {
	mu    sync.Mutex
	lines []job.Line
	done  bool
	wake  chan struct{} // closed and replaced whenever something is added
}

func (r *run) add(l *job.Line) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if l != nil {
		r.lines = append(r.lines, *l)
	} else {
		r.done = true
	}
	close(r.wake)
	r.wake = make(chan struct{})
}

type refresher struct {
	config  *Config
	mu      sync.Mutex
	current *run
}

// begin starts a run, or returns the one already going. The run belongs to
// the server, so it finishes even if the phone goes away.
func (f *refresher) begin(mode store.DueMode, one int64) *run {
	f.mu.Lock()
	defer f.mu.Unlock()
	if one == 0 && f.current != nil {
		return f.current
	}
	r := &run{wake: make(chan struct{})}
	if one == 0 {
		f.current = r
	}
	go func() {
		release := f.config.Platform.KeepAwake()
		defer release()
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
		defer cancel()
		if err := f.config.Child.Refresh(ctx, mode, one, func(l job.Line) { r.add(&l) }); err != nil {
			log.Print("the fetch command failed")
		}
		if one == 0 {
			f.mu.Lock()
			f.current = nil
			f.mu.Unlock()
		}
		r.add(nil)
	}()
	return r
}

func (s *server) refresh(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Mode string
		Feed int64
	}
	if !read(w, r, &in) {
		return
	}
	mode, ok := map[string]store.DueMode{"open": store.DueOpen, "manual": store.DueManual}[in.Mode]
	if in.Feed > 0 {
		mode, ok = store.DueOne, true
	}
	if !ok {
		fail(w, http.StatusBadRequest, "invalid")
		return
	}
	run := s.begin(mode, in.Feed)
	w.Header().Set("Content-Type", "application/x-ndjson")
	rc := http.NewResponseController(w)
	enc := json.NewEncoder(w)
	rc.Flush()
	for sent := 0; ; {
		run.mu.Lock()
		lines, done, wake := run.lines[sent:], run.done, run.wake
		run.mu.Unlock()
		for _, l := range lines {
			if enc.Encode(l) != nil {
				return
			}
		}
		sent += len(lines)
		if done {
			enc.Encode(map[string]bool{"done": true})
			return
		}
		rc.Flush()
		select {
		case <-wake:
		case <-r.Context().Done():
			return
		}
	}
}

// Command starts this same program's fetch, preview and speak commands, without a
// shell. Only ids and numbers go in arguments; the rest goes on standard input.
type Command struct{ Path, DataDir, Voice string }

func (c Command) start(ctx context.Context, args ...string) *exec.Cmd {
	cmd := exec.CommandContext(ctx, c.Path, args...)
	cmd.Env = []string{"PATH=/usr/bin:/bin", "HOME=" + os.Getenv("HOME")}
	cmd.WaitDelay = 5 * time.Second
	return cmd
}

func (c Command) Refresh(ctx context.Context, mode store.DueMode, one int64, emit func(job.Line)) error {
	args := []string{"fetch", "--data", c.DataDir}
	switch mode {
	case store.DueOpen:
		args = append(args, "--mode", "open")
	case store.DueManual:
		args = append(args, "--mode", "manual")
	case store.DueOne:
		args = append(args, "--mode", "one", "--feed", strconv.FormatInt(one, 10))
	}
	cmd := c.start(ctx, args...)
	out, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	if err := cmd.Start(); err != nil {
		return err
	}
	for sc := bufio.NewScanner(out); sc.Scan(); {
		var l job.Line
		if json.Unmarshal(sc.Bytes(), &l) == nil && l.Feed > 0 {
			emit(l)
		}
	}
	return cmd.Wait()
}

// PreviewResult is what the preview command prints.
type PreviewResult struct {
	Error   string            `json:"error,omitempty"`
	Feeds   []fetch.Candidate `json:"feeds,omitempty"`
	Article *fetch.Article    `json:"article,omitempty"`
}

func (c Command) Preview(ctx context.Context, addr string) ([]fetch.Candidate, error) {
	res, err := c.preview(ctx, addr)
	return res.Feeds, err
}

// Article reads the article at an address.
func (c Command) Article(ctx context.Context, addr string) (*fetch.Article, error) {
	res, err := c.preview(ctx, addr, "--article")
	if err == nil && res.Article == nil {
		err = errors.New("no answer")
	}
	return res.Article, err
}

func (c Command) preview(ctx context.Context, addr string, args ...string) (res PreviewResult, err error) {
	cmd := c.start(ctx, append([]string{"preview"}, args...)...)
	cmd.Stdin = bytes.NewReader([]byte(addr))
	out, err := cmd.StdoutPipe()
	if err != nil {
		return res, err
	}
	if err := cmd.Start(); err != nil {
		return res, err
	}
	derr := json.NewDecoder(io.LimitReader(out, 4<<20)).Decode(&res)
	io.Copy(io.Discard, out)
	cmd.Wait()
	if derr != nil {
		return res, derr
	}
	if res.Error != "" {
		return res, fetch.Error(res.Error)
	}
	return res, nil
}
