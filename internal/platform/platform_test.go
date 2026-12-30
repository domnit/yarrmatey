package platform

import (
	"fmt"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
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
	p := &sprite{sock: sock}
	if p.Private() {
		t.Error("private with no control socket")
	}
	l, err := net.Listen("unix", sock)
	if err != nil {
		t.Fatal(err)
	}
	srv := &http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/info" {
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
		// As a Sprite running 2.0.20 answers.
		{`{"cluster_id":"default","name":"r","services":{"http":{"desired_state":"running","endpoint":{"port":8080,"protocol":"http"},"exposure":"authenticated","grants":[],"restart":"always"}},"status":"running","version":"2.0.20"}`, 200, true},
		{`{"services":{"http":{"exposure":"authenticated"},"db":{"exposure":"internal"}}}`, 200, true},
		{`{"services":{"http":{"exposure":"public"}}}`, 200, false},
		{`{"services":{"http":{"exposure":"authenticated"},"other":{"exposure":"public"}}}`, 200, false},
		{`{"services":{"http":{"exposure":"AUTHENTICATED "}}}`, 200, false},
		{`{"services":{"http":{}}}`, 200, false}, {`{"services":{}}`, 200, false}, {`{}`, 200, false}, {`nope`, 200, false},
		{`{"services":{"http":{"exposure":"authenticated"}}}`, 500, false},
	} {
		reply, status = c.reply, c.status
		if got := p.Private(); got != c.want {
			t.Errorf("%s %d: %v", c.reply, c.status, got)
		}
	}
}

// The hold belongs to the whole Sprite, so it ends only with the last run.
func TestSpriteKeepAwake(t *testing.T) {
	dir := t.TempDir()
	log := filepath.Join(dir, "log")
	bin := filepath.Join(dir, "sprite-env")
	os.WriteFile(bin, []byte("#!/bin/sh\necho \"$@\" >> "+log+"\n"), 0o755)
	p := &sprite{sock: "/none", env: bin, wait: 5 * time.Second}
	logged := func(want string) {
		t.Helper()
		if b, _ := os.ReadFile(log); string(b) != want {
			t.Errorf("%q, want %q", b, want)
		}
	}
	one := p.KeepAwake()
	two := p.KeepAwake()
	hold := "keep-awake --for 5m\n"
	logged(hold + hold)
	one()
	logged(hold + hold)
	two()
	two()
	logged(hold + hold + "keep-awake --release\n")
	(&sprite{env: "/does/not/exist"}).KeepAwake()() // must not fail the fetch

	stuck := filepath.Join(dir, "stuck")
	os.WriteFile(stuck, []byte("#!/bin/sh\nexec sleep 60\n"), 0o755)
	start := time.Now()
	(&sprite{env: stuck, wait: 50 * time.Millisecond}).KeepAwake()()
	if time.Since(start) > 5*time.Second {
		t.Error("a stuck command held up the fetch")
	}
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

func TestSpriteBackup(t *testing.T) {
	file := filepath.Join(t.TempDir(), "backup")
	p := &sprite{backup: file}
	if p.Backup() != nil {
		t.Error("backups without a job")
	}
	ago := func(d time.Duration) int64 { return time.Now().Add(-d).Unix() }
	const day = 24 * time.Hour
	for _, c := range []struct {
		since, at int64
		late      bool
	}{
		{ago(90 * day), ago(time.Hour), false},
		{ago(90 * day), ago(2 * day), false}, // one that failed is tried again tomorrow
		{ago(90 * day), ago(4 * day), true},
		{ago(time.Hour), 0, false}, // just turned on
		{ago(4 * day), 0, true},    // it never worked
	} {
		os.WriteFile(file, []byte(fmt.Sprintf("%d %d\n", c.since, c.at)), 0o644)
		if got := p.Backup(); got == nil || *got != (Backup{c.at, c.late}) {
			t.Errorf("%+v: %+v", c, got)
		}
	}
	os.WriteFile(file, []byte("nope"), 0o644)
	if got := p.Backup(); got == nil || !got.Late {
		t.Errorf("a damaged file says all is well: %+v", got)
	}
}

func TestSpriteUpdate(t *testing.T) {
	dir := t.TempDir()
	bin := filepath.Join(dir, "sprite-env")
	step := filepath.Join(dir, "step")
	p := &sprite{sock: "/none", env: bin, step: step, wait: 5 * time.Second}
	if p.Update() == nil || p.Updating() != (Progress{State: UpdateFailed}) {
		t.Error("updated without sprite-env")
	}
	// As a Sprite running 2.0.20 answers.
	says := func(run int, fields string) {
		os.WriteFile(bin, []byte(fmt.Sprintf("#!/bin/sh\necho \"$@\" >> %s/log\n[ \"$2\" = get ] || exit %d\necho '{\"data\":{\"name\":\"update\"%s}}'\n", dir, run, fields)), 0o755)
	}
	at := func(ago time.Duration) string { return time.Now().Add(-ago).UTC().Format(time.RFC3339) }
	ran := func(code string) string {
		return `,"last_triggered_at":"` + at(time.Minute) + `","last_finished_at":"` + at(time.Second) + `","last_exit_code":` + code
	}
	began := func(ago time.Duration) string {
		return `,"last_exit_code":0,"last_finished_at":"` + at(48*time.Hour) + `","last_triggered_at":"` + at(ago) + `"`
	}
	for _, c := range []struct{ fields, want string }{
		{ran("0"), UpdateDone}, {ran("10"), UpdateNone}, {ran("11"), UpdateChecking}, {ran("12"), UpdateRefused},
		{ran("1"), UpdateFailed}, {ran("null"), UpdateFailed}, {"", UpdateFailed},
		{began(time.Minute), UpdateRunning}, {began(time.Hour), UpdateFailed},
		{`,"last_triggered_at":"` + at(time.Second) + `"`, UpdateRunning}, // the first ever
	} {
		says(0, c.fields)
		if got := p.Updating(); got.State != c.want || (got.At == 0) != (c.fields == "") {
			t.Errorf("%s: %+v, want %s", c.fields, got, c.want)
		}
	}
	for _, c := range []struct {
		step    string
		ago     time.Duration
		running bool
		want    string
	}{
		{"building\n", 0, true, "building"},
		{"building\n", time.Hour, true, ""}, // the update before said it
		{"building\n", 0, false, ""},
		{"<b>\n", 0, true, ""}, {strings.Repeat("restarting", 9), 0, true, ""},
	} {
		os.WriteFile(step, []byte(c.step), 0o644)
		os.Chtimes(step, time.Time{}, time.Now().Add(-c.ago))
		fields := ran("0")
		if c.running {
			fields = began(time.Minute)
		}
		says(0, fields)
		if got := p.Updating(); got.Step != c.want {
			t.Errorf("%+v: %+v", c, got)
		}
	}
	os.Remove(filepath.Join(dir, "log"))
	says(0, "")
	if err := p.Update(); err != nil {
		t.Error(err)
	}
	if b, _ := os.ReadFile(filepath.Join(dir, "log")); string(b) != "automation run update\n" {
		t.Errorf("ran %q", b)
	}
	says(1, began(time.Minute))
	if p.Update() != nil {
		t.Error("asking twice is an error")
	}
	says(1, ran("0"))
	if p.Update() == nil {
		t.Error("it didn't start, and nothing said so")
	}
}
