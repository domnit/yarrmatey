// Package platform holds everything specific to where the app runs. Nothing
// else may call sprite-env or Fly's control socket.
package platform

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Platform is one place the app can run.
type Platform interface {
	Name() string
	// Listen is the address the server binds.
	Listen(port int) string
	// Private reports whether only the owner can reach the app. When it
	// can't tell, it says no.
	Private() bool
	// HostOK checks a request's Host header.
	HostOK(host string) bool
	// Origin is the app's address, given the configured one.
	Origin(configured string, port int) string
	// KeepAwake holds the machine awake until release is called.
	KeepAwake() (release func())
	// Update starts putting the newest version here. It takes nothing from
	// whoever asks: what it runs was set by the last deploy.
	Update() error
	// Updating says how the last update went, or is going.
	Updating() Progress
	// Backup says how backups elsewhere are going, or nothing if none are made.
	Backup() *Backup
}

// Backup is when the last one was sent and read back, or 0. Late is whether
// they've stopped.
type Backup struct {
	At   int64
	Late bool
}

// backupLate allows for a day or two that didn't work.
const backupLate = 3 * 24 * time.Hour

// Progress is how an update is going. At is when it started, or when it ended,
// or 0 if there was none.
type Progress struct {
	State string `json:"state"`
	Step  string `json:"step,omitempty"`
	At    int64  `json:"at,omitempty"`
}

// How an update went. scripts/deploy says it with an exit code.
const (
	UpdateRunning  = "running"
	UpdateDone     = "done"
	UpdateNone     = "none"     // this is the newest version
	UpdateChecking = "checking" // CI hasn't finished
	UpdateRefused  = "refused"  // it failed CI
	UpdateFailed   = "failed"
)

var updates = map[int]string{0: UpdateDone, 10: UpdateNone, 11: UpdateChecking, 12: UpdateRefused}

// steps are what scripts/deploy says it's doing. Before the first, it's
// downloading.
var steps = map[string]bool{"building": true, "installing": true, "restarting": true}

// updateLimit is a little longer than an update may take, in scripts/deploy.
const updateLimit = 25 * time.Minute

// New returns a platform by name. The default is "sprite"; "local" must be
// asked for.
func New(name string) (Platform, error) {
	switch name {
	case "", "sprite":
		return &sprite{sock: "/.sprite/api.sock", env: "/.sprite/bin/sprite-env", step: "/opt/yarrmatey/step", backup: "/opt/yarrmatey/backup", wait: 5 * time.Second}, nil
	case "local":
		return local{}, nil
	}
	return nil, errors.New("unknown platform; use sprite or local")
}

type sprite struct {
	sock, env, step, backup string
	wait                    time.Duration

	mu    sync.Mutex
	holds int
}

func (*sprite) Name() string                           { return "sprite" }
func (*sprite) Listen(port int) string                 { return ":" + strconv.Itoa(port) }
func (*sprite) HostOK(string) bool                     { return true } // Fly routes by host
func (*sprite) Origin(configured string, _ int) string { return configured }

// Private reads each service's exposure from Fly's control socket. Requests
// carry no identity, so this is the only way to notice a public address.
func (p *sprite) Private() bool {
	c := http.Client{Timeout: 2 * time.Second, Transport: &http.Transport{
		DisableKeepAlives: true,
		DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
			var d net.Dialer
			return d.DialContext(ctx, "unix", p.sock)
		},
	}}
	res, err := c.Get("http://sprite/info")
	if err != nil {
		return false
	}
	defer res.Body.Close()
	var info struct {
		Services map[string]struct {
			Exposure string `json:"exposure"`
		} `json:"services"`
	}
	if res.StatusCode != 200 || json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(&info) != nil {
		return false
	}
	for _, s := range info.Services {
		if s.Exposure == "public" {
			return false
		}
	}
	return info.Services["http"].Exposure == "authenticated" // the one the main address reaches
}

func (p *sprite) KeepAwake() func() {
	p.mu.Lock()
	p.holds++
	p.keepAwake("--for", "5m") // a failure is fine; the daily run catches up
	p.mu.Unlock()
	return sync.OnceFunc(func() {
		p.mu.Lock()
		defer p.mu.Unlock()
		if p.holds--; p.holds == 0 {
			p.keepAwake("--release")
		}
	})
}

func (p *sprite) keepAwake(args ...string) {
	ctx, cancel := context.WithTimeout(context.Background(), p.wait)
	defer cancel()
	exec.CommandContext(ctx, p.env, append([]string{"keep-awake"}, args...)...).Run()
}

func (p *sprite) Update() error {
	_, err := p.automation("run")
	if err != nil && p.Updating().State == UpdateRunning {
		return nil // asked twice
	}
	return err
}

func (p *sprite) Updating() Progress {
	out, err := p.automation("get")
	var got struct {
		Data struct {
			Code     *int      `json:"last_exit_code"`
			Started  time.Time `json:"last_triggered_at"`
			Finished time.Time `json:"last_finished_at"`
		} `json:"data"`
	}
	if err != nil || json.Unmarshal(out, &got) != nil || got.Data.Started.IsZero() {
		return Progress{State: UpdateFailed}
	}
	d := got.Data
	if d.Finished.Before(d.Started) {
		if time.Since(d.Started) < updateLimit {
			return Progress{UpdateRunning, p.stepSince(d.Started), d.Started.Unix()}
		}
		return Progress{State: UpdateFailed, At: d.Started.Unix()}
	}
	state := UpdateFailed
	if d.Code != nil && updates[*d.Code] != "" {
		state = updates[*d.Code]
	}
	return Progress{State: state, At: d.Finished.Unix()}
}

// stepSince is the last step the update said it's at, unless an earlier update
// said it.
func (p *sprite) stepSince(start time.Time) string {
	f, err := os.Open(p.step)
	if err != nil {
		return ""
	}
	defer f.Close()
	at, err := f.Stat()
	if err != nil || at.ModTime().Before(start) {
		return ""
	}
	b, _ := io.ReadAll(io.LimitReader(f, 32))
	if s := strings.TrimSpace(string(b)); steps[s] {
		return s
	}
	return ""
}

// Backup reads what the job in scripts/deploy writes down: since when it should
// work, and when it last did. The file is there only if the job is.
func (p *sprite) Backup() *Backup {
	f, err := os.Open(p.backup)
	if err != nil {
		return nil
	}
	defer f.Close()
	var since, at int64
	fmt.Fscan(io.LimitReader(f, 64), &since, &at) // a damaged file counts as late
	return &Backup{at, time.Since(time.Unix(max(since, at), 0)) > backupLate}
}

func (p *sprite) automation(verb string) ([]byte, error) {
	ctx, cancel := context.WithTimeout(context.Background(), p.wait)
	defer cancel()
	return exec.CommandContext(ctx, p.env, "automation", verb, "update").Output()
}

type local struct{}

func (local) Name() string           { return "local" }
func (local) Listen(port int) string { return "127.0.0.1:" + strconv.Itoa(port) }
func (local) Private() bool          { return true } // only loopback is bound
func (local) HostOK(host string) bool {
	if h, _, err := net.SplitHostPort(host); err == nil {
		host = h
	}
	return host == "localhost"
}
func (local) Origin(_ string, port int) string { return "http://localhost:" + strconv.Itoa(port) }
func (local) KeepAwake() func()                { return func() {} }
func (local) Update() error                    { return nil }
func (local) Updating() Progress               { return Progress{State: UpdateNone} } // it's whatever you built
func (local) Backup() *Backup                  { return nil }
