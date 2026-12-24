package platform

import (
	"net"
	"net/http"
	"os"
	"path/filepath"
	"testing"
)

func TestDefaultIsSprite(t *testing.T) {
	if p, err := New(""); err != nil || p.Name() != "sprite" {
		t.Error(p, err)
	}
	if _, err := New("other"); err == nil {
		t.Error("unknown platform accepted")
	}
}

func TestSpritePrivacy(t *testing.T) {
	reply, status := "", 200
	sock := filepath.Join(t.TempDir(), "api.sock")
	p := &sprite{sock: sock, service: "reader"}
	if p.Private() {
		t.Error("private with no control socket")
	}
	l, err := net.Listen("unix", sock)
	if err != nil {
		t.Fatal(err)
	}
	srv := &http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/services/reader" {
			t.Errorf("asked for %s", r.URL.Path)
		}
		w.WriteHeader(status)
		w.Write([]byte(reply))
	})}
	go srv.Serve(l)
	defer srv.Close()
	for _, c := range []struct {
		reply  string
		status int
		want   bool
	}{
		{`{"name":"reader","exposure":"authenticated"}`, 200, true},
		{`{"exposure":"public"}`, 200, false}, {`{"exposure":""}`, 200, false}, {`{}`, 200, false}, {`nope`, 200, false},
		{`{"exposure":"authenticated"}`, 500, false}, {`{"exposure":"AUTHENTICATED "}`, 200, false},
	} {
		reply, status = c.reply, c.status
		if got := p.Private(); got != c.want {
			t.Errorf("%s %d: %v", c.reply, c.status, got)
		}
	}
}

func TestSpriteKeepAwake(t *testing.T) {
	dir := t.TempDir()
	log := filepath.Join(dir, "log")
	bin := filepath.Join(dir, "sprite-env")
	os.WriteFile(bin, []byte("#!/bin/sh\necho \"$@\" >> "+log+"\nexec sleep 60\n"), 0o755)
	p := &sprite{sock: "/none", env: bin}
	release := p.KeepAwake()
	for range 200 {
		if b, _ := os.ReadFile(log); len(b) > 0 {
			break
		}
		waitABit()
	}
	release()
	if b, _ := os.ReadFile(log); string(b) != "keep-awake --for 5m\n" {
		t.Errorf("%q", b)
	}
	(&sprite{env: "/does/not/exist"}).KeepAwake()() // must not fail the fetch
}

func TestLocal(t *testing.T) {
	p, err := New("local")
	if err != nil {
		t.Fatal(err)
	}
	if p.Listen(8080) != "127.0.0.1:8080" || !p.Private() || p.Origin("https://x.example", 8080) != "http://localhost:8080" {
		t.Error("local settings")
	}
	for host, want := range map[string]bool{"localhost:8080": true, "localhost": true, "127.0.0.1:8080": false, "evil.example": false, "localhost.evil.example:8080": false, "": false} {
		if p.HostOK(host) != want {
			t.Errorf("%q", host)
		}
	}
}
