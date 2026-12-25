// Package clean is the only place feed content is made safe. HTML turns
// publisher HTML into the small allowlist the app displays; Text and URL do
// the same for every other field.
package clean

import (
	"net/netip"
	"net/url"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/microcosm-cc/bluemonday"
	"golang.org/x/net/html"
	"golang.org/x/net/html/atom"
	"golang.org/x/net/publicsuffix"
)

const (
	// Version is stored with every cleaned item. Raise it whenever the output
	// changes, and older items are cleaned again.
	Version    = 5
	MaxHTML    = 512 << 10
	MaxText    = 1 << 10
	MaxURL     = 4 << 10
	excerptLen = 280
)

// Removal is one kind of content dropped from a post, and the registered
// domain it came from.
type Removal struct{ Kind, Site string }

// Result is a cleaned post.
type Result struct {
	HTML, Excerpt, Thumbnail string
	TextLen                  int  // characters of plain text, without its footnotes
	CutOff                   bool // it ends with only a link to read more of it
	Removed                  []Removal
}

var policy = func() *bluemonday.Policy {
	p := bluemonday.NewPolicy()
	p.AllowElements("h1", "h2", "h3", "h4", "h5", "h6", "p", "br", "hr", "ul", "ol", "li", "dl", "dt", "dd",
		"blockquote", "pre", "code", "table", "caption", "thead", "tbody", "tfoot", "tr", "th", "td",
		"figure", "figcaption", "b", "strong", "i", "em", "s", "del", "sup", "sub")
	p.AllowElements("aside")
	p.AllowAttrs("data-note").Matching(noteNumber).OnElements("sup", "aside")
	p.AllowAttrs("href").OnElements("a")
	p.AllowAttrs("data-video").Matching(regexp.MustCompile(`^vimeo$`)).OnElements("a")
	p.AllowAttrs("src", "alt").OnElements("img")
	p.AllowAttrs("width", "height").Matching(regexp.MustCompile(`^[0-9]{1,5}$`)).OnElements("img")
	p.AllowURLSchemes("http", "https", "mailto")
	p.RequireParseableURLs(true)
	p.AllowRelativeURLs(false)
	p.RequireNoFollowOnLinks(false)
	return p
}()

var allowed = func() map[atom.Atom]bool {
	m := map[atom.Atom]bool{}
	for _, s := range strings.Fields("h1 h2 h3 h4 h5 h6 p br hr ul ol li dl dt dd blockquote pre code table caption thead tbody tfoot tr th td figure figcaption b strong i em s del sup sub a img") {
		m[atom.Lookup([]byte(s))] = true
	}
	return m
}()

// Containers that mean nothing here, so losing them isn't worth counting.
var plain = map[atom.Atom]bool{}

// Block containers become paragraphs, so their text doesn't run together.
var block = map[atom.Atom]bool{}

func init() {
	for _, s := range strings.Fields("span font small big u ins mark abbr cite time q kbd samp var tt picture source wbr label colgroup col strike address center nobr dfn acronym bdi bdo html head body title meta link style noscript input button select textarea option fieldset legend param track") {
		plain[atom.Lookup([]byte(s))] = true
	}
	for _, s := range strings.Fields("div section article header footer main aside nav details summary hgroup address center") {
		block[atom.Lookup([]byte(s))] = true
	}
}

type walker struct {
	base    *url.URL
	removed map[Removal]bool
	thumb   string
	notes   map[*html.Node]bool // the numbers and notes that footnotes made
}

// HTML cleans one post. Base is the address relative links are resolved
// against; with none, relative links are dropped.
func HTML(src, base string) Result {
	src = strings.ToValidUTF8(src, "\uFFFD")
	w := &walker{removed: map[Removal]bool{}, notes: map[*html.Node]bool{}}
	if u, err := url.Parse(base); err == nil && u.IsAbs() {
		w.base = u
	}
	body := &html.Node{Type: html.ElementNode, Data: "div", DataAtom: atom.Div}
	nodes, err := html.ParseFragment(strings.NewReader(src), body)
	if err != nil { // nested too deeply to be real
		nodes = []*html.Node{{Type: html.TextNode, Data: tokenText(src)}}
	}
	for _, n := range nodes {
		body.AppendChild(n)
	}
	notes := w.footnotes(body)
	w.children(body)
	cut := w.cutOff(body)
	w.children(notes)
	unwrapInto(body, notes)
	out := limit(policy.Sanitize(render(body)))
	r := Result{HTML: strings.TrimSpace(out), Thumbnail: w.thumb, CutOff: cut}
	text := Text(plainText(r.HTML), 1<<30)
	r.TextLen = utf8.RuneCountInString(text)
	r.Excerpt = cutRunes(text, excerptLen)
	for k := range w.removed {
		r.Removed = append(r.Removed, k)
	}
	sort.Slice(r.Removed, func(i, j int) bool {
		a, b := r.Removed[i], r.Removed[j]
		return a.Kind < b.Kind || a.Kind == b.Kind && a.Site < b.Site
	})
	return r
}

// cutOff reports whether a post ends with a paragraph that is only a "Read
// more" link to the post itself.
func (w *walker) cutOff(body *html.Node) bool {
	n := body
	for n != nil && n.DataAtom != atom.A {
		n = lastChild(n)
	}
	if w.base == nil || n == nil || n.Parent.DataAtom != atom.P || attr(n, "href") != w.base.String() {
		return false
	}
	for c := n.PrevSibling; c != nil; c = c.PrevSibling {
		if !blank(c) {
			return false
		}
	}
	return n.FirstChild != nil && n.FirstChild == n.LastChild && strings.TrimSpace(n.FirstChild.Data) == "Read more"
}

func lastChild(n *html.Node) *html.Node {
	c := n.LastChild
	for c != nil && blank(c) {
		c = c.PrevSibling
	}
	return c
}

func blank(n *html.Node) bool { return n.Type == html.TextNode && strings.TrimSpace(n.Data) == "" }

func render(body *html.Node) string {
	var b strings.Builder
	for n := body.FirstChild; n != nil; n = n.NextSibling {
		html.Render(&b, n)
	}
	return b.String()
}

// limit cuts oversized HTML between tags and closes whatever was open.
func limit(s string) string {
	for max := MaxHTML; len(s) > MaxHTML && max > 0; max -= 32 << 10 {
		cut := strings.LastIndexByte(s[:max], '<')
		if cut < 0 {
			cut = max
			for cut > 0 && !utf8.RuneStart(s[cut]) {
				cut--
			}
		}
		body := &html.Node{Type: html.ElementNode, Data: "div", DataAtom: atom.Div}
		nodes, err := html.ParseFragment(strings.NewReader(s[:cut]), body)
		if err != nil {
			return ""
		}
		for _, n := range nodes {
			body.AppendChild(n)
		}
		if t := policy.Sanitize(render(body)); len(t) <= MaxHTML {
			return t
		}
	}
	if len(s) > MaxHTML {
		return ""
	}
	return s
}

func attr(n *html.Node, key string) string {
	for _, a := range n.Attr {
		if a.Key == key && a.Namespace == "" {
			return a.Val
		}
	}
	return ""
}

func (w *walker) count(kind, addr string) {
	w.removed[Removal{kind, Site(w.resolve(addr))}] = true
}

func (w *walker) resolve(raw string) string {
	raw = strings.TrimSpace(raw)
	u, err := url.Parse(raw)
	if err != nil || raw == "" {
		return ""
	}
	if !u.IsAbs() {
		if w.base == nil {
			return ""
		}
		u = w.base.ResolveReference(u)
	}
	switch strings.ToLower(u.Scheme) {
	case "http", "https":
		if u.Host == "" {
			return ""
		}
	case "mailto":
	default:
		return ""
	}
	if s := u.String(); len(s) <= MaxURL {
		return s
	}
	return ""
}

func (w *walker) children(p *html.Node) {
	for n := p.FirstChild; n != nil; {
		next := n.NextSibling
		w.node(p, n)
		n = next
	}
}

func (w *walker) node(p, n *html.Node) {
	switch n.Type {
	case html.TextNode:
		return
	case html.ElementNode:
	default:
		p.RemoveChild(n)
		return
	}
	drop := func(kind, addr string) {
		w.count(kind, addr)
		p.RemoveChild(n)
	}
	if n.Namespace == "svg" || n.Data == "svg" {
		drop("svg", "")
		return
	}
	if n.Namespace == "math" || n.Data == "math" {
		drop("mathml", "")
		return
	}
	switch n.Data {
	case "script":
		drop("script", attr(n, "src"))
		return
	case "style", "template", "title", "input", "button", "select", "textarea", "meta", "link", "noscript":
		p.RemoveChild(n)
		return
	case "iframe", "frame", "embed", "object", "audio", "video":
		kind := "frame"
		addr := attr(n, "src")
		switch n.Data {
		case "embed", "object":
			kind = "object"
			if addr == "" {
				addr = attr(n, "data")
			}
		case "audio", "video":
			kind = "audio-video"
			for c := n.FirstChild; c != nil && addr == ""; c = c.NextSibling {
				if c.Data == "source" {
					addr = attr(c, "src")
				}
			}
		}
		raw := addr
		addr = w.web(addr)
		var show *html.Node
		inLink := within(p, atom.A)
		if kind == "frame" && !inLink {
			show = w.video(addr, attr(n, "title"))
		}
		if show == nil {
			w.count(kind, raw)
			if addr == "" {
				p.RemoveChild(n)
				return
			}
			addr = track(addr)
			show = text(frameName(addr, attr(n, "title")))
			if !inLink {
				show = link(addr, show)
			}
		}
		if p.Data != "p" && !inLink {
			show = el(atom.P, show)
		}
		p.InsertBefore(show, n)
		p.RemoveChild(n)
		return
	case "img":
		w.image(p, n)
		return
	case "form":
		w.count("form", "")
	case "div":
		if c := w.card(p, n); c != nil {
			p.InsertBefore(c, n)
			p.RemoveChild(n)
			return
		}
	}
	w.children(n)
	switch {
	case w.notes[n]:
	case n.DataAtom == atom.A:
		href := w.resolve(attr(n, "href"))
		if href == "" {
			unwrap(p, n)
			return
		}
		// A player this only linked to, before it knew what to do with one.
		says, marked := only(n), attr(n, "data-video") == markVimeo.Val
		alone := p.DataAtom == atom.P && n.PrevSibling == nil && n.NextSibling == nil
		if says == href || says != "" && alone && vimeo(href) != "" {
			title := says
			if says == href || says == frameName(href, "") {
				title = ""
			}
			if v := w.video(href, title); v != nil {
				p.InsertBefore(v, n)
				p.RemoveChild(n)
				return
			}
		}
		n.Attr = []html.Attribute{{Key: "href", Val: track(href)}}
		if marked && says != "" && vimeoPage.MatchString(href) {
			n.Attr = append(n.Attr, markVimeo)
		}
	case allowed[n.DataAtom]:
		n.Attr = nil
	case block[n.DataAtom] && !hasBlock(n) && p.Data != "p":
		n.Data, n.DataAtom, n.Attr = "p", atom.P, nil
		if n.FirstChild == nil {
			p.RemoveChild(n)
		}
	default:
		if n.Data != "form" && !plain[n.DataAtom] && !block[n.DataAtom] {
			name := n.Data
			if len(name) > 40 {
				name = name[:40]
			}
			w.count("element:"+Text(name, 60), "")
		}
		unwrap(p, n)
	}
}

func hasBlock(n *html.Node) bool {
	for c := n.FirstChild; c != nil; c = c.NextSibling {
		switch c.Data {
		case "p", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "dl", "blockquote", "pre", "table", "figure", "hr":
			return true
		}
	}
	return false
}

func unwrapInto(p, n *html.Node) {
	p.AppendChild(n)
	unwrap(p, n)
}

func unwrap(p, n *html.Node) {
	for c := n.FirstChild; c != nil; c = n.FirstChild {
		n.RemoveChild(c)
		p.InsertBefore(c, n)
	}
	p.RemoveChild(n)
}

func (w *walker) image(p, n *html.Node) {
	src := attr(n, "src")
	if src == "" || strings.HasPrefix(src, "data:") { // lazy loaders keep the real address elsewhere
		if d := attr(n, "data-src"); d != "" {
			src = d
		}
	}
	src = upgrade(w.resolve(src))
	small := func(k string) bool { v, err := strconv.Atoi(attr(n, k)); return err == nil && v <= 2 }
	if !strings.HasPrefix(src, "https:") || small("width") || small("height") {
		p.RemoveChild(n)
		return
	}
	attrs := []html.Attribute{{Key: "src", Val: src}}
	for _, k := range []string{"alt", "width", "height"} {
		if v := attr(n, k); v != "" {
			attrs = append(attrs, html.Attribute{Key: k, Val: v})
		}
	}
	n.Attr = attrs
	if w.thumb == "" {
		w.thumb = src
	}
}

func upgrade(s string) string {
	if strings.HasPrefix(s, "http:") {
		return "https:" + s[5:]
	}
	return s
}

func tokenText(s string) string {
	z := html.NewTokenizer(strings.NewReader(s))
	var b strings.Builder
	for {
		switch z.Next() {
		case html.ErrorToken:
			return b.String()
		case html.TextToken:
			b.Write(z.Text())
		default:
			b.WriteByte(' ')
		}
	}
}

// plainText extracts text from already cleaned HTML, without its footnotes.
func plainText(s string) string {
	z := html.NewTokenizer(strings.NewReader(s))
	var b strings.Builder
	skip := "" // the end of what isn't wanted
	for {
		t := z.Next()
		if t == html.ErrorToken {
			return b.String()
		}
		name, attrs := z.TagName()
		if skip != "" {
			if t == html.EndTagToken && string(name) == skip {
				skip = ""
			}
			continue
		}
		switch t {
		case html.TextToken:
			b.Write(z.Raw())
		default:
			if t == html.StartTagToken && attrs && (string(name) == "sup" || string(name) == "aside") { // only footnotes have any
				skip = string(name)
				continue
			}
			switch string(name) {
			case "a", "b", "strong", "i", "em", "s", "del", "sup", "sub", "code":
			default:
				b.WriteByte(' ')
			}
		}
	}
}

// Text cleans a plain-text field: entities decoded once, control and
// direction characters removed, whitespace collapsed, at most max bytes. The
// result may still look like markup, so it must only ever be shown as text.
func Text(s string, max int) string {
	s = html.UnescapeString(strings.ToValidUTF8(s, "\uFFFD"))
	var b strings.Builder
	space := false
	for _, r := range s {
		if unicode.IsSpace(r) {
			space = b.Len() > 0
			continue
		}
		if unicode.IsControl(r) || r >= 0x202a && r <= 0x202e || r >= 0x2066 && r <= 0x2069 {
			continue
		}
		if space {
			b.WriteByte(' ')
			space = false
		}
		b.WriteRune(r)
	}
	s = b.String()
	if len(s) > max {
		for max > 0 && !utf8.RuneStart(s[max]) {
			max--
		}
		s = s[:max]
	}
	return s
}

func cutRunes(s string, n int) string {
	r := []rune(s)
	if len(r) <= n {
		return s
	}
	cut := string(r[:n])
	if i := strings.LastIndexByte(cut, ' '); i > n/2 {
		cut = cut[:i]
	}
	return cut + "…"
}

// URL returns a full http or https address, or "".
func URL(raw, base string) string {
	w := &walker{}
	if u, err := url.Parse(base); err == nil && u.IsAbs() {
		w.base = u
	}
	s := w.resolve(raw)
	if strings.HasPrefix(s, "mailto:") {
		return ""
	}
	return s
}

// ImageURL is URL for images, which are always https.
func ImageURL(raw, base string) string { return upgrade(URL(raw, base)) }

// Site returns only the registered domain of an address, since the rest can
// hold private tokens.
func Site(raw string) string {
	u, err := url.Parse(raw)
	if err != nil || u.Hostname() == "" {
		return ""
	}
	host := strings.ToLower(u.Hostname())
	if _, err := netip.ParseAddr(host); err == nil {
		return ""
	}
	d, err := publicsuffix.EffectiveTLDPlusOne(host)
	if err != nil {
		return ""
	}
	return d
}
