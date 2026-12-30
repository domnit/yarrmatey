// Package confine takes away what a part of the program never needs, so that a
// feed which found a way to run its own code could do less with it.
//
// Everything on a Sprite can ask its control socket to run something as root,
// and no account is kept from it. The fetcher, which reads what strangers send,
// has no use for the socket. It does need the database and the internet, so
// this doesn't keep the owner's data from it.
//
// The same controls answer over the internet's own sockets, at an address of
// Fly's, and what's here can't see addresses. So scripts/deploy keeps the reader
// account from every address that's not on the internet, and the fetcher doesn't
// start unless that's so.
//
// What reads posts aloud needs neither. It does have to start the voice, which
// is as confined as it is.
package confine

import (
	"errors"
	"os"
	"runtime"
	"unsafe"

	"golang.org/x/sys/unix"
)

var errFailed = errors.New("can't give up what this doesn't need; refusing to go on")

var starting = []uint32{unix.SYS_EXECVE, unix.SYS_EXECVEAT} // programs

// never is what both give up besides sockets.
var never = []uint32{
	unix.SYS_SOCKETPAIR,                              // a socket that could be pointed elsewhere
	unix.SYS_IO_URING_SETUP, unix.SYS_IO_URING_ENTER, // these make sockets too, unseen by this filter
	unix.SYS_PTRACE, unix.SYS_PROCESS_VM_READV, unix.SYS_PROCESS_VM_WRITEV, // other processes
	unix.SYS_PIDFD_GETFD, unix.SYS_KILL, unix.SYS_TKILL,
	unix.SYS_UNSHARE, unix.SYS_SETNS,
}

// Fetcher leaves this process only internet sockets, and no way to start or
// reach into another process. There's no going back. Call it before reading
// anything from outside, and stop if it fails. On a Sprite it also fails if
// Fly's controls or the machine under the Sprite can be reached.
func Fetcher() error {
	if err := walled("/.sprite", [4]byte{198, 18, 0, 1}, [4]byte{172, 16, 0, 1}); err != nil {
		return err
	}
	return confine(append(starting, never...), unix.AF_INET, unix.AF_INET6)
}

// walled checks that a Sprite's kernel refuses this account those addresses. It
// sends nothing: with UDP, connecting only asks for the way there.
func walled(sprite string, addrs ...[4]byte) error {
	if _, err := os.Stat(sprite); errors.Is(err, os.ErrNotExist) {
		return nil
	}
	for _, a := range addrs {
		s, err := unix.Socket(unix.AF_INET, unix.SOCK_DGRAM|unix.SOCK_CLOEXEC, 0)
		if err != nil {
			return errFailed
		}
		err = unix.Connect(s, &unix.SockaddrInet4{Port: 80, Addr: a})
		unix.Close(s)
		if err != unix.EACCES { // any other error may pass
			return errors.New("the Sprite's own controls can be reached from here; refusing to go on. Deploying again closes them")
		}
	}
	return nil
}

// Speaker leaves this process, and what it starts, no sockets at all. There's no
// going back from this either.
func Speaker() error { return confine(never) }

func confine(never []uint32, families ...uint32) error {
	const (
		load  = unix.BPF_LD | unix.BPF_W | unix.BPF_ABS
		equal = unix.BPF_JMP | unix.BPF_JEQ | unix.BPF_K
		least = unix.BPF_JMP | unix.BPF_JGE | unix.BPF_K
		ret   = unix.BPF_RET | unix.BPF_K
		// Where the kernel puts them, in struct seccomp_data.
		number, arch, first = 0, 4, 16
		refuse              = unix.SECCOMP_RET_ERRNO | uint32(unix.EPERM)
	)
	f := []unix.SockFilter{
		{Code: load, K: arch},
		{Code: equal, K: unix.AUDIT_ARCH_X86_64, Jt: 1},
		{Code: ret, K: unix.SECCOMP_RET_KILL_PROCESS}, // 32-bit calls have other numbers
		{Code: load, K: number},
		{Code: least, K: 0x40000000, Jf: 1}, // and so do x32 ones
		{Code: ret, K: unix.SECCOMP_RET_KILL_PROCESS},
	}
	for _, n := range never {
		f = append(f, unix.SockFilter{Code: equal, K: n, Jf: 1}, unix.SockFilter{Code: ret, K: refuse})
	}
	f = append(f,
		unix.SockFilter{Code: equal, K: unix.SYS_SOCKET, Jt: 1},
		unix.SockFilter{Code: ret, K: unix.SECCOMP_RET_ALLOW},
		unix.SockFilter{Code: load, K: first},
	)
	for _, n := range families {
		f = append(f, unix.SockFilter{Code: equal, K: n, Jf: 1}, unix.SockFilter{Code: ret, K: unix.SECCOMP_RET_ALLOW})
	}
	f = append(f, unix.SockFilter{Code: ret, K: refuse})
	prog := unix.SockFprog{Len: uint16(len(f)), Filter: &f[0]}

	runtime.LockOSThread() // both calls must come from one thread; the second covers them all
	defer runtime.UnlockOSThread()
	if unix.Prctl(unix.PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) != nil {
		return errFailed
	}
	r, _, errno := unix.Syscall(unix.SYS_SECCOMP, unix.SECCOMP_SET_MODE_FILTER, unix.SECCOMP_FILTER_FLAG_TSYNC, uintptr(unsafe.Pointer(&prog)))
	if r != 0 || errno != 0 {
		return errFailed
	}
	return nil
}

// Server closes this process's memory to others of the same account. The
// fetcher is one, and the server can still reach the control socket.
func Server() error {
	if unix.Prctl(unix.PR_SET_DUMPABLE, 0, 0, 0, 0) != nil {
		return errors.New("can't close the server's memory to other processes")
	}
	return nil
}
