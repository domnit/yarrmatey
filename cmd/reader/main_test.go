package main

import (
	"bufio"
	"bytes"
	"context"
	"fmt"
	"io"
	"io/fs"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/domnit/yarrmatey/internal/api"
	"github.com/domnit/yarrmatey/internal/store"
)

var bin string

func TestMain(m *testing.M) {
	dir, _ := os.MkdirTemp("", "reader")
	bin = filepath.Join(dir, "reader")
	if out, err := exec.Command("go", "build", "-o", bin, ".").CombinedOutput(); err != nil {
		println(string(out))
		os.Exit(1)
	}
	code := m.Run()
	os.RemoveAll(dir)
	os.Exit(code)
}

func reader(t *testing.T, stdin string, args ...string) (string, error) {
	t.Helper()
	cmd := exec.Command(bin, args...)
	cmd.Stdin = strings.NewReader(stdin)
	out, err := cmd.CombinedOutput()
	return string(out), err
}

func get(url, host string) (int, string) {
	r, _ := http.NewRequest("GET", url, nil)
	r.Host = host
	r.Header.Set("X-Reader", "1")
	r.Header.Set("X-App-Version", "1")
	res, err := http.DefaultClient.Do(r)
	if err != nil {
		return 0, err.Error()
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	return res.StatusCode, string(b)
}

func startServer(t *testing.T, args ...string) (port string, logs *bytes.Buffer) {
	l, _ := net.Listen("tcp", "127.0.0.1:0")
	_, port, _ = net.SplitHostPort(l.Addr().String())
	l.Close()
	cmd := exec.Command(bin, append([]string{"serve", "--port", port}, args...)...)
	logs = &bytes.Buffer{}
	cmd.Stderr = logs
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { cmd.Process.Kill(); cmd.Wait() })
	for range 100 {
		if c, err := net.Dial("tcp", "127.0.0.1:"+port); err == nil {
			c.Close()
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatalf("server didn't start: %s", logs)
	return
}

func TestLocalServer(t *testing.T) {
	data := t.TempDir()
	port, _ := startServer(t, "--platform", "local", "--data", data)
	base := "http://127.0.0.1:" + port
	if code, body := get(base+"/api/sync?since=0", "localhost:"+port); code != 200 || !strings.Contains(body, "epoch") {
		t.Errorf("%d %s", code, body)
	}
	if code, _ := get(base+"/api/sync", "evil.example"); code != 403 {
		t.Errorf("other Host: %d", code)
	}
	addrs, _ := net.InterfaceAddrs()
	for _, a := range addrs {
		if ip, ok := a.(*net.IPNet); ok && !ip.IP.IsLoopback() && ip.IP.To4() != nil {
			if c, err := net.DialTimeout("tcp", net.JoinHostPort(ip.IP.String(), port), time.Second); err == nil {
				c.Close()
				t.Errorf("reachable on %s", ip.IP)
			}
		}
	}
	if st, _ := os.Stat(filepath.Join(data, "reader.db")); st.Mode().Perm()&0o077 != 0 {
		t.Errorf("database mode %v", st.Mode())
	}
}

func TestSpriteServerRefusesWithoutProof(t *testing.T) {
	args := []string{"--data", t.TempDir(), "--origin", "https://reader.example"}
	if os.Geteuid() == 0 {
		if out, err := reader(t, "", append([]string{"serve"}, args...)...); err == nil || !strings.Contains(out, "root") {
			t.Errorf("ran as root: %s", out)
		}
		return
	}
	port, _ := startServer(t, args...)
	if code, body := get("http://127.0.0.1:"+port+"/api/sync", "x"); code != 503 || strings.Contains(body, "epoch") {
		t.Errorf("%d %s", code, body)
	}
}

func TestCommands(t *testing.T) {
	data := t.TempDir()
	list := `<opml version="2.0"><body><outline text="News"><outline text="A" xmlUrl="https://localhost/f?token=SECRET"/><outline text="B" xmlUrl="https://sub.invalid/f?token=SECRET"/></outline></body></opml>`
	out, err := reader(t, list, "import", "--data", data)
	if err != nil || !strings.Contains(out, "1 added") || !strings.Contains(out, "1 refused") || strings.Contains(out, "SECRET") {
		t.Fatalf("%v %s", err, out)
	}
	out, err = reader(t, "", "fetch", "--data", data, "--mode", "daily")
	if err != nil || strings.Contains(out, "SECRET") || !strings.Contains(out, `"error"`) {
		t.Errorf("%v %s", err, out)
	}
	backups, _ := filepath.Glob(data + "/backups/*.db")
	if len(backups) != 1 {
		t.Fatal("no backup")
	}
	if out, err = reader(t, "", "restore", "--data", data, backups[0]); err != nil {
		t.Errorf("%v %s", err, out)
	}
	// What an update keeps in case it has to go back, and what a backup sends.
	copied := filepath.Join(data, "copy.db")
	if out, err = reader(t, "", "backup", "--data", data, copied); err != nil || out != "1\n" {
		t.Errorf("%v %s", err, out)
	}
	if out, err = reader(t, "", "restore", "--if-upgraded", "--data", data, copied); err != nil || !strings.Contains(out, "nothing to undo") {
		t.Errorf("%v %s", err, out)
	}
	if out, err = reader(t, "", "backup", "--data", t.TempDir(), copied); err == nil {
		t.Errorf("a copy of nothing: %s", out)
	}
	if out, err = reader(t, "", "removals", "--data", data); err != nil {
		t.Errorf("%v %s", err, out)
	}
	if out, _ = reader(t, "http://127.0.0.1/?token=SECRET", "preview"); out != "{\"error\":\"blocked\"}\n" {
		t.Errorf("%s", out)
	}
	if out, _ = reader(t, "http://127.0.0.1/?token=SECRET", "preview", "--article"); out != "{\"error\":\"blocked\"}\n" {
		t.Errorf("%s", out)
	}
	if _, err = reader(t, "", "nonsense"); err == nil {
		t.Error("unknown command accepted")
	}
}

// What reads from outside gives up what it doesn't need before it starts.
func TestWhatReadsFeedsIsConfined(t *testing.T) {
	if runtime.GOOS != "linux" || runtime.GOARCH != "amd64" {
		t.Skip("only on a Sprite")
	}
	data := t.TempDir()
	s, err := store.Open(filepath.Join(data, "reader.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if _, ok, err := s.Lock(); !ok || err != nil { // the fetch waits for it
		t.Fatal(ok, err)
	}
	for _, args := range [][]string{{"fetch", "--data", data}, {"preview"}} {
		cmd := exec.Command(bin, args...)
		in, _ := cmd.StdinPipe() // preview waits for this
		if err := cmd.Start(); err != nil {
			t.Fatal(err)
		}
		ok := false
		for deadline := time.Now().Add(5 * time.Second); !ok && time.Now().Before(deadline); time.Sleep(10 * time.Millisecond) {
			b, _ := os.ReadFile("/proc/" + strconv.Itoa(cmd.Process.Pid) + "/status")
			ok = strings.Contains(string(b), "Seccomp:\t2")
		}
		if !ok {
			t.Errorf("%s runs unconfined", args[0])
		}
		in.Close()
		cmd.Process.Kill()
		cmd.Wait()
	}
}

// The guard only works if nothing goes around it.
func TestNoRequestsOutsideTheGuardedClient(t *testing.T) {
	outside := regexp.MustCompile(`http\.(Get|Post|Head|PostForm|DefaultClient|DefaultTransport)\b|net\.Dial|\btls\.Dial|InsecureSkipVerify`)
	filepath.WalkDir("../..", func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() && (d.Name() == "node_modules" || d.Name() == ".git") {
			return filepath.SkipDir
		}
		if !strings.HasSuffix(path, ".go") || strings.HasSuffix(path, "_test.go") {
			return nil
		}
		f, _ := os.Open(path)
		defer f.Close()
		for n, sc := 1, bufio.NewScanner(f); sc.Scan(); n++ {
			line := sc.Text()
			if strings.Contains(line, "ParseURL") {
				t.Errorf("%s:%d uses ParseURL", path, n)
			}
			// The guard's own dialer, and Fly's control socket.
			if strings.HasSuffix(path, "fetch/guard.go") || strings.HasSuffix(path, "platform/platform.go") && strings.Contains(line, "net.Dialer") {
				continue
			}
			if outside.MatchString(line) {
				t.Errorf("%s:%d goes around the guard: %s", path, n, line)
			}
		}
		return nil
	})
}

// The voice is a stand-in. The real one only comes with a deploy.
func TestSpeak(t *testing.T) {
	voice := t.TempDir()
	engine := func(script string) {
		if err := os.WriteFile(filepath.Join(voice, "engine"), []byte("#!/bin/bash\nPATH=/usr/bin:/bin\n"+script), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	engine(`: 2>net </dev/tcp/127.0.0.1/9
printf 'RIFF\x24\x00\x00\x00WAVEfmt \x10\x00\x00\x00\x01\x00\x01\x00\x40\x1f\x00\x00\x80\x3e\x00\x00\x02\x00\x10\x00data\x40\x1f\x00\x00' >&3
head -c 8000 /dev/zero >&3`)
	out, err := reader(t, "<p>Hello</p>", "speak", "--voice", voice)
	if err != nil || !strings.Contains(out, "OpusHead") {
		t.Fatalf("%v %q", err, out[:min(len(out), 200)])
	}
	if b, _ := os.ReadFile(filepath.Join(voice, "net")); runtime.GOOS == "linux" && runtime.GOARCH == "amd64" && !strings.Contains(string(b), "not permitted") {
		t.Errorf("the voice can reach the network: %q", b)
	}

	// The voice goes when what asked for it does.
	engine("echo $$ >pid; exec sleep 60")
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error)
	go func() { done <- api.Command{Path: bin, Voice: voice}.Speak(ctx, "<p>Hello</p>", 0, io.Discard) }()
	var pid int
	for i := 0; pid == 0 && i < 100; i++ {
		time.Sleep(50 * time.Millisecond)
		b, _ := os.ReadFile(filepath.Join(voice, "pid"))
		pid, _ = strconv.Atoi(strings.TrimSpace(string(b)))
	}
	cancel()
	if err := <-done; err == nil || pid == 0 {
		t.Fatal(err, pid)
	}
	for i := 0; syscall.Kill(pid, 0) == nil; i++ {
		if b, _ := os.ReadFile(fmt.Sprintf("/proc/%d/stat", pid)); strings.Contains(string(b), ") Z ") {
			break // dead, and nobody here has collected it
		}
		if i == 50 {
			t.Fatal("the voice goes on")
		}
		time.Sleep(50 * time.Millisecond)
	}
}
