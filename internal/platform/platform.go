// Package platform holds everything specific to where the app runs. Nothing
// else may call sprite-env or Fly's control socket.
package platform

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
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
}

// New returns a platform by name. The default is "sprite"; "local" must be
// asked for.
func New(name string) (Platform, error) {
	switch name {
	case "", "sprite":
		return &sprite{sock: "/.sprite/api.sock", service: "http", env: "/.sprite/bin/sprite-env", wait: 5 * time.Second}, nil
	case "local":
		return local{}, nil
	}
	return nil, errors.New("unknown platform; use sprite or local")
}

type sprite struct {
	// service is always "http": that's the one a Sprite's address reaches.
	sock, service, env string
	wait               time.Duration

	mu    sync.Mutex
	holds int
}

func (*sprite) Name() string                           { return "sprite" }
func (*sprite) Listen(port int) string                 { return ":" + strconv.Itoa(port) }
func (*sprite) HostOK(string) bool                     { return true } // Fly routes by host
func (*sprite) Origin(configured string, _ int) string { return configured }

// Private reads the service's exposure from Fly's control socket. Requests
// carry no identity, so this is the only way to notice a public URL.
func (p *sprite) Private() bool {
	c := http.Client{Timeout: 2 * time.Second, Transport: &http.Transport{
		DisableKeepAlives: true,
		DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
			var d net.Dialer
			return d.DialContext(ctx, "unix", p.sock)
		},
	}}
	req, err := http.NewRequest("GET", "http://sprite/v1/services/"+p.service, nil)
	if err != nil {
		return false
	}
	req.Header.Set("Sprites-Api-Version", "2026-12-01") // without it, Sprites 1's shapes
	res, err := c.Do(req)
	if err != nil {
		return false
	}
	defer res.Body.Close()
	type service struct {
		Exposure string `json:"exposure"`
	}
	var reply struct {
		service
		Data *service `json:"data"`
	}
	if res.StatusCode != 200 || json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(&reply) != nil {
		return false
	}
	if reply.Data != nil {
		return reply.Data.Exposure == "authenticated"
	}
	return reply.Exposure == "authenticated"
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
