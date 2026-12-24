package fetch

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/binary"
	"image"
	"image/png"
	"net/http"
	"net/http/httptest"
	"reflect"
	"runtime"
	"strings"
	"testing"
)

func TestFindFeeds(t *testing.T) {
	page := `<html><head><base href="https://cdn.example/"><LINK REL="alternate" type="application/rss+xml" title="Posts &amp; more" href="/feed">
		<link rel="alternate" type="application/atom+xml" href="https://blog.example/atom"><link rel="alternate" hreflang="fr" href="/fr">
		<link rel="alternate" type="application/rss+xml" href="javascript:x"><link rel="alternate" type="application/rss+xml" href="/feed"></head></html>`
	got := findFeeds([]byte(page), "https://blog.example/")
	want := []Candidate{{URL: "https://cdn.example/feed", Title: "Posts & more"}, {URL: "https://blog.example/atom"}}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("%+v", got)
	}
}

func TestPreview(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/":
			w.Write([]byte(`<link rel="alternate" type="application/rss+xml" href="/feed"><link rel="alternate" type="application/rss+xml" href="http://sprite.internal/x">`))
		case "/feed":
			w.Write([]byte(rss(`<item><guid>1</guid><title>&lt;script&gt;</title><description>&lt;script&gt;x&lt;/script&gt;hello</description></item>`)))
		default:
			w.WriteHeader(404)
		}
	}))
	defer srv.Close()
	c := testClient(t, srv)
	got, err := Preview(context.Background(), c, "blog.example", now)
	if err != nil || len(got) != 1 || got[0].URL != "https://blog.example/feed" && got[0].URL != "http://blog.example/feed" {
		t.Fatalf("%v %+v", err, got)
	}
	if got[0].Items[0].Title != "<script>" || got[0].Items[0].Excerpt != "hello" {
		t.Errorf("%+v", got[0].Items)
	}
	if _, err := Preview(context.Background(), c, "http://169.254.169.254/", now); code(err) != "blocked" {
		t.Error(err)
	}
	if _, err := Preview(context.Background(), c, "http://blog.example/none", now); code(err) != "http_404" {
		t.Error(err)
	}
}

func pngOf(w, h int) []byte {
	var b bytes.Buffer
	png.Encode(&b, image.NewRGBA(image.Rect(0, 0, w, h)))
	return b.Bytes()
}

func TestIcons(t *testing.T) {
	ico := func(img []byte) []byte {
		b := binary.LittleEndian.AppendUint16(nil, 0)
		b = binary.LittleEndian.AppendUint16(b, 1)
		b = binary.LittleEndian.AppendUint16(b, 1)
		b = append(b, 16, 16, 0, 0, 1, 0, 32, 0)
		b = binary.LittleEndian.AppendUint32(b, uint32(len(img)))
		b = binary.LittleEndian.AppendUint32(b, 22)
		return append(b, img...)
	}
	dib := make([]byte, 40+16*16*4+16*4)
	binary.LittleEndian.PutUint32(dib, 40)
	binary.LittleEndian.PutUint32(dib[4:], 16)
	binary.LittleEndian.PutUint32(dib[8:], 32)
	binary.LittleEndian.PutUint16(dib[12:], 1)
	binary.LittleEndian.PutUint16(dib[14:], 32)
	gif, _ := base64.StdEncoding.DecodeString("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7")
	for name, in := range map[string][]byte{"png": pngOf(32, 32), "ico with png": ico(pngOf(16, 16)), "ico with bitmap": ico(dib), "gif": gif} {
		out, ok := convertIcon(in)
		if !ok {
			t.Errorf("%s refused", name)
			continue
		}
		if cfg, err := png.DecodeConfig(bytes.NewReader(out)); err != nil || cfg.Width != 64 || cfg.Height != 64 {
			t.Errorf("%s: %v %+v", name, err, cfg)
		}
	}
	huge := pngOf(1, 1)
	binary.BigEndian.PutUint32(huge[16:], 20000)
	binary.BigEndian.PutUint32(huge[20:], 20000)
	var before, after runtime.MemStats
	runtime.ReadMemStats(&before)
	for name, in := range map[string][]byte{
		"svg": []byte(`<svg xmlns="http://www.w3.org/2000/svg"/>`), "html": []byte("<html>PNG</html>"),
		"html disguised": append([]byte("\x89PNG\r\n\x1a\n"), "<html><script>"...), "huge": huge, "huge in ico": ico(huge), "empty": nil,
		"short ico": ico(nil)[:10], "bad offsets": bytes.Replace(ico(dib), []byte{22, 0, 0, 0}, []byte{255, 255, 255, 127}, 1),
	} {
		if _, ok := convertIcon(in); ok {
			t.Errorf("%s accepted", name)
		}
	}
	runtime.ReadMemStats(&after)
	if after.TotalAlloc-before.TotalAlloc > 20<<20 {
		t.Error("refusing icons used too much memory")
	}
}

func TestFetchIcon(t *testing.T) {
	var asked []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		asked = append(asked, r.URL.Path)
		switch r.URL.Path {
		case "/":
			w.Write([]byte(`<link rel="icon" href="/x.svg"><link rel="shortcut icon" href="/i.png"><link rel="icon" href="http://127.0.0.1/a.png">`))
		case "/x.svg":
			w.Write([]byte("<svg/>"))
		case "/i.png":
			w.Write(pngOf(8, 8))
		}
	}))
	defer srv.Close()
	if got := FetchIcon(context.Background(), testClient(t, srv), "http://blog.example/"); len(got) == 0 {
		t.Errorf("no icon after %s", strings.Join(asked, " "))
	}
}
