// Package fetch makes every outside request the app needs, and turns feeds
// into cleaned items. Nothing else in the program may open a connection to
// another machine.
package fetch

import (
	"bytes"
	"compress/gzip"
	"context"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strings"
	"time"

	"golang.org/x/net/idna"
)

const (
	// MaxBody is the largest response accepted, after decompression.
	MaxBody      = 10 << 20
	maxRedirects = 5
	maxURL       = 4 << 10
	userAgent    = "YarrMatey/1 (personal feed reader; +https://github.com/domnit/yarrmatey)"
	acceptFeeds  = "application/rss+xml, application/atom+xml, application/feed+json, application/xml;q=0.9, text/xml;q=0.9, application/json;q=0.8, text/html;q=0.5, */*;q=0.1"
)

// Error is a fixed code that is safe to store and log. It never carries an
// address or Go's own network error, since feed addresses can be secrets.
type Error string

func (e Error) Error() string { return string(e) }

const (
	errBlocked   = Error("blocked")
	errRedirects = Error("redirects")
	errTooLarge  = Error("too_large")
	errTimeout   = Error("timeout")
	errDNS       = Error("dns")
	errTLS       = Error("tls")
	errNetwork   = Error("network")
)

func code(err error) string {
	if err == nil {
		return ""
	}
	var e Error
	if errors.As(err, &e) {
		return string(e)
	}
	return "network"
}

var refusedRanges = func() (out []netip.Prefix) {
	for _, s := range strings.Fields(`0.0.0.0/8 10.0.0.0/8 100.64.0.0/10 127.0.0.0/8 169.254.0.0/16
		172.16.0.0/12 192.0.0.0/24 192.0.2.0/24 192.88.99.0/24 192.168.0.0/16 198.18.0.0/15
		198.51.100.0/24 203.0.113.0/24 224.0.0.0/4 240.0.0.0/4`) {
		out = append(out, netip.MustParsePrefix(s))
	}
	return
}()

var refusedNames = []string{"localhost", "internal", "sprites.dev", "sprites.app"}

func allowedAddr(a netip.Addr) bool {
	if !a.Is4() {
		return false
	}
	for _, p := range refusedRanges {
		if p.Contains(a) {
			return false
		}
	}
	return true
}

// checkHost returns the normalized form of a permitted host name or IPv4
// literal.
func checkHost(host string) (string, error) {
	host = strings.TrimSuffix(strings.ToLower(host), ".")
	if host == "" || strings.ContainsAny(host, ":[]%") {
		return "", errBlocked
	}
	if a, err := netip.ParseAddr(host); err == nil {
		if !allowedAddr(a) {
			return "", errBlocked
		}
		return host, nil
	}
	ascii, err := idna.Lookup.ToASCII(host)
	if err != nil {
		// Underscores and similar appear in real host names; anything outside
		// ASCII that IDNA rejects does not.
		for _, r := range host {
			if r > 126 || r <= 32 {
				return "", errBlocked
			}
		}
		ascii = host
	}
	ascii = strings.TrimSuffix(strings.ToLower(ascii), ".")
	if a, err := netip.ParseAddr(ascii); err == nil && !allowedAddr(a) {
		return "", errBlocked
	}
	// 127.1, 2130706433 and 0x7f000001 are addresses to some resolvers.
	last := ascii[strings.LastIndexByte(ascii, '.')+1:]
	if last == "" || last[0] >= '0' && last[0] <= '9' {
		if _, err := netip.ParseAddr(ascii); err != nil {
			return "", errBlocked
		}
	}
	for _, n := range refusedNames {
		if ascii == n || strings.HasSuffix(ascii, "."+n) {
			return "", errBlocked
		}
	}
	return ascii, nil
}

// CheckURL applies every rule that doesn't need a DNS lookup, and returns the
// address with its host normalized.
func CheckURL(raw string) (*url.URL, error) {
	if len(raw) > maxURL {
		return nil, errBlocked
	}
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "http" && u.Scheme != "https" || u.User != nil || u.Opaque != "" {
		return nil, errBlocked
	}
	if p := u.Port(); p != "" && p != "80" && p != "443" || strings.HasSuffix(u.Host, ":") {
		return nil, errBlocked
	}
	host, err := checkHost(u.Hostname())
	if err != nil {
		return nil, err
	}
	if p := u.Port(); p != "" {
		host += ":" + p
	}
	u.Host = host
	u.Fragment = ""
	return u, nil
}

type resolver interface {
	LookupNetIP(ctx context.Context, network, host string) ([]netip.Addr, error)
}

// options exist for tests only: they are unexported and nothing outside test
// files sets them.
type options struct {
	resolver resolver
	dialTo   netip.AddrPort // replaces the checked address, never the check
}

// Client is the one guarded HTTP client.
type Client struct {
	http   *http.Client
	accept string // the kinds of answer it asks for
}

// New returns the guarded client. It has no settings.
func New() *Client { return newClient(options{resolver: net.DefaultResolver}) }

// Pages is the same client, asking for web pages rather than feeds.
func (c *Client) Pages() *Client { return &Client{c.http, acceptPages} }

func newClient(o options) *Client {
	d := &net.Dialer{Timeout: 10 * time.Second}
	dial := func(ctx context.Context, _, addr string) (net.Conn, error) {
		host, port, err := net.SplitHostPort(addr)
		if err != nil {
			return nil, errBlocked
		}
		if host, err = checkHost(host); err != nil {
			return nil, err
		}
		if port != "80" && port != "443" {
			return nil, errBlocked
		}
		var addrs []netip.Addr
		if a, err := netip.ParseAddr(host); err == nil {
			addrs = []netip.Addr{a}
		} else {
			lctx, cancel := context.WithTimeout(ctx, 10*time.Second)
			defer cancel()
			if addrs, err = o.resolver.LookupNetIP(lctx, "ip4", host); err != nil || len(addrs) == 0 {
				return nil, errDNS
			}
		}
		for i, a := range addrs {
			if addrs[i] = a.Unmap(); !allowedAddr(addrs[i]) {
				return nil, errBlocked
			}
		}
		var last error
		for i, a := range addrs {
			if i == 3 {
				break
			}
			target := net.JoinHostPort(a.String(), port)
			if o.dialTo.IsValid() {
				target = o.dialTo.String()
			}
			conn, err := d.DialContext(ctx, "tcp4", target)
			if err == nil {
				return conn, nil
			}
			last = err
		}
		return nil, last
	}
	return &Client{accept: acceptFeeds, http: &http.Client{
		Timeout: 30 * time.Second,
		// Redirects are followed by Get, so every hop is checked and gets
		// only the headers meant for it.
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		Transport: &http.Transport{
			Proxy:                  nil,
			DialContext:            dial,
			TLSHandshakeTimeout:    10 * time.Second,
			ResponseHeaderTimeout:  20 * time.Second,
			MaxResponseHeaderBytes: 64 << 10,
			DisableCompression:     true, // decompressed below, under the size limit
			DisableKeepAlives:      true,
			ForceAttemptHTTP2:      true,
		},
	}}
}

// Response is a completed request. Body must never be sent to the app.
type Response struct {
	Status    int
	Header    http.Header
	Body      []byte
	FinalURL  string
	Permanent bool // redirected, and only through permanent redirects
}

// Validators let a host answer "not modified". Host is the one that issued
// them, and the only one they are ever sent to.
type Validators struct{ Host, ETag, LastModified string }

// Getter is the guarded client, or a stand-in inside tests.
type Getter interface {
	Get(ctx context.Context, addr string, v *Validators) (*Response, error)
}

// Get fetches an address, following at most five redirects.
func (c *Client) Get(ctx context.Context, raw string, v *Validators) (*Response, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	u, err := CheckURL(raw)
	if err != nil {
		return nil, err
	}
	permanent := true
	for hop := 0; ; hop++ {
		req, err := http.NewRequestWithContext(ctx, "GET", u.String(), nil)
		if err != nil {
			return nil, errBlocked
		}
		if v != nil && v.Host == u.Host {
			if v.ETag != "" {
				req.Header.Set("If-None-Match", v.ETag)
			}
			if v.LastModified != "" {
				req.Header.Set("If-Modified-Since", v.LastModified)
			}
		}
		req.Header.Set("User-Agent", userAgent)
		req.Header.Set("Accept-Encoding", "gzip")
		req.Header.Set("Accept", c.accept)
		res, err := c.http.Do(req)
		if err != nil {
			return nil, classify(ctx, err)
		}
		loc := res.Header.Get("Location")
		switch res.StatusCode {
		case 301, 302, 303, 307, 308:
			if loc == "" {
				break
			}
			res.Body.Close()
			if hop == maxRedirects {
				return nil, errRedirects
			}
			next, err := u.Parse(loc)
			if err != nil {
				return nil, errBlocked
			}
			if u, err = CheckURL(next.String()); err != nil {
				return nil, err
			}
			permanent = permanent && (res.StatusCode == 301 || res.StatusCode == 308)
			continue
		}
		defer res.Body.Close()
		var body io.Reader = res.Body
		if strings.EqualFold(res.Header.Get("Content-Encoding"), "gzip") {
			// Some servers label an empty or plain body as gzip.
			head := make([]byte, 2)
			n, _ := io.ReadFull(res.Body, head)
			body = io.MultiReader(bytes.NewReader(head[:n]), res.Body)
			if n == 2 && head[0] == 0x1f && head[1] == 0x8b {
				zr, err := gzip.NewReader(body)
				if err != nil {
					return nil, errNetwork
				}
				body = zr
			}
		}
		data, err := io.ReadAll(io.LimitReader(body, MaxBody+1))
		if len(data) > MaxBody {
			return nil, errTooLarge
		}
		if err != nil {
			return nil, classify(ctx, err)
		}
		return &Response{res.StatusCode, res.Header, data, u.String(), hop > 0 && permanent}, nil
	}
}

func classify(ctx context.Context, err error) error {
	var e Error
	var ne net.Error
	var ca x509.UnknownAuthorityError
	var hn x509.HostnameError
	var ci x509.CertificateInvalidError
	var cv *tls.CertificateVerificationError
	var rh tls.RecordHeaderError
	switch {
	case errors.As(err, &e):
		return e
	case ctx.Err() != nil, errors.As(err, &ne) && ne.Timeout():
		return errTimeout
	case errors.As(err, &ca), errors.As(err, &hn), errors.As(err, &ci), errors.As(err, &cv), errors.As(err, &rh):
		return errTLS
	}
	return errNetwork
}
