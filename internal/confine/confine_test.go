//go:build linux && amd64

package confine

import (
	"errors"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"

	"golang.org/x/sys/unix"
)

// There's no going back, so each test runs this program again to be confined.
func again(t *testing.T, env ...string) {
	t.Helper()
	cmd := exec.Command(os.Args[0], "-test.run=^"+t.Name()+"$", "-test.v")
	cmd.Env = append(os.Environ(), append(env, "CONFINED=1")...)
	out, err := cmd.CombinedOutput()
	if err != nil || !strings.Contains(string(out), "--- PASS: "+t.Name()) {
		t.Errorf("%v\n%s", err, out)
	}
}

func TestFetcher(t *testing.T) {
	if os.Getenv("CONFINED") == "" {
		sock := filepath.Join(t.TempDir(), "api.sock")
		l, err := net.Listen("unix", sock)
		if err != nil {
			t.Fatal(err)
		}
		defer l.Close()
		if c, err := net.Dial("unix", sock); err != nil {
			t.Fatal(err)
		} else {
			c.Close()
		}
		again(t, "SOCK="+sock)
		return
	}

	// Threads there from before must be covered as well.
	const n = 8
	var ready, done sync.WaitGroup
	confined := make(chan struct{})
	ready.Add(n)
	for range n {
		done.Go(func() {
			runtime.LockOSThread()
			ready.Done()
			<-confined
			if _, err := net.Dial("unix", os.Getenv("SOCK")); !errors.Is(err, unix.EPERM) {
				t.Errorf("the control socket: %v", err)
			}
		})
	}
	ready.Wait()
	if err := Fetcher(); err != nil {
		t.Fatal(err)
	}
	close(confined)
	done.Wait()

	for _, family := range []int{unix.AF_UNIX, unix.AF_VSOCK, unix.AF_NETLINK, unix.AF_PACKET} {
		if _, err := unix.Socket(family, unix.SOCK_STREAM, 0); err != unix.EPERM {
			t.Errorf("socket family %d: %v", family, err)
		}
	}
	if err := exec.Command("/bin/true").Run(); !errors.Is(err, unix.EPERM) {
		t.Errorf("started a program: %v", err)
	}
	for _, call := range append(starting, never...) {
		if _, _, err := unix.Syscall6(uintptr(call), 0, 0, 0, 0, 0, 0); err != unix.EPERM {
			t.Errorf("call %d: %v", call, err)
		}
	}

	// What fetching needs still works.
	for _, at := range []string{"127.0.0.1:0", "[::1]:0"} {
		l, err := net.Listen("tcp", at)
		if err != nil && strings.HasPrefix(at, "[") && !errors.Is(err, unix.EPERM) {
			continue // no IPv6 here
		}
		if err != nil {
			t.Fatal(err)
		}
		if _, err := net.Dial("tcp", l.Addr().String()); err != nil {
			t.Error(err)
		}
	}
	if c, err := net.Dial("udp", "127.0.0.1:53"); err != nil { // names are looked up this way
		t.Error(err)
	} else {
		c.Close()
	}
	if err := os.WriteFile(filepath.Join(t.TempDir(), "f"), []byte("x"), 0o600); err != nil {
		t.Error(err)
	}
}

// The kernel refuses broadcasts the way it refuses what's walled off, and
// loopback is as open as a Sprite's controls would be without the wall.
func TestWalled(t *testing.T) {
	sprite, open, shut := t.TempDir(), [4]byte{127, 0, 0, 1}, [4]byte{127, 255, 255, 255}
	for _, c := range []struct {
		sock  string
		at    [][4]byte
		stops bool
	}{
		{sprite, [][4]byte{shut, shut}, false},
		{sprite, [][4]byte{shut, open}, true},
		{sprite + "/none", [][4]byte{open}, false}, // not a Sprite
	} {
		if err := walled(c.sock, c.at...); (err != nil) != c.stops {
			t.Errorf("%v: %v", c, err)
		}
	}
}

func TestSpeaker(t *testing.T) {
	if os.Getenv("CONFINED") == "" {
		again(t)
		return
	}
	if err := Speaker(); err != nil {
		t.Fatal(err)
	}
	for _, family := range []int{unix.AF_UNIX, unix.AF_INET, unix.AF_INET6, unix.AF_VSOCK, unix.AF_NETLINK, unix.AF_PACKET} {
		if _, err := unix.Socket(family, unix.SOCK_STREAM, 0); err != unix.EPERM {
			t.Errorf("socket family %d: %v", family, err)
		}
	}
	for _, call := range never {
		if _, _, err := unix.Syscall6(uintptr(call), 0, 0, 0, 0, 0, 0); err != unix.EPERM {
			t.Errorf("call %d: %v", call, err)
		}
	}
	// What it starts is no freer.
	if err := exec.Command("/bin/bash", "-c", "true").Run(); err != nil {
		t.Errorf("can't start the voice: %v", err)
	}
	if err := exec.Command("/bin/bash", "-c", ": </dev/tcp/127.0.0.1/9").Run(); err == nil {
		t.Error("what it starts can reach the network")
	}
	if out, _ := exec.Command("/bin/bash", "-c", ": </dev/tcp/127.0.0.1/9").CombinedOutput(); !strings.Contains(string(out), "not permitted") {
		t.Errorf("%s", out)
	}
}

func TestServer(t *testing.T) {
	if os.Getenv("CONFINED") == "" {
		again(t)
		return
	}
	if err := Server(); err != nil {
		t.Fatal(err)
	}
	if n, err := unix.PrctlRetInt(unix.PR_GET_DUMPABLE, 0, 0, 0, 0); n != 0 || err != nil {
		t.Errorf("others can read its memory: %d %v", n, err)
	}
	if err := exec.Command("/bin/true").Run(); err != nil { // it starts the fetcher
		t.Error(err)
	}
}
