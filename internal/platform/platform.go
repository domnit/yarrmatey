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

// New returns a platform by name. The default is "sprite"; "local" must be
// asked for.
func New(name string) (Platform, error) {
	switch name {
	case "", "sprite":
		return &sprite{sock: "/.sprite/api.sock", env: "/.sprite/bin/sprite-env", backup: "/opt/yarrmatey/backup", wait: 5 * time.Second}, nil
	case "local":
		return local{}, nil
	}
	return nil, errors.New("unknown platform; use sprite or local")
}

type sprite struct {
	sock, env, backup string
	wait              time.Duration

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
func (local) Backup() *Backup                  { return nil }
