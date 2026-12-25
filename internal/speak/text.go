// Package speak reads posts aloud. The voice is a program of its own, which
// scripts/deploy puts beside the app; without it, there's nothing to listen to.
package speak

import (
	"net/url"
	"regexp"
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"

	"golang.org/x/net/html"
	"golang.org/x/net/html/atom"
)

const (
	first   = 120  // characters in the first piece, so that something plays soon
	longest = 4000 // in any piece; each is about twice the one before
	limit   = 1000 // in what counts as a sentence, for lists of words without end
)

// A sentence as the post has it, and as it's said. What's only said, such as
// "Quote.", isn't in the post.
type sentence struct {
	shown, said string
	ends        bool // a paragraph
}

// The voice rests after every full stop, so those that end nothing go.
var (
	short    = `\b(?:Mr|Mrs|Ms|Dr|Prof|St|Mt|Gen|Sen|Rep|Gov|Lt|Col|Sgt|Capt|Rev|vs)\. |\bNo\. \d`
	initials = `\b[A-Z]\.(?: ?[A-Z]\.)+` // one alone may end a sentence
	latin    = `\b(?:i\.e|e\.g)\.,?`
	within   = regexp.MustCompile(short + "|" + initials + "|" + latin)

	stop    = regexp.MustCompile(`[.!?…]+["'”’)\]»]*\s+`)
	address = regexp.MustCompile(`https?://[^\s<>"]+`)
)

const closers = `"'”’)]»`

// between is where a table's cells meet. It's said as a comma, but isn't there.
const between = "\x00"

// Sentences is what to say of a cleaned post. Pictures, code and footnotes are
// for the eyes.
func sentences(post string) []sentence {
	body := &html.Node{Type: html.ElementNode, Data: "body", DataAtom: atom.Body}
	nodes, err := html.ParseFragment(strings.NewReader(post), body)
	if err != nil {
		return nil
	}
	r := &reader{}
	for _, n := range nodes {
		r.read(n)
	}
	r.end()
	return r.all
}

// Anything reports whether there's something to say of a cleaned post.
func Anything(post string) bool { return len(sentences(post)) > 0 }

type reader struct {
	all []sentence
	now strings.Builder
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
		at := len(r.all)
		r.inside(n)
		if r.end(); len(r.all) > at {
			r.all = slices.Insert(r.all, at, sentence{said: "Quote."})
			r.all = append(r.all, sentence{said: "End quote.", ends: true})
		}
		return
	case atom.Td, atom.Th:
		r.inside(n)
		r.now.WriteString(between)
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

// end closes a paragraph.
func (r *reader) end() {
	s := strings.ReplaceAll(strings.ToValidUTF8(r.now.String(), ""), "\n", " ")
	r.now.Reset()
	at := len(r.all)
	for _, shown := range split(strings.Join(strings.Fields(s), " ")) {
		if said := say(shown); said != "" {
			r.all = append(r.all, sentence{shown: strings.ReplaceAll(shown, between, ""), said: said})
		}
	}
	if len(r.all) > at {
		r.all[len(r.all)-1].ends = true
	}
}

// split cuts a paragraph where the engine will, so that it can say how long each
// sentence took: at every "!" and "?", and at a full stop unless what's after it
// starts small.
func split(s string) []string {
	var out []string
	cut := func(s string) {
		for len(s) > limit {
			at := strings.LastIndexByte(s[:limit], ' ')
			if at <= 0 {
				for at = limit; !utf8.RuneStart(s[at]); at-- {
				}
			}
			out = append(out, s[:at])
			s = strings.TrimSpace(s[at:])
		}
		if s != "" {
			out = append(out, s)
		}
	}
	not := within.FindAllStringIndex(s, -1)
	from := 0
	for _, m := range stop.FindAllStringIndex(s, -1) {
		if slices.ContainsFunc(not, func(n []int) bool { return n[0] <= m[0] && m[0] < n[1] }) {
			continue
		}
		next, _ := utf8.DecodeRuneInString(strings.TrimLeft(s[m[1]:], `"'“‘([«`))
		if unicode.IsLower(next) && !strings.ContainsAny(s[m[0]:m[1]], "!?") {
			continue
		}
		cut(strings.TrimSpace(s[from:m[1]]))
		from = m[1]
	}
	cut(s[from:])
	return out
}

// say is how a sentence is said, or nothing if it has no words. It always ends
// the way the engine takes for an end.
func say(s string) string {
	s = strings.ReplaceAll(s, between, ", ")
	s = address.ReplaceAllStringFunc(s, func(a string) string {
		if u, err := url.Parse(a); err == nil && u.Hostname() != "" {
			return strings.TrimPrefix(u.Hostname(), "www.") // nobody wants to hear the rest
		}
		return ""
	})
	s = strings.Map(func(c rune) rune {
		if unicode.IsControl(c) || unicode.Is(unicode.Cf, c) || unicode.Is(unicode.Variation_Selector, c) || unicode.Is(unicode.So, c) && c != '°' {
			return -1 // emoji would be read out by name
		}
		return c
	}, s)
	s = within.ReplaceAllStringFunc(s, func(a string) string {
		switch {
		case strings.HasPrefix(a, "i.e"):
			return "that is,"
		case strings.HasPrefix(a, "e.g"):
			return "for example,"
		case strings.Count(a, ".") > 1:
			return strings.Join(strings.Fields(strings.ReplaceAll(a, ".", " ")), " ")
		}
		return strings.Replace(a, ".", "", 1)
	})
	s = strings.TrimRight(strings.Join(strings.Fields(s), " "), ",:;… ")
	if strings.IndexFunc(s, func(c rune) bool { return unicode.IsLetter(c) || unicode.IsNumber(c) }) < 0 {
		return ""
	}
	if last, _ := utf8.DecodeLastRuneInString(strings.TrimRight(s, closers)); !strings.ContainsRune(".!?", last) {
		s += "."
	}
	return s
}

// pieces shares out the sentences, cutting after a paragraph unless that's far
// off.
func pieces(all []sentence) [][]sentence {
	var out [][]sentence
	size, from, n := first, 0, 0
	for i, s := range all {
		n += len(s.said) + 1
		full := n >= size && (s.ends || n >= size*2)
		if i < len(all)-1 && !full && n+len(all[i+1].said) < longest {
			continue
		}
		out = append(out, all[from:i+1])
		from, n, size = i+1, 0, min(size*2, longest)
	}
	return out
}

// text is what the engine gets.
func text(piece []sentence) string {
	var b strings.Builder
	for i, s := range piece {
		if i > 0 {
			b.WriteByte(map[bool]byte{true: '\n', false: ' '}[piece[i-1].ends])
		}
		b.WriteString(s.said)
	}
	return b.String()
}
