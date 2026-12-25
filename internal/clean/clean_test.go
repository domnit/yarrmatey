package clean

import (
	"reflect"
	"strings"
	"testing"

	"golang.org/x/net/html"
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
		{"frame becomes link", `<iframe src="https://www.youtube.com/embed/abc?x=1"></iframe>`, `<p><a href="https://www.youtube.com/embed/abc?x=1">youtube.com</a></p>`},
		{"frame named by its title", `<iframe src="https://player.example/1" title=" A &lt;b&gt; talk "></iframe>`, `<p><a href="https://player.example/1">A &lt;b&gt; talk</a></p>`},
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

// What a video becomes. The app plays exactly this, so web/src/ui/Html.tsx must match.
func video(id, at string) string {
	return `<a href="https://www.youtube.com/watch?v=` + id + at + `"><img src="https://i.ytimg.com/vi/` + id + `/hqdefault.jpg" alt="YouTube video"/></a>`
}

func TestVideos(t *testing.T) {
	const id = "zDumkKT-_lw"
	for in, want := range map[string]string{
		// As Substack sends it.
		`<div id="youtube2-` + id + `" class="youtube-wrap" data-attrs="{&quot;videoId&quot;:&quot;` + id + `&quot;}"><div class="youtube-inner"><iframe src="https://www.youtube-nocookie.com/embed/` + id + `?rel=0&amp;autoplay=0" width="728" height="409"></iframe></div></div>`: "<p>" + video(id, "") + "</p>",
		`<p>a <iframe src="//youtube.com/embed/` + id + `?start=90&amp;x=2"></iframe></p>`:         "<p>a " + video(id, "&amp;t=90s") + "</p>",
		`<iframe src="http://www.youtube.com/embed/` + id + `/?start=1m" title="A talk"></iframe>`: strings.Replace("<p>"+video(id, "")+"</p>", "YouTube video", "A talk", 1),
		// As it was cleaned before, in posts whose feed no longer has them.
		`<p><a href="https://www.youtube.com/embed/` + id + `?rel=0">https://www.youtube.com/embed/` + id + `?rel=0</a></p>`: "<p>" + video(id, "") + "</p>",
		`<a href="https://www.youtube.com/embed/` + id + `">my talk</a>`:                                                     `<a href="https://www.youtube.com/embed/` + id + `">my talk</a>`,
		// Not one video, or not theirs.
		`<iframe src="https://www.youtube.com/embed/videoseries?list=PL1"></iframe>`:                        `<p><a href="https://www.youtube.com/embed/videoseries?list=PL1">youtube.com</a></p>`,
		`<iframe src="https://www.youtube.com/embed/live_stream?channel=C1"></iframe>`:                      `<p><a href="https://www.youtube.com/embed/live_stream?channel=C1">youtube.com</a></p>`,
		`<iframe src="https://youtube.com.example/embed/` + id + `"></iframe>`:                              `<p><a href="https://youtube.com.example/embed/` + id + `">youtube.com.example</a></p>`,
		`<iframe src="https://www.youtube.com/embed/` + id + `%22onload=x"></iframe>`:                       `<p><a href="https://www.youtube.com/embed/` + id + `%22onload=x">youtube.com</a></p>`,
		`<a href="https://a.example/"><iframe src="https://www.youtube.com/embed/` + id + `"></iframe></a>`: `<a href="https://a.example/">youtube.com</a>`,
	} {
		r := HTML(in, "https://blog.example/")
		if r.HTML != want {
			t.Errorf("%s:\n got %s\nwant %s", in, r.HTML, want)
		}
		if again := HTML(r.HTML, "").HTML; again != r.HTML {
			t.Errorf("not stable: %s", again)
		}
	}
	r := HTML(`<iframe src="https://www.youtube.com/embed/`+id+`"></iframe>`, "")
	if r.Removed != nil || r.Thumbnail != "https://i.ytimg.com/vi/"+id+"/hqdefault.jpg" {
		t.Errorf("%+v", r)
	}
}

// Vimeo's players say nothing of a picture, so their links are marked for
// web/src/ui/video.ts, which must match.
func TestVimeo(t *testing.T) {
	vimeo := func(path, title string) string {
		return `<a href="https://vimeo.com/` + path + `" data-video="vimeo">` + title + `</a>`
	}
	for in, want := range map[string]string{
		`<p><iframe src="https://player.vimeo.com/video/1255372346" title="A film" allowfullscreen></iframe></p>`: "<p>" + vimeo("1255372346", "A film") + "</p>",
		`<iframe src="//player.vimeo.com/video/123?h=0a1b2c3d4e&amp;autoplay=1&amp;x=2"></iframe>`:                "<p>" + vimeo("123/0a1b2c3d4e", "Vimeo video") + "</p>",
		`<iframe src="https://player.vimeo.com/video/123?h=%22onload"></iframe>`:                                  "<p>" + vimeo("123", "Vimeo video") + "</p>",
		// As it was cleaned before.
		`<p><a href="https://player.vimeo.com/video/123">A film</a></p>`:           "<p>" + vimeo("123", "A film") + "</p>",
		`<p><a href="https://player.vimeo.com/video/123">player.vimeo.com</a></p>`: "<p>" + vimeo("123", "Vimeo video") + "</p>",
		// Not a player, or not theirs. A feed can't mark a link itself.
		`<p>See <a href="https://player.vimeo.com/video/123">this</a>.</p>`:                         `<p>See <a href="https://player.vimeo.com/video/123">this</a>.</p>`,
		`<p><a href="https://vimeo.com/123">A film</a></p>`:                                         `<p><a href="https://vimeo.com/123">A film</a></p>`,
		`<a href="https://evil.example/123" data-video="vimeo">x</a>`:                               `<a href="https://evil.example/123">x</a>`,
		`<a href="https://vimeo.com/123" data-video="vimeo" onclick="x()"><b>x</b> y</a>`:           `<a href="https://vimeo.com/123"><b>x</b> y</a>`,
		`<iframe src="https://player.vimeo.com/video/12a"></iframe>`:                                `<p><a href="https://player.vimeo.com/video/12a">player.vimeo.com</a></p>`,
		`<iframe src="https://player.vimeo.com.example/video/123"></iframe>`:                        `<p><a href="https://player.vimeo.com.example/video/123">player.vimeo.com.example</a></p>`,
		`<a href="https://a.example/"><iframe src="https://player.vimeo.com/video/1"></iframe></a>`: `<a href="https://a.example/">player.vimeo.com</a>`,
	} {
		r := HTML(in, "https://blog.example/")
		if r.HTML != want {
			t.Errorf("%s:\n got %s\nwant %s", in, r.HTML, want)
		}
		if again := HTML(r.HTML, "").HTML; again != r.HTML {
			t.Errorf("not stable: %s", again)
		}
	}
	if r := HTML(`<iframe src="https://player.vimeo.com/video/123"></iframe>`, ""); r.Removed != nil {
		t.Errorf("%+v", r)
	}
}

// SoundCloud's player is only linked to, by the page of what it plays.
func TestSoundCloud(t *testing.T) {
	const player, page = "https://w.soundcloud.com/player/?url=", "https://soundcloud.com/ralph/daft-punk-mix"
	for in, want := range map[string]string{
		`<iframe src="` + player + `https%3A%2F%2Fsoundcloud.com%2Fralph%2Fdaft-punk-mix%3Fsi%3D1&#038;auto_play=false" title="SoundCloud"></iframe>`: `<p><a href="` + page + `">SoundCloud</a></p>`,
		`<iframe src="` + player + `https%3A//soundcloud.com/ralph/daft-punk-mix"></iframe>`:                                                          `<p><a href="` + page + `">soundcloud.com</a></p>`,
		`<p><a href="` + player + `https%3A%2F%2Fsoundcloud.com%2Fralph%2Fdaft-punk-mix">SoundCloud</a></p>`:                                          `<p><a href="` + page + `">SoundCloud</a></p>`,
		`<p><a href="` + player + `https%3A%2F%2Fapi.soundcloud.com%2Ftracks%2F1">SoundCloud</a></p>`:                                                 `<p><a href="` + player + `https%3A%2F%2Fapi.soundcloud.com%2Ftracks%2F1">SoundCloud</a></p>`,
		`<p><a href="` + player + `https%3A%2F%2Fevil.example%2Fx">SoundCloud</a></p>`:                                                                `<p><a href="` + player + `https%3A%2F%2Fevil.example%2Fx">SoundCloud</a></p>`,
		`<p><a href="` + player + `javascript%3Aalert(1)">SoundCloud</a></p>`:                                                                         `<p><a href="` + player + `javascript%3Aalert(1)">SoundCloud</a></p>`,
	} {
		r := HTML(in, "https://blog.example/")
		if r.HTML != want {
			t.Errorf("%s:\n got %s\nwant %s", in, r.HTML, want)
		}
		if again := HTML(r.HTML, "").HTML; again != r.HTML {
			t.Errorf("not stable: %s", again)
		}
	}
}

// Substack sends a tweet or another post as an empty box, with what's in it
// kept beside it as data.
func TestSubstackCards(t *testing.T) {
	box := func(class, data string) string {
		return `<p>Before</p><div class="` + class + `" data-attrs="` + html.EscapeString(data) + `"><a href="https://x.example/">theirs</a></div><p>After</p>`
	}
	const tweet = `{"url":"https://x.com/ann/status/1","full_text":"One &amp; <b>two</b>\nthree\n\nfour ","username":"ann","name":"Ann <i>","date":"2026-12-19T20:10:32.000Z"`
	const head = `<blockquote><p><a href="https://x.com/ann/status/1"><strong>Ann &lt;i&gt;</strong></a> @ann · Dec 19, 2026</p><p>One &amp; &lt;b&gt;two&lt;/b&gt;<br/>three</p><p>four</p>`
	for _, c := range []struct{ name, in, want string }{
		{"tweet", box("twitter-embed", tweet+`,"photos":[],"quoted_tweet":{}}`), head + `</blockquote>`},
		{"with a picture", box("twitter-embed", tweet+`,"photos":[{"img_url":"https://i.example/a.jpg"},{"img_url":"javascript:x"}]}`),
			head + `<p><img src="https://i.example/a.jpg"/></p></blockquote>`},
		{"with a video", box("twitter-embed", tweet+`,"photos":[{"img_url":"https://i.example/a.jpg"}],"video_url":"https://v.example/a.mp4"}`),
			head + `<p><a href="https://x.com/ann/status/1"><img src="https://i.example/a.jpg"/></a></p></blockquote>`},
		{"quoting another", box("twitter-embed", tweet+`,"quoted_tweet":{"full_text":"five","username":"bob","name":"Bob","photos":[{"img_url":"https://i.example/b.jpg"}]}}`),
			head + `<blockquote><p><strong>Bob</strong> @bob</p><p>five</p><p><img src="https://i.example/b.jpg"/></p></blockquote></blockquote>`},
		{"cut off", box("twitter-embed", `{"url":"https://x.com/a/status/1","username":"a","full_text":"`+strings.Repeat("word ", 55)+`"}`),
			`<blockquote><p><a href="https://x.com/a/status/1"><strong>@a</strong></a></p><p>` + strings.TrimSpace(strings.Repeat("word ", 55)) + `…</p></blockquote>`},
		{"post", box("digest-post-embed", `{"canonical_url":"https://p.example/p/a","title":"A post","caption":"It begins…","publication_name":"Papers","post_date":"2026-11-11T08:51:56.921Z","id":5}`),
			`<blockquote><p><a href="https://p.example/p/a"><strong>A post</strong></a></p><p>Papers · Nov 11, 2026</p><p>It begins…</p></blockquote>`},
		{"older post", box("x embedded-post-wrap", `{"url":"https://p.example/p/a","title":"A post","truncated_body_text":"It begins…","publication_name":"Papers","date":"no"}`),
			`<blockquote><p><a href="https://p.example/p/a"><strong>A post</strong></a></p><p>Papers</p><p>It begins…</p></blockquote>`},
		// Anything it can't read is left as it came.
		{"broken", box("twitter-embed", `{"url":`), `<p><a href="https://x.example/">theirs</a></p>`},
		{"bad address", box("twitter-embed", `{"url":"javascript:alert(1)","full_text":"x","name":"y"}`), `<p><a href="https://x.example/">theirs</a></p>`},
		{"nothing said", box("twitter-embed", `{"url":"https://x.com/a/status/1"}`), `<p><a href="https://x.example/">theirs</a></p>`},
	} {
		r := HTML(c.in, "https://blog.example/")
		if want := "<p>Before</p>" + c.want + "<p>After</p>"; r.HTML != want {
			t.Errorf("%s:\n got %s\nwant %s", c.name, r.HTML, want)
		}
		if again := HTML(r.HTML, "").HTML; again != r.HTML {
			t.Errorf("%s: not stable: %s", c.name, again)
		}
	}
}

func TestCutOff(t *testing.T) {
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
		{"no link", more, "", false},
	} {
		r := HTML(c.in, c.link)
		if r.CutOff != c.want {
			t.Errorf("%s: %v", c.name, r.CutOff)
		}
		if again := HTML(r.HTML, c.link); again.CutOff != c.want {
			t.Errorf("%s: %v once cleaned", c.name, again.CutOff)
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
