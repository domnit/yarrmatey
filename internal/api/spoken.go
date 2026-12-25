package api

import (
	"context"
	"errors"
	"io"
	"log"
	"net/http"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/domnit/yarrmatey/internal/speak"
)

// piecemeal sends each piece as it comes.
type piecemeal struct {
	http.ResponseWriter
	sent bool
}

func (p *piecemeal) Write(b []byte) (int, error) {
	if !p.sent {
		p.sent = true
		p.Header().Set("Content-Type", "application/octet-stream")
	}
	n, err := p.ResponseWriter.Write(b)
	if err == nil {
		err = http.NewResponseController(p.ResponseWriter).Flush()
	}
	return n, err
}

// spoken reads a post aloud. Nothing is kept here: the app keeps what it wants,
// and asks for the rest by piece if it was cut off.
func (s *server) spoken(w http.ResponseWriter, r *http.Request) {
	id, _ := strconv.ParseInt(r.PathValue("item"), 10, 64)
	if !s.Child.Speaks() {
		fail(w, http.StatusNotFound, "no_voice")
		return
	}
	post, err := s.Store.Post(id)
	if err != nil {
		broken(w, "spoken")
		return
	}
	// It can take longer than a request may, which is about reading it, and it was.
	http.NewResponseController(w).SetReadDeadline(time.Time{})
	ctx, cancel := context.WithTimeout(r.Context(), 15*time.Minute)
	defer cancel()
	select { // one at a time, since each takes half the machine
	case s.voice <- struct{}{}:
		defer func() { <-s.voice }()
	case <-ctx.Done():
		return
	}
	defer s.Platform.KeepAwake()()
	out := &piecemeal{ResponseWriter: w}
	if err := s.Child.Speak(ctx, post, int(number(r, "from")), out); err == nil {
		return
	} else if ctx.Err() == nil {
		if !out.sent {
			if errors.Is(err, speak.ErrNothing) {
				fail(w, http.StatusUnprocessableEntity, "nothing")
				return
			}
			log.Print("the speak command failed")
			fail(w, http.StatusInternalServerError, "voice")
			return
		}
		log.Print("the speak command failed")
	}
	panic(http.ErrAbortHandler) // cut off, so that it doesn't look finished
}

func (c Command) Speaks() bool { return speak.Here(c.voice()) }

func (c Command) voice() string {
	if c.Voice != "" {
		return c.Voice
	}
	return speak.Dir
}

func (c Command) Speak(ctx context.Context, post string, from int, w io.Writer) error {
	if speak.Text(post) == "" {
		return speak.ErrNothing
	}
	cmd := c.start(ctx, "speak", "--voice", c.voice(), "--from", strconv.Itoa(from))
	cmd.Stdin = strings.NewReader(post)
	cmd.Stdout = w
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true} // so that the voice goes with it
	cmd.Cancel = func() error { return syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL) }
	return cmd.Run()
}
