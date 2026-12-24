package fetch

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"net/url"
	"strings"
	"sync/atomic"
	"testing"
)

type fakeDNS func(host string) []string

func (f fakeDNS) LookupNetIP(_ context.Context, network, host string) ([]netip.Addr, error) {
	if network != "ip4" {
		return nil, fmt.Errorf("unexpected network %q", network)
	}
	var out []netip.Addr
	for _, s := range f(host) {
		out = append(out, netip.MustParseAddr(s))
	}
	if len(out) == 0 {
		return nil, &net.DNSError{Err: "no such host", Name: host, IsNotFound: true}
	}
	return out, nil
}

// testClient sends every permitted host to one loopback test server.
func testClient(t *testing.T, srv *httptest.Server) *Client {
	t.Helper()
	addr := netip.MustParseAddrPort(srv.Listener.Addr().String())
	return newClient(options{
		resolver: fakeDNS(func(string) []string { return []string{"93.184.216.34"} }),
		dialTo:   addr,
	})
}

var refusedHosts = []string{
	"0.0.0.0", "0.1.2.3", "10.0.0.1", "100.64.0.1", "100.127.255.254", "127.0.0.1", "127.9.9.9",
	"169.254.169.254", "172.16.0.1", "172.31.255.1", "192.0.0.1", "192.0.2.1", "192.88.99.1",
	"192.168.1.1", "198.18.0.1", "198.19.255.1", "198.51.100.1", "203.0.113.1", "224.0.0.1",
	"239.1.1.1", "240.0.0.1", "255.255.255.255",
	"[::1]", "[fe80::1]", "[2606:4700::1111]", "[::ffff:127.0.0.1]", "[::ffff:8.8.8.8]",
	"2130706433", "0x7f000001", "0177.0.0.1", "127.1", "0x7f.1",
	"localhost", "LOCALHOST", "localhost.", "a.localhost", "internal", "sprite.internal", "Sprite.Internal.",
	"sprites.dev", "api.sprites.dev", "API.Sprites.Dev.", "sprites.app", "x.y.sprites.app",
	"ſprites.dev", "ⓛocalhost",
}

func TestGuardRefusesHostsDirectlyAndByRedirect(t *testing.T) {
	var target atomic.Value
	var hits atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		w.Header().Set("Location", target.Load().(string))
		w.WriteHeader(302)
	}))
	defer srv.Close()
	c := testClient(t, srv)
	for _, h := range refusedHosts {
		target.Store("http://" + h + "/")
		_, err := c.Get(context.Background(), "http://"+h+"/", nil)
		if code(err) != "blocked" {
			t.Errorf("direct %s: got %v", h, err)
		}
		if hits.Load() != 0 {
			t.Fatalf("direct %s reached the network", h)
		}
		_, err = c.Get(context.Background(), "http://ok.example/", nil)
		if code(err) != "blocked" {
			t.Errorf("redirect to %s: got %v", h, err)
		}
		if n := hits.Swap(0); n != 1 {
			t.Errorf("redirect to %s: %d requests", h, n)
		}
	}
}

func TestGuardRefusesBadURLs(t *testing.T) {
	c := newClient(options{resolver: fakeDNS(func(string) []string { return []string{"8.8.8.8"} })})
	for _, u := range []string{
		"file:///etc/passwd", "ftp://ok.example/", "gopher://ok.example/", "http://ok.example:8080/",
		"http://ok.example:22/", "http://user@ok.example/", "http://user:pw@ok.example/", "//ok.example/", "", "http://",
	} {
		if _, err := c.Get(context.Background(), u, nil); code(err) != "blocked" {
			t.Errorf("%q: got %v", u, err)
		}
	}
}

func TestGuardRedirectsToBadURLs(t *testing.T) {
	var target string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Location", target)
		w.WriteHeader(301)
	}))
	defer srv.Close()
	c := testClient(t, srv)
	for _, target = range []string{"http://ok.example:8080/", "file:///etc/passwd", "http://u:p@ok.example/"} {
		if _, err := c.Get(context.Background(), "http://a.example/", nil); code(err) != "blocked" {
			t.Errorf("%q: got %v", target, err)
		}
	}
}

func TestGuardRedirectLimitAndHeaders(t *testing.T) {
	max := 5
	var seen []http.Header
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seen = append(seen, r.Header.Clone())
		var n int
		fmt.Sscanf(r.URL.Path, "/%d", &n)
		if n < max {
			w.Header().Set("Set-Cookie", "a=b")
			http.Redirect(w, r, fmt.Sprintf("http://h%d.example/%d", n+1, n+1), 301)
			return
		}
		fmt.Fprint(w, "done")
	}))
	defer srv.Close()
	c := testClient(t, srv)
	res, err := c.Get(context.Background(), "http://h0.example/0?token=SECRET", &Validators{Host: "h5.example", ETag: `"x"`})
	if err != nil || string(res.Body) != "done" {
		t.Fatalf("five redirects should work: %v", err)
	}
	if !res.Permanent || res.FinalURL != "http://h5.example/5" {
		t.Errorf("permanent=%v final=%s", res.Permanent, res.FinalURL)
	}
	if seen[5].Get("If-None-Match") == "" {
		t.Error("validator missing on the host that issued it")
	}
	for i, h := range seen {
		if h.Get("Referer") != "" || h.Get("Cookie") != "" {
			t.Errorf("hop %d leaked referer or cookie", i)
		}
		if i < 5 && h.Get("If-None-Match") != "" {
			t.Errorf("hop %d got another host's validator", i)
		}
		if !strings.Contains(h.Get("User-Agent"), "YarrMatey") {
			t.Errorf("hop %d user agent %q", i, h.Get("User-Agent"))
		}
	}
	max = 6
	if _, err := c.Get(context.Background(), "http://h0.example/0", nil); code(err) != "redirects" {
		t.Errorf("sixth redirect: %v", err)
	}
}

func TestGuardChecksAddressAtConnection(t *testing.T) {
	// Every address in an answer must be public, and each connection resolves afresh.
	mixed := newClient(options{resolver: fakeDNS(func(string) []string { return []string{"8.8.8.8", "10.0.0.1"} })})
	if _, err := mixed.Get(context.Background(), "http://mixed.example/", nil); code(err) != "blocked" {
		t.Errorf("mixed answer: %v", err)
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "/again", 302)
	}))
	defer srv.Close()
	n := 0
	rebinding := newClient(options{
		resolver: fakeDNS(func(string) []string {
			n++
			if n == 1 {
				return []string{"8.8.8.8"}
			}
			return []string{"127.0.0.1"}
		}),
		dialTo: netip.MustParseAddrPort(srv.Listener.Addr().String()),
	})
	if _, err := rebinding.Get(context.Background(), "http://rebind.example/", nil); code(err) != "blocked" {
		t.Errorf("rebinding: %v", err)
	}
}

func TestGuardIgnoresProxyEnvironment(t *testing.T) {
	var hits atomic.Int32
	proxy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { hits.Add(1) }))
	defer proxy.Close()
	for _, k := range []string{"HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy"} {
		t.Setenv(k, proxy.URL)
	}
	if tr := New().http.Transport.(*http.Transport); tr.Proxy != nil {
		t.Fatal("transport has a proxy")
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {}))
	defer srv.Close()
	if _, err := testClient(t, srv).Get(context.Background(), "http://ok.example/", nil); err != nil {
		t.Fatal(err)
	}
	if hits.Load() != 0 {
		t.Error("proxy was used")
	}
}

func TestBodyLimitAfterDecompression(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Accept-Encoding") != "gzip" {
			t.Error("gzip not requested")
		}
		w.Header().Set("Content-Encoding", "gzip")
		w.Write(gzipped(strings.Repeat("a", MaxBody+1)))
	}))
	defer srv.Close()
	if _, err := testClient(t, srv).Get(context.Background(), "http://ok.example/", nil); code(err) != "too_large" {
		t.Errorf("got %v", err)
	}
}

func TestErrorsNeverContainAddresses(t *testing.T) {
	refused, _ := net.Listen("tcp", "127.0.0.1:0")
	addr := netip.MustParseAddrPort(refused.Addr().String())
	refused.Close()
	c := newClient(options{resolver: fakeDNS(func(string) []string { return []string{"8.8.8.8"} }), dialTo: addr})
	_, err := c.Get(context.Background(), "http://ok.example/feed?token=SECRET", nil)
	if err == nil || strings.Contains(err.Error(), "SECRET") || strings.Contains(err.Error(), "example") {
		t.Errorf("got %v", err)
	}
	var ue *url.Error
	if errors.As(err, &ue) {
		t.Error("net error is wrapped and could be logged")
	}
}
