// Package speak reads posts aloud. The voice is a program of its own, which
// scripts/deploy puts beside the app; without it, there's nothing to listen to.
package speak

import (
	"net/url"
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"

	"golang.org/x/net/html"
	"golang.org/x/net/html/atom"
)

const (
	first   = 120  // characters in the first piece, so that something plays soon
	longest = 4000 // in any piece; each is about twice the one before
)

// The voice rests after every full stop, so those that end nothing go.
var (
	short    = regexp.MustCompile(`\b(Mr|Mrs|Ms|Dr|Prof|St|Mt|Gen|Sen|Rep|Gov|Lt|Col|Sgt|Capt|Rev|vs)\.( )|\b(No)\.( \d)`)
	initials = regexp.MustCompile(`\b[A-Z]\.(?: ?[A-Z]\.)+`) // one alone may end a sentence
	latin    = strings.NewReplacer("i.e.,", "that is,", "i.e.", "that is,", "e.g.,", "for example,", "e.g.", "for example,")
)

var address = regexp.MustCompile(`https?://[^\s<>"]+`)

// Text is what to say of a cleaned post, a line for each paragraph. Pictures,
// code and footnotes are for the eyes.
func Text(post string) string {
	body := &html.Node{Type: html.ElementNode, Data: "body", DataAtom: atom.Body}
	nodes, err := html.ParseFragment(strings.NewReader(post), body)
	if err != nil {
		return ""
	}
	r := &reader{}
	for _, n := range nodes {
		r.read(n)
	}
	r.end()
	return strings.Join(r.lines, "\n")
}

type reader struct {
	lines []string
	now   strings.Builder
}

func (r *reader) read(n *html.Node) {
	if n.Type == html.TextNode {
		r.now.WriteString(n.Data)
		return
	}
	if n.Type != html.ElementNode {
		return
	}
	block := true
	switch n.DataAtom {
	case atom.Pre, atom.Img, atom.Aside, atom.Figcaption, atom.Video, atom.Audio:
		return
	case atom.Sup:
		for _, a := range n.Attr {
			if a.Key == "data-note" {
				return
			}
		}
		block = false
	case atom.Blockquote:
		r.end()
		at := len(r.lines)
		r.inside(n)
		if r.end(); len(r.lines) > at {
			r.lines[at] = "Quote. " + r.lines[at]
			r.lines = append(r.lines, "End quote.")
		}
		return
	case atom.Td, atom.Th:
		r.inside(n)
		r.now.WriteString(", ")
		return
	case atom.P, atom.Div, atom.H1, atom.H2, atom.H3, atom.H4, atom.H5, atom.H6, atom.Ul, atom.Ol, atom.Li, atom.Dl, atom.Dt, atom.Dd,
		atom.Br, atom.Hr, atom.Figure, atom.Table, atom.Tr, atom.Caption, atom.Details, atom.Summary:
	default:
		block = false
	}
	if block {
		r.end()
	}
	r.inside(n)
	if block {
		r.end()
	}
}

func (r *reader) inside(n *html.Node) {
	for c := n.FirstChild; c != nil; c = c.NextSibling {
		r.read(c)
	}
}

// end closes a paragraph. One without a full stop gets one, so that the voice
// rests after a heading or a list's items.
func (r *reader) end() {
	s := r.now.String()
	r.now.Reset()
	s = address.ReplaceAllStringFunc(s, func(a string) string {
		if u, err := url.Parse(a); err == nil && u.Hostname() != "" {
			return strings.TrimPrefix(u.Hostname(), "www.") // nobody wants to hear the rest
		}
		return ""
	})
	s = strings.Map(func(c rune) rune {
		switch {
		case unicode.IsSpace(c):
			return ' '
		case unicode.IsControl(c), unicode.Is(unicode.Cf, c), unicode.Is(unicode.Variation_Selector, c), unicode.Is(unicode.So, c) && c != '°':
			return -1 // emoji would be read out by name
		}
		return c
	}, strings.ToValidUTF8(s, ""))
	s = strings.TrimRight(strings.Join(strings.Fields(s), " "), ", ")
	s = short.ReplaceAllString(latin.Replace(s), "$1$2$3$4")
	s = initials.ReplaceAllStringFunc(s, func(i string) string {
		return strings.Join(strings.Fields(strings.ReplaceAll(i, ".", " ")), " ")
	})
	if strings.IndexFunc(s, func(c rune) bool { return unicode.IsLetter(c) || unicode.IsNumber(c) }) < 0 {
		return
	}
	if last, _ := utf8.DecodeLastRuneInString(strings.TrimRight(s, `"'”’)]»`)); !strings.ContainsRune(".!?…:;", last) {
		s += "."
	}
	r.lines = append(r.lines, s)
}

// pieces cuts a text where the voice would rest anyway: after a paragraph, or
// in one too long for that, after a sentence.
func pieces(text string) []string {
	var out []string
	size, now := first, ""
	add := func(s, sep string) {
		if now != "" && len(now)+len(s) > longest {
			out, now = append(out, now), ""
		}
		if now != "" {
			now += sep
		}
		now += s
		if len(now) >= size {
			out, now = append(out, now), ""
			size = min(size*2, longest)
		}
	}
	for line := range strings.Lines(text) {
		line = strings.TrimSuffix(line, "\n")
		sep := "\n"
		if len(now)+len(line) <= size*2 {
			add(line, sep)
			continue
		}
		for _, s := range sentences(line) {
			add(s, sep)
			sep = " "
		}
	}
	if now != "" {
		out = append(out, now)
	}
	return out
}

var stop = regexp.MustCompile(`[.!?…]["'”’)\]]*\s+`)

// sentences cuts a paragraph, roughly: being wrong costs only a short rest.
func sentences(s string) []string {
	var out []string
	cut := func(s string) {
		for len(s) > longest { // no full stop for pages
			at := strings.LastIndexByte(s[:longest], ' ')
			if at <= 0 {
				for at = longest; !utf8.RuneStart(s[at]); at-- {
				}
			}
			out = append(out, s[:at])
			s = strings.TrimSpace(s[at:])
		}
		if s != "" {
			out = append(out, s)
		}
	}
	from := 0
	for _, m := range stop.FindAllStringIndex(s, -1) {
		if m[1]-from >= 20 { // not after "Dr." or an initial at the start
			cut(strings.TrimSpace(s[from:m[1]]))
			from = m[1]
		}
	}
	cut(s[from:])
	return out
}
