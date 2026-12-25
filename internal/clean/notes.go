package clean

import (
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"unicode"

	"golang.org/x/net/html"
	"golang.org/x/net/html/atom"
)

// Footnotes come in many shapes, but in all of them a number links to a note
// that links back to it. Each becomes <sup data-note="1">, with its note in an
// <aside data-note="1"> after everything else, where web/src/ui/Html.tsx finds
// it. Without that, notes would read as a pile of paragraphs at the end.

const maxNotes = 999

var (
	noteLabel  = regexp.MustCompile(`^(\d{1,3}|[*†‡§¶]{1,4}|[a-zA-Z]|[ivx]{1,5})$`)
	noteNumber = regexp.MustCompile(`^[1-9]\d{0,2}$`)
	noteTitle  = regexp.MustCompile(`(?i)^(foot|end)?notes?:?$`)
	// Substack's names say what they are, even where only the links are left.
	substackRef  = regexp.MustCompile(`^footnote-(\d+)$`)
	substackBack = regexp.MustCompile(`^footnote-anchor-(\d+)$`)
)

type note struct {
	target *html.Node // what the number links to
	marks  []*html.Node
	aside  *html.Node
}

type finder struct {
	w        *walker
	at, end  map[*html.Node]int // where each element is, and the last one in it
	ids      map[string]*html.Node
	links    []*html.Node // those to a part of the post, in order
	fragment map[*html.Node]string
	notes    map[*html.Node]*note
	holds    map[*html.Node]bool // has a note somewhere in it
	marks    map[*html.Node]bool // links that are a note's number
	not      map[*html.Node]bool // links back, but isn't a note
}

// footnotes marks the numbers in a post that isn't clean yet, and returns the
// notes, which it takes out.
func (w *walker) footnotes(body *html.Node) *html.Node {
	f := &finder{w: w, at: map[*html.Node]int{}, end: map[*html.Node]int{}, ids: map[string]*html.Node{}, fragment: map[*html.Node]string{}, notes: map[*html.Node]*note{}, holds: map[*html.Node]bool{}, marks: map[*html.Node]bool{}, not: map[*html.Node]bool{}}
	ours, asides := map[string][]*html.Node{}, map[string]*html.Node{} // as this left them before
	n := 0
	var walk func(*html.Node)
	walk = func(e *html.Node) {
		for c := e.FirstChild; c != nil; c = c.NextSibling {
			if c.Type != html.ElementNode {
				continue
			}
			n++
			f.at[c] = n
			if k := attr(c, "data-note"); noteNumber.MatchString(k) {
				if t := c.FirstChild; c.DataAtom == atom.Sup && t != nil && t.Type == html.TextNode && t == c.LastChild {
					ours[k] = append(ours[k], c)
				} else if c.DataAtom == atom.Aside && e == body && asides[k] == nil {
					asides[k] = c
				}
			}
			f.see(c)
			walk(c)
			f.end[c] = n
		}
	}
	walk(body)
	f.infer()

	var found []*note
	var paid []*html.Node // their notes are only for subscribers
	for k, a := range asides {
		if marks := ours[k]; marks != nil {
			body.RemoveChild(a)
			found = append(found, &note{marks: marks, aside: a})
		}
	}
	for _, a := range f.links {
		if !noteLabel.MatchString(label(a)) {
			continue
		}
		t := f.ids[f.fragment[a]]
		if t == nil {
			if substackRef.MatchString(f.fragment[a]) {
				paid = append(paid, a)
			}
			continue
		}
		x := f.notes[t]
		if x == nil && len(found) < maxNotes && f.isNote(a, t) {
			x = &note{target: t}
			f.notes[t] = x
			for p := t.Parent; p != nil; p = p.Parent {
				f.holds[p] = true
			}
			found = append(found, x)
		}
		if x != nil && f.at[a] < f.at[t] {
			x.marks = append(x.marks, a)
			f.marks[a] = true
		}
	}
	slices.SortFunc(found, func(a, b *note) int { return f.at[a.marks[0]] - f.at[b.marks[0]] })
	var left []*html.Node
	for _, x := range found {
		if x.aside == nil {
			left = append(left, f.take(x))
		}
	}
	for _, at := range left {
		tidy(body, at)
	}
	out := el(atom.Div)
	for i, x := range found {
		number := []html.Attribute{{Key: "data-note", Val: strconv.Itoa(i + 1)}}
		for _, m := range x.marks {
			if m.DataAtom == atom.A {
				m = mark(m)
			}
			m.Attr, w.notes[m] = number, true
		}
		x.aside.Attr, w.notes[x.aside] = number, true
		out.AppendChild(x.aside)
	}
	for _, a := range paid {
		mark(a)
	}
	return out
}

func (f *finder) see(n *html.Node) {
	name := func(id string) {
		if id != "" && f.ids[id] == nil {
			f.ids[id] = n
		}
	}
	name(attr(n, "id"))
	if n.DataAtom != atom.A {
		return
	}
	name(attr(n, "name"))
	href := strings.TrimSpace(attr(n, "href"))
	u, err := url.Parse(href)
	if err != nil || u.Fragment == "" {
		return
	}
	if !strings.HasPrefix(href, "#") {
		if f.w.base == nil {
			return
		}
		to, here := *f.w.base.ResolveReference(u), *f.w.base
		to.Fragment, to.RawFragment, here.Fragment, here.RawFragment = "", "", "", ""
		if to.String() != here.String() {
			return
		}
	}
	f.links = append(f.links, n)
	f.fragment[n] = u.Fragment
}

// infer names what Substack's links are the other end of, in posts that were
// cleaned before anything here looked for footnotes.
func (f *finder) infer() {
	for _, a := range f.links {
		id := ""
		if m := substackRef.FindStringSubmatch(f.fragment[a]); m != nil {
			id = "footnote-anchor-" + m[1]
		} else if m := substackBack.FindStringSubmatch(f.fragment[a]); m != nil {
			id = "footnote-" + m[1]
		}
		if id != "" && f.ids[id] == nil {
			f.ids[id] = a
		}
	}
}

func (f *finder) contains(a, b *html.Node) bool { return f.at[a] <= f.at[b] && f.at[b] <= f.end[a] }

// inside lists the links in part of the post.
func (f *finder) inside(n *html.Node) []*html.Node {
	if n.Type != html.ElementNode {
		return nil
	}
	i, _ := slices.BinarySearchFunc(f.links, f.at[n], func(a *html.Node, at int) int { return f.at[a] - at })
	j := i
	for j < len(f.links) && f.at[f.links[j]] <= f.end[n] {
		j++
	}
	return f.links[i:j]
}

// isNote reports whether t, further down, links back to a and says something.
func (f *finder) isNote(a, t *html.Node) bool {
	if f.at[t] < f.at[a] || f.contains(t, a) || f.holds[t] || f.not[t] {
		return false
	}
	for p := t.Parent; p != nil; p = p.Parent {
		if f.notes[p] != nil {
			return false
		}
	}
	back := false
	for _, b := range f.inside(t) {
		r := f.ids[f.fragment[b]]
		back = back || r != nil && f.contains(r, a) && !f.contains(r, t)
	}
	if !back {
		return false
	}
	f.not[t] = hasHeading(t) || !f.says(t)
	return !f.not[t]
}

// says reports whether there's more to a note than its links back.
func (f *finder) says(t *html.Node) bool {
	left := func(n *html.Node) bool {
		said := textOf(n)
		for _, b := range f.inside(n) {
			said = strings.Replace(said, textOf(b), "", 1)
		}
		return strings.TrimSpace(said) != ""
	}
	if t.DataAtom != atom.A {
		return left(t)
	}
	for n := lead(t).NextSibling; n != nil && f.notes[n] == nil && !f.holds[n]; n = n.NextSibling {
		if left(n) {
			return true
		}
	}
	return false
}

// lead is what a note's own number is wrapped in, if it's only that.
func lead(a *html.Node) *html.Node {
	for a.Parent != nil && plainInline(a.Parent) {
		for c := a.Parent.FirstChild; c != nil; c = c.NextSibling {
			if c != a && !empty(c) {
				return a
			}
		}
		a = a.Parent
	}
	return a
}

func plainInline(n *html.Node) bool {
	switch n.DataAtom {
	case atom.Sup, atom.Span, atom.B, atom.Strong, atom.Em, atom.I, atom.Small:
		return true
	}
	return false
}

// take moves a note out of the post. What it returns is left in its place.
func (f *finder) take(x *note) *html.Node {
	t := x.target
	x.aside = el(atom.Aside)
	place := &html.Node{Type: html.CommentNode}
	cut := " \t\n"
	var backs []*html.Node
	if t.DataAtom == atom.A { // only its number, which the note comes after
		t = lead(t)
		t.Parent.InsertBefore(place, t)
		for n := t.NextSibling; n != nil && f.notes[n] == nil && !f.holds[n]; n = t.NextSibling {
			for _, b := range f.inside(n) {
				backs = append(backs, b)
			}
			n.Parent.RemoveChild(n)
			x.aside.AppendChild(n)
		}
		cut = " \t\n.:)]"
	} else {
		backs = f.inside(t)
		t.Parent.InsertBefore(place, t)
		for n := t.FirstChild; n != nil; n = t.FirstChild {
			t.RemoveChild(n)
			x.aside.AppendChild(n)
		}
	}
	t.Parent.RemoveChild(t)
	for _, b := range backs {
		r := f.ids[f.fragment[b]]
		if r == nil || f.at[r] > f.at[x.target] || b.Parent == nil || f.marks[b] {
			continue
		}
		if strings.ContainsFunc(textOf(b), unicode.IsLetter) && !slices.ContainsFunc(x.marks, func(m *html.Node) bool { return f.contains(r, m) }) {
			continue
		}
		for b.Parent != x.aside && b.Parent.FirstChild == b && b.Parent.LastChild == b {
			b = b.Parent
		}
		b.Parent.RemoveChild(b)
	}
	trim(x.aside, cut)
	return place
}

// trim drops the space, and whatever is empty, around what a note says.
func trim(n *html.Node, cut string) {
	for c := n.FirstChild; c != nil && empty(c); c = n.FirstChild {
		n.RemoveChild(c)
	}
	for c := n.LastChild; c != nil; c = c.LastChild {
		for c != nil && empty(c) {
			p := c.PrevSibling
			c.Parent.RemoveChild(c)
			c = p
		}
		if c == nil {
			break
		}
		if c.Type == html.TextNode {
			c.Data = strings.TrimRightFunc(c.Data, unicode.IsSpace)
		}
	}
	if c := n.FirstChild; c != nil && c.Type == html.TextNode {
		c.Data = strings.TrimLeft(c.Data, cut)
	}
}

// tidy removes what's left around the notes: the list they were in, and the
// line or title over it.
func tidy(body, at *html.Node) {
	if at.Parent == nil {
		return
	}
	for p := at.Parent; p != body && p.Parent != nil; p = at.Parent {
		for c := p.FirstChild; c != nil; c = c.NextSibling {
			if !empty(c) && c.DataAtom != atom.Hr && !isTitle(c) {
				return
			}
		}
		at = p
	}
	last := true
	for c := at.NextSibling; c != nil; c = c.NextSibling {
		last = last && empty(c)
	}
	for c := at.PrevSibling; c != nil; {
		p := c.PrevSibling
		if isTitle(c) || last && c.DataAtom == atom.Hr {
			c.Parent.RemoveChild(c)
		} else if !empty(c) {
			break
		}
		c = p
	}
	at.Parent.RemoveChild(at)
}

func isTitle(n *html.Node) bool {
	return n.Type == html.ElementNode && noteTitle.MatchString(strings.TrimSpace(textOf(n)))
}

// empty reports whether there's nothing to see in it.
func empty(n *html.Node) bool {
	switch n.Type {
	case html.TextNode:
		return strings.TrimSpace(n.Data) == ""
	case html.ElementNode:
	default:
		return true
	}
	switch n.DataAtom {
	case atom.Img, atom.Hr, atom.Iframe, atom.Video, atom.Audio, atom.Embed, atom.Object:
		return false
	}
	for c := n.FirstChild; c != nil; c = c.NextSibling {
		if !empty(c) {
			return false
		}
	}
	return attr(n, "data-attrs") == "" // a card, which is made from what's there
}

func hasHeading(n *html.Node) bool {
	switch n.DataAtom {
	case atom.H1, atom.H2, atom.H3, atom.H4, atom.H5, atom.H6:
		return true
	}
	for c := n.FirstChild; c != nil; c = c.NextSibling {
		if hasHeading(c) {
			return true
		}
	}
	return false
}

func textOf(n *html.Node) string {
	if n.Type == html.TextNode {
		return n.Data
	}
	var b strings.Builder
	for c := n.FirstChild; c != nil; c = c.NextSibling {
		b.WriteString(textOf(c))
	}
	return b.String()
}

func label(a *html.Node) string { return strings.Trim(Text(textOf(a), 100), "[]() ") }

// mark puts a raised number where a link was, whether that was raised or not.
func mark(a *html.Node) *html.Node {
	sup, p := el(atom.Sup, text(label(a))), a.Parent
	p.InsertBefore(sup, a)
	p.RemoveChild(a)
	if p.DataAtom == atom.Sup && p.Parent != nil {
		unwrap(p.Parent, p)
	}
	return sup
}
