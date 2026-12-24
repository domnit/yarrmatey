package clean

import (
	"reflect"
	"strings"
	"testing"
)

func TestHTML(t *testing.T) {
	const base = "https://blog.example/posts/1"
	for _, c := range []struct{ name, in, want string }{
		{"keeps structure", `<h2>A</h2><p>b <strong>c</strong> <em>d</em><br></p><pre><code>x &lt; y</code></pre>`, `<h2>A</h2><p>b <strong>c</strong> <em>d</em><br/></p><pre><code>x &lt; y</code></pre>`},
		{"drops scripts with content", `<p>a</p><script>alert(1)</script><style>p{}</style>`, `<p>a</p>`},
		{"drops handlers and identity", `<p onclick="x()" class="c" id="i" name="n" style="color:red" data-x="1">a</p>`, `<p>a</p>`},
		{"javascript link", `<a href="javascript:alert(1)">x</a><a href=" jAvascript:alert(1)">y</a>`, `xy`},
		{"data link", `<a href="data:text/html,x">x</a><img src="data:image/svg+xml,x" alt="z">`, `x`},
		{"relative link", `<a href="/a?b=1#c" ping="https://t.example">x</a><a href="2">y</a>`, `<a href="https://blog.example/a?b=1#c">x</a><a href="https://blog.example/posts/2">y</a>`},
		{"mailto", `<a href="mailto:a@b.example">x</a>`, `<a href="mailto:a@b.example">x</a>`},
		{"image upgraded", `<img src="http://i.example/a.png" alt="A" width="10" height="20" srcset="x 2x" onerror="x">`, `<img src="https://i.example/a.png" alt="A" width="10" height="20"/>`},
		{"relative image", `<img src="a.png">`, `<img src="https://blog.example/posts/a.png"/>`},
		{"tracking pixel", `<p>a<img src="https://t.example/p.gif" width="1" height="1"></p>`, `<p>a</p>`},
		{"svg and math", `<svg><script>alert(1)</script><a href="https://x.example">t</a></svg><math><mi>x</mi></math>b`, `b`},
		{"frame becomes link", `<iframe src="https://www.youtube.com/embed/abc?x=1"></iframe>`, `<p><a href="https://www.youtube.com/embed/abc?x=1">https://www.youtube.com/embed/abc?x=1</a></p>`},
		{"hostile frame", `<iframe src="javascript:alert(1)"></iframe>x`, `x`},
		{"form text kept, controls gone", `<form action="/x"><p>hi</p><input name="a"><button>Go</button></form>`, `<p>hi</p>`},
		{"unknown element unwrapped", `<div><section><blink>hey</blink></section></div>`, `<p>hey</p>`},
		{"comment", `a<!-- <script>x</script> -->b`, `ab`},
		{"malformed", `<p>a<b>c<img src=x onerror=alert(1)//><`, `<p>a<b>c<img src="https://blog.example/posts/x"/>&lt;</b></p>`},
	} {
		got := HTML(c.in, base).HTML
		if got != c.want {
			t.Errorf("%s:\n got %s\nwant %s", c.name, got, c.want)
		}
		if again := HTML(got, base).HTML; again != got {
			t.Errorf("%s: not stable: %s", c.name, again)
		}
	}
}

// What Substack ends a post with when the rest is for paying subscribers.
func TestPaid(t *testing.T) {
	const link = "https://blog.example/p/post"
	const more = `<p>How it starts.</p><h4>Next</h4>
      <p>
          <a href="https://blog.example/p/post">
              Read more
          </a>
      </p>
   `
	for _, c := range []struct {
		name, in, link string
		want           bool
	}{
		{"cut off", more, link, true},
		{"cut off inside something left open", `<div><blockquote>` + more, link, true},
		{"whole", `<p>All of it.</p>`, link, false},
		{"empty", ``, link, false},
		{"goes on after", more + `<p>There is more here.</p>`, link, false},
		{"a picture after", more + `<img src="https://i.example/a.png">`, link, false},
		{"to another post", more, "https://blog.example/p/other", false},
		{"in a sentence", `<p>Like it? <a href="` + link + `">Read more</a></p>`, link, false},
		{"other words", `<p><a href="` + link + `">Share</a></p>`, link, false},
		{"a summary from another kind of blog", `<p>It starts.</p><p><a href="https://blog.example/2026/post">Read more</a></p>`, "https://blog.example/2026/post", false},
		{"no link", more, "", false},
	} {
		r := HTML(c.in, c.link)
		if r.Paid != c.want {
			t.Errorf("%s: %v", c.name, r.Paid)
		}
		if again := HTML(r.HTML, c.link); again.Paid != c.want {
			t.Errorf("%s: %v once cleaned", c.name, again.Paid)
		}
	}
}

func TestNoBaseDropsRelative(t *testing.T) {
	if got := HTML(`<a href="/x">a</a><img src="/y">`, "").HTML; got != "a" {
		t.Error(got)
	}
}

func TestExcerptThumbnailAndLimit(t *testing.T) {
	r := HTML(`<p>One  two</p><p>three</p><img src="http://i.example/t.jpg">`, "")
	if r.Excerpt != "One two three" || r.Thumbnail != "https://i.example/t.jpg" || r.TextLen != 13 {
		t.Errorf("%+v", r)
	}
	r = HTML(strings.Repeat("<p>word &amp; é</p>", 60000), "")
	if len(r.HTML) > MaxHTML || !strings.HasSuffix(r.HTML, "</p>") {
		t.Errorf("len %d tail %q", len(r.HTML), r.HTML[len(r.HTML)-20:])
	}
	if n := len([]rune(r.Excerpt)); n > 300 {
		t.Errorf("excerpt %d", n)
	}
	r = HTML(strings.Repeat("<blockquote>", 100000)+"x", "")
	if len(r.HTML) > MaxHTML {
		t.Error("deep nesting too large")
	}
}

func TestRemovals(t *testing.T) {
	r := HTML(`<iframe src="https://www.youtube.com/embed/a?tok=1"></iframe><iframe src="https://m.youtube.com/embed/b"></iframe>
		<script src="https://platform.twitter.com/w.js"></script><script>inline</script>
		<video src="https://cdn.v.example.co.uk/x.mp4"></video><form></form><svg></svg><math></math>
		<object data="https://o.example/x"></object><blink>x</blink>
		<p class="x">fine</p><img width=1 height=1 src="https://pixel.example/x">`, "https://blog.example/")
	want := []Removal{
		{"audio-video", "example.co.uk"}, {"element:blink", ""}, {"form", ""}, {"frame", "youtube.com"},
		{"mathml", ""}, {"object", "o.example"}, {"script", ""}, {"script", "twitter.com"}, {"svg", ""},
	}
	if !reflect.DeepEqual(r.Removed, want) {
		t.Errorf("got %v", r.Removed)
	}
	for in, want := range map[string]string{
		"https://1.2.3.4/x": "", "https://user.github.io/x": "user.github.io", "https://a.b.example.com/": "example.com", "x": "",
	} {
		if got := Site(in); got != want {
			t.Errorf("Site(%s)=%q", in, got)
		}
	}
}

func TestTextAndURL(t *testing.T) {
	for in, want := range map[string]string{
		" a\n\tb\x00c ":     "a bc",
		"<b>x</b> &amp; y":  "<b>x</b> & y",
		"It&#8217;s":        "It’s",
		"\u202eevil\u2066":  "evil",
		"&lt;script&gt;":    "<script>",
		string([]byte{255}): "\uFFFD",
	} {
		if got := Text(in, 100); got != want {
			t.Errorf("%q: %q", in, got)
		}
	}
	if got := Text(strings.Repeat("é", 600), 1023); len(got) != 1022 {
		t.Error(len(got))
	}
	for in, want := range map[string]string{
		"https://a.example/x": "https://a.example/x", "/x": "https://b.example/x", "javascript:x": "", "data:x": "", "": "",
		"mailto:a@b.example": "", "ftp://x.example": "", "https://a.example/" + strings.Repeat("a", 5000): "",
	} {
		if got := URL(in, "https://b.example/y"); got != want {
			t.Errorf("%.40q: %q", in, got)
		}
	}
	if URL("/x", "") != "" || ImageURL("http://a.example/x", "") != "https://a.example/x" {
		t.Error("url")
	}
}
