//go:build !(linux && amd64)

// Package confine does nothing here: only a Sprite needs it, and those are all
// 64-bit Linux on x86.
package confine

func Fetcher() error { return nil }
func Speaker() error { return nil }
func Server() error  { return nil }
