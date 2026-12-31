package fetch

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestRead(t *testing.T) {
	text := strings.Repeat("<p>"+strings.Repeat("Some words, and then some more of them. ", 8)+"</p>", 5)
	page := func(body string) string {
		return `<html><head><title>A walk | The Site</title><meta property="og:title" content="A walk &amp;amp; a talk"><meta name="author" content="Ann"><script>window.x=1</script></head><body><nav><a href="/a">Home</a><a href="/b">About</a></nav>` + body + `<footer>Cookies</footer></body></html>`
	}
	var accept string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		accept = r.Header.Get("Accept")
		w.Header().Set("Content-Type", "text/html")
		switch r.URL.Path {
		case "/walk":
			http.Redirect(w, r, "/2026/walk", 302)
		case "/2026/walk":
			fmt.Fprint(w, page(`<article><h1>A walk &amp; a talk</h1>`+text+`<p onclick="x()">See <a href="map">the map</a>, <a href="javascript:x()">bad</a><img src="p.jpg" onerror="x()"></p><script>x()</script></article>`))
		case "/latin":
			w.Header().Set("Content-Type", "text/html; charset=iso-8859-1")
			fmt.Fprint(w, page("<article><p>Caf\xe9 au lait. </p>"+text+"</article>"))
		case "/hidden": // until a script draws it again
			fmt.Fprint(w, page(`<div aria-hidden="true" hidden style="position:absolute;left:-10000px;display: none">`+`<article>`+text+`<p style="display:none">Secret</p></article></div><div id="app"></div>`))
		case "/covered": // only a notice is hidden
			fmt.Fprint(w, page(`<div aria-hidden="true">`+text+`</div><p>Turn on scripts.</p>`))
		case "/teaser":
			fmt.Fprint(w, page(`<article><p>Only a little, for those who don't pay.</p></article>`))
		case "/deep":
			fmt.Fprint(w, strings.Repeat("<div>", 5000)+text)
		case "/denied":
			w.WriteHeader(403)
			fmt.Fprint(w, page(text))
		case "/doc":
			w.Header().Set("Content-Type", "application/pdf")
			fmt.Fprint(w, page(text))
		case "/photo":
			w.Header().Set("Content-Type", "image/jpeg")
			fmt.Fprint(w, page(text))
		}
	}))
	defer srv.Close()
	c := testClient(t, srv).Pages()
	a, err := Read(context.Background(), c, "http://blog.example/walk")
	if err != nil {
		t.Fatal(err)
	}
	if a.Title != "A walk & a talk" || a.Author != "Ann" {
		t.Errorf("%q by %q", a.Title, a.Author)
	}
	for _, want := range []string{"Some words, and then", `<a href="http://blog.example/2026/map">the map</a>`, `src="https://blog.example/2026/p.jpg"`} {
		if !strings.Contains(a.HTML, want) {
			t.Errorf("no %s in %s", want, a.HTML)
		}
	}
	for _, not := range []string{"<script", "javascript", "onclick", "onerror", "Cookies", "About", "class="} {
		if strings.Contains(a.HTML, not) {
			t.Errorf("%s in %s", not, a.HTML)
		}
	}
	if !strings.HasPrefix(accept, "text/html") {
		t.Errorf("asked for %s", accept)
	}
	if a, err = Read(context.Background(), c, "http://blog.example/latin"); err != nil || !strings.Contains(a.HTML, "Café") {
		t.Errorf("%v %+v", err, a)
	}
	if a, err = Read(context.Background(), c, "http://blog.example/hidden"); err != nil || !strings.Contains(a.HTML, "Some words") || strings.Contains(a.HTML, "Secret") {
		t.Errorf("%v %+v", err, a)
	}
	for path, want := range map[string]string{"/teaser": "not_article", "/covered": "not_article", "/denied": "http_403", "/doc": "not_article", "/photo": "picture", "/deep": "not_article"} {
		if a, err := Read(context.Background(), c, "http://blog.example"+path); code(err) != want {
			t.Errorf("%s: %v %+v", path, err, a)
		}
	}
	if _, err := Read(context.Background(), c, "http://169.254.169.254/"); code(err) != "blocked" {
		t.Error(err)
	}
}
