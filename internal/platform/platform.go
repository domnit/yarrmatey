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
	"syscall"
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
		return &sprite{sock: "/.sprite/api.sock", service: "reader", env: "/.sprite/bin/sprite-env"}, nil
	case "local":
		return local{}, nil
	}
	return nil, errors.New("unknown platform; use sprite or local")
}

type sprite struct{ sock, service, env string }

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
	res, err := c.Get("http://sprite/v1/services/" + p.service)
	if err != nil {
		return false
	}
	defer res.Body.Close()
	var s struct {
		Exposure string `json:"exposure"`
	}
	return res.StatusCode == 200 && json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(&s) == nil && s.Exposure == "authenticated"
}

func (p *sprite) KeepAwake() func() {
	cmd := exec.Command(p.env, "keep-awake", "--for", "5m")
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	if cmd.Start() != nil {
		return func() {} // worth fetching anyway; the daily run catches up
	}
	done := make(chan struct{})
	go func() { cmd.Wait(); close(done) }()
	return func() {
		syscall.Kill(-cmd.Process.Pid, syscall.SIGTERM)
		select {
		case <-done:
		case <-time.After(2 * time.Second):
			syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL)
		}
	}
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
