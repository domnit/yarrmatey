package clean

import (
	"maps"
	"math/rand/v2"
	"regexp"
	"strings"
	"testing"
	"time"
)

func TestFootnotes(t *testing.T) {
	const base = "https://blog.example/p/one"
	mark := func(n string) string { return `<sup data-note="` + n + `">` + n + `</sup>` }
	note := func(n, body string) string { return `<aside data-note="` + n + `">` + body + `</aside>` }
	for _, c := range []struct{ name, in, want string }{
		{"Substack", `<p>One.<a class="footnote-anchor" id="footnote-anchor-1" href="#footnote-1" target="_self">1</a> Two.<a class="footnote-anchor" id="footnote-anchor-2" href="#footnote-2">2</a></p><p>End.</p>` +
			`<div class="footnote"><a id="footnote-1" href="#footnote-anchor-1" class="footnote-number">1</a><div class="footnote-content"><p>First <em>note</em>.</p><p>More.</p></div></div>` +
			`<div class="footnote"><a id="footnote-2" href="#footnote-anchor-2" class="footnote-number">2</a><div class="footnote-content"><p>Second.</p></div></div>`,
			`<p>One.` + mark("1") + ` Two.` + mark("2") + `</p><p>End.</p>` + note("1", `<p>First <em>note</em>.</p><p>More.</p>`) + note("2", `<p>Second.</p>`)},
		{"Substack, with the note behind the paywall", `<p>One.<a class="footnote-anchor" id="footnote-anchor-3" href="#footnote-3">3</a></p>`, `<p>One.<sup>3</sup></p>`},
		{"cleaned before there were footnotes", `<p>One.<a href="` + base + `#footnote-1">1</a> Two.<a href="` + base + `#footnote-2">2</a></p><a href="` + base + `#footnote-anchor-1">1</a><p>First.</p><p>More.</p><a href="` + base + `#footnote-anchor-2">2</a><p>Second.</p>`,
			`<p>One.` + mark("1") + ` Two.` + mark("2") + `</p>` + note("1", `<p>First.</p><p>More.</p>`) + note("2", `<p>Second.</p>`)},
		{"Markdown", `<p>One.<sup id="fnref:1"><a href="#fn:1" class="footnote-ref" role="doc-noteref">1</a></sup> Again.<sup id="fnref:1:1"><a href="#fn:1">1</a></sup></p>` +
			`<div class="footnotes"><hr><ol><li id="fn:1"><p>A <a href="https://a.example/">note</a>.&nbsp;<a href="#fnref:1">↩</a> <a href="#fnref:1:1">↩<sup>2</sup></a></p></li></ol></div>`,
			`<p>One.` + mark("1") + ` Again.` + mark("1") + `</p>` + note("1", `<p>A <a href="https://a.example/">note</a>.</p>`)},
		{"WordPress", `<p>One<sup data-fn="ab-1" class="fn"><a href="#ab-1" id="ab-1-link">1</a></sup>.</p><h2>Notes</h2><ol class="wp-block-footnotes"><li id="ab-1">A note. <a href="#ab-1-link" aria-label="Jump">↩︎</a></li></ol>`,
			`<p>One` + mark("1") + `.</p>` + note("1", `A note.`)},
		{"by hand, in brackets", `<p>One [<a href="` + base + `#f1n" id="f1">1</a>].</p><p>Two <a name="r2" href="#f2n">[2]</a></p><p><b>Notes</b></p><p><a name="f2n" href="#r2">[2]</a> A note.</p>`,
			`<p>One [<a href="` + base + `#f1n">1</a>].</p><p>Two <sup data-note="1">2</sup></p>` + note("1", `A note.`)},
		{"with its number in bold", `<p>a<a id="r" href="#n">1</a></p><p><b><a id="n" href="#r">1</a></b> One.</p><p>b<a id="s" href="#m">2</a></p><p><b><a id="m" href="#s">2</a> Two.</b></p>`,
			`<p>a` + mark("1") + `</p><p>b` + mark("2") + `</p>` + note("1", `One.`) + note("2", `Two.`)},
		{"contents are not footnotes", `<ol><li><a id="a" href="#b">1</a></li></ol><h2 id="b">One <a href="#a">up</a></h2><p>x</p>`, `<ol><li><a href="` + base + `#b">1</a></li></ol><h2>One <a href="` + base + `#a">up</a></h2><p>x</p>`},
		{"a link to a part of it", `<p><a href="#later">See below</a></p><p id="later">Below.</p>`, `<p><a href="` + base + `#later">See below</a></p><p>Below.</p>`},
		{"made up", `<p>a<sup data-note="7">7</sup></p><aside data-note="8" onclick="x">b</aside>`, `<p>a<sup>7</sup></p><p>b</p>`},
		{"hostile", `<p>a<a id="r" href="#n">1</a></p><div id="n"><a href="#r">1</a><script>alert(1)</script><img src=x onerror=alert(1)><a href="javascript:x">y</a></div>`,
			`<p>a` + mark("1") + `</p>` + note("1", `<img src="https://blog.example/p/x"/>y`)},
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

// Notes aren't part of how a post begins or how long it is, and one that's cut
// off is still known to be.
func TestFootnotesAreNotTheText(t *testing.T) {
	const base = "https://blog.example/p/one"
	in := `<p>So he said.<a id="footnote-anchor-1" href="#footnote-1">1</a> Then more.</p><p><a href="` + base + `">Read more</a></p><div><a id="footnote-1" href="#footnote-anchor-1">1</a><p>` + strings.Repeat("A long note. ", 80) + `</p></div>`
	for range 2 {
		r := HTML(in, base)
		if r.Excerpt != "So he said. Then more. Read more" || r.TextLen != len(r.Excerpt) || !r.CutOff {
			t.Errorf("%q, %d characters, cut off: %v", r.Excerpt, r.TextLen, r.CutOff)
		}
		in = r.HTML
	}
}

// Whatever the links and names in a post are, no words are lost, and every
// number has its note.
func TestFootnotesInAnyMess(t *testing.T) {
	parts := strings.Split(`<p>|</p>|<div>|</div>|<ol>|<li id="n1">|<li id="n2">|</li>|</ol>|<sup>|<sup id="r1">|</sup>|<a href="#n1">1</a>|<a id="r2" href="#n2">2</a>|<a href="#r1">↩</a>|<a href="#r2">back</a>|`+
		`<a id="n1" href="#r1">1</a>|<a id="footnote-anchor-1" href="#footnote-1">1</a>|<a href="#footnote-anchor-1">1</a>|<div id="n2">|<h2>Notes</h2>|<hr>|<aside data-note="1">|<aside data-note="2">|</aside>|<sup data-note="1">1</sup>|<sup data-note="2">|word | |<img src="/a.png">|<table><tr><td id="n1">|</table>|<b>|</b>`, "|")
	numbers := regexp.MustCompile(`<(sup|aside) data-note="(\d+)"`)
	r := rand.New(rand.NewPCG(1, 2))
	for range 20000 {
		var b strings.Builder
		for range 3 + r.IntN(25) {
			b.WriteString(parts[r.IntN(len(parts))])
		}
		in, words := b.String(), strings.Count(b.String(), "word")
		for range 2 {
			out := HTML(in, "https://blog.example/p/one").HTML
			marks, asides := map[string]bool{}, map[string]bool{}
			for _, m := range numbers.FindAllStringSubmatch(out, -1) {
				map[string]map[string]bool{"sup": marks, "aside": asides}[m[1]][m[2]] = true
			}
			if strings.Count(out, "word") != words || !maps.Equal(marks, asides) {
				t.Fatalf("\n in %s\nout %s", in, out)
			}
			in = out
		}
	}
}

func TestManyFootnotesAreQuick(t *testing.T) {
	start := time.Now()
	HTML(strings.Repeat(`<a id="r" href="#n">1</a>`, 20000)+`<div id="n">`+strings.Repeat(`<p><a href="#x">1</a>word</p>`, 20000)+`<h2>x</h2><a href="#r">1</a></div>`, "")
	if d := time.Since(start); d > 5*time.Second {
		t.Errorf("took %s", d)
	}
}
