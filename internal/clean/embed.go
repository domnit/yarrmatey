package clean

import (
	"encoding/json"
	"net/url"
	"regexp"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"golang.org/x/net/html"
	"golang.org/x/net/html/atom"
)

// Embeds become ordinary quotes, links and pictures, made from what the feed
// itself says. Nothing here asks another site for anything.

const maxQuote = 10 << 10 // of one embedded post's text

var (
	videoID = regexp.MustCompile(`^[A-Za-z0-9_-]{11}$`)
	seconds = regexp.MustCompile(`^[0-9]{1,6}$`)

	vimeoPlayer = regexp.MustCompile(`^/video/([0-9]{1,12})/?$`)
	vimeoHash   = regexp.MustCompile(`^[0-9a-f]{6,20}$`) // what an unlisted video needs
	vimeoPage   = regexp.MustCompile(`^https://vimeo\.com/[0-9]{1,12}(/[0-9a-f]{6,20})?$`)
)

// watch returns the page and the picture of the one video a YouTube player
// address shows, or nothing.
func watch(addr string) (page, picture string) {
	u, err := url.Parse(addr)
	if err != nil {
		return
	}
	switch strings.TrimPrefix(strings.ToLower(u.Host), "www.") {
	case "youtube.com", "m.youtube.com", "youtube-nocookie.com":
	default:
		return
	}
	id, ok := strings.CutPrefix(strings.TrimSuffix(u.Path, "/"), "/embed/")
	if !ok || !videoID.MatchString(id) || id == "videoseries" || id == "live_stream" { // those are lists and channels
		return
	}
	page = "https://www.youtube.com/watch?v=" + id
	if s := u.Query().Get("start"); seconds.MatchString(s) && strings.Trim(s, "0") != "" {
		page += "&t=" + s + "s"
	}
	return page, "https://i.ytimg.com/vi/" + id + "/hqdefault.jpg"
}

// vimeo returns the page of the video a Vimeo player address shows, or nothing.
func vimeo(addr string) string {
	u, err := url.Parse(addr)
	if err != nil || strings.ToLower(u.Host) != "player.vimeo.com" {
		return ""
	}
	m := vimeoPlayer.FindStringSubmatch(u.Path)
	if m == nil {
		return ""
	}
	page := "https://vimeo.com/" + m[1]
	if h := u.Query().Get("h"); vimeoHash.MatchString(h) {
		page += "/" + h
	}
	return page
}

// track returns the page of what a SoundCloud player address plays, or the
// address itself if it doesn't say.
func track(addr string) string {
	u, err := url.Parse(addr)
	if err != nil || strings.ToLower(u.Host) != "w.soundcloud.com" || strings.TrimSuffix(u.Path, "/") != "/player" {
		return addr
	}
	t, err := url.Parse(u.Query().Get("url"))
	if err != nil || t.Scheme != "https" && t.Scheme != "http" || len(t.Path) < 2 {
		return addr
	}
	if h := strings.ToLower(t.Host); h != "soundcloud.com" && h != "www.soundcloud.com" && h != "m.soundcloud.com" {
		return addr
	}
	return "https://soundcloud.com" + t.EscapedPath()
}

// only returns the text that's all a link says, or nothing.
func only(a *html.Node) string {
	if t := a.FirstChild; t != nil && t == a.LastChild && t.Type == html.TextNode {
		return t.Data
	}
	return ""
}

// video returns a link to its page that web/src/ui/video.ts recognizes and can
// play in place. YouTube's is around a picture. Vimeo gives no picture's
// address, so its link is marked instead.
func (w *walker) video(addr, title string) *html.Node {
	if page := vimeo(addr); page != "" {
		if title = Text(title, MaxText); title == "" {
			title = "Vimeo video"
		}
		a := link(page, text(title))
		a.Attr = append(a.Attr, markVimeo)
		return a
	}
	page, picture := watch(addr)
	if page == "" {
		return nil
	}
	if title = Text(title, MaxText); title == "" {
		title = "YouTube video"
	}
	img := el(atom.Img)
	img.Attr = []html.Attribute{{Key: "src", Val: picture}, {Key: "alt", Val: title}}
	a := link(page, img)
	w.image(a, img)
	return a
}

// frameName is what to call something that can only be linked to.
func frameName(addr, title string) string {
	if t := Text(title, MaxText); t != "" {
		return t
	}
	if u, err := url.Parse(addr); err == nil && u.Hostname() != "" {
		return strings.TrimPrefix(u.Hostname(), "www.")
	}
	return addr
}

var markVimeo = html.Attribute{Key: "data-video", Val: "vimeo"}

type tweet struct {
	URL      string `json:"url"`
	Text     string `json:"full_text"`
	Username string `json:"username"`
	Name     string `json:"name"`
	Date     string `json:"date"`
	Video    string `json:"video_url"`
	Photos   []struct {
		URL string `json:"img_url"`
	} `json:"photos"`
	Quoted *tweet `json:"quoted_tweet"`
}

type post struct {
	URL       string `json:"canonical_url"`
	OldURL    string `json:"url"`
	Title     string `json:"title"`
	Text      string `json:"caption"`
	OldText   string `json:"truncated_body_text"`
	Name      string `json:"publication_name"`
	Published string `json:"post_date"`
	OldDate   string `json:"date"`
}

// card makes a quote of a tweet or a post that Substack sent as data, or
// returns nil if this isn't one.
func (w *walker) card(p, n *html.Node) *html.Node {
	data := attr(n, "data-attrs")
	if data == "" || within(p, atom.A) {
		return nil
	}
	for _, class := range strings.Fields(attr(n, "class")) {
		switch class {
		case "twitter-embed":
			var t tweet
			if json.Unmarshal([]byte(data), &t) != nil {
				return nil
			}
			if t.URL = w.web(t.URL); t.URL == "" {
				return nil
			}
			return w.tweet(&t, true)
		case "digest-post-embed", "embedded-post-wrap":
			var p post
			if json.Unmarshal([]byte(data), &p) != nil {
				return nil
			}
			return w.post(&p)
		}
	}
	return nil
}

func (w *walker) tweet(t *tweet, quoting bool) *html.Node {
	name, user := Text(t.Name, MaxText), Text(t.Username, MaxText)
	if user != "" {
		user = "@" + user
	}
	if name == "" {
		name, user = user, ""
	}
	said := paragraphs(t.Text)
	if name == "" || len(said) == 0 && len(t.Photos) == 0 {
		return nil
	}
	q := el(atom.Blockquote, heading(name, t.URL, user, day(t.Date)))
	for _, p := range said {
		q.AppendChild(p)
	}
	for i, p := range t.Photos {
		src := ImageURL(p.URL, "")
		if src == "" || i == 4 {
			break
		}
		img := el(atom.Img)
		img.Attr = []html.Attribute{{Key: "src", Val: src}}
		in := el(atom.P, img)
		if t.Video != "" && t.URL != "" { // it only plays there
			in.RemoveChild(img)
			in.AppendChild(link(t.URL, img))
		}
		w.image(img.Parent, img)
		q.AppendChild(in)
	}
	if quoting && t.Quoted != nil {
		t.Quoted.URL = w.web(t.Quoted.URL)
		if inner := w.tweet(t.Quoted, false); inner != nil {
			q.AppendChild(inner)
		}
	}
	return q
}

func (w *walker) post(p *post) *html.Node {
	addr, title := w.web(first(p.URL, p.OldURL)), Text(p.Title, MaxText)
	if addr == "" || title == "" {
		return nil
	}
	q := el(atom.Blockquote, heading(title, addr, ""))
	if by := join(Text(p.Name, MaxText), day(first(p.Published, p.OldDate))); by != "" {
		q.AppendChild(el(atom.P, text(by)))
	}
	for _, t := range paragraphs(first(p.Text, p.OldText)) {
		q.AppendChild(t)
	}
	return q
}

// web resolves an address that has to be a page.
func (w *walker) web(raw string) string {
	if s := w.resolve(raw); !strings.HasPrefix(s, "mailto:") {
		return s
	}
	return ""
}

func heading(name, addr, user string, more ...string) *html.Node { // the name opens the original
	who := el(atom.Strong, text(name))
	if addr != "" {
		who = link(addr, who)
	}
	p := el(atom.P, who)
	if rest := join(append([]string{user}, more...)...); rest != "" {
		if user == "" {
			rest = "· " + rest
		}
		p.AppendChild(text(" " + rest))
	}
	return p
}

// paragraphs splits plain text as it was written. Substack cuts what it sends
// at 280 characters without saying so.
func paragraphs(s string) (out []*html.Node) {
	if len(s) > maxQuote {
		s = strings.ToValidUTF8(s[:maxQuote], "")
	}
	s = strings.TrimSpace(s)
	last, _ := utf8.DecodeLastRuneInString(s)
	if utf8.RuneCountInString(s) >= 250 && (unicode.IsLetter(last) || unicode.IsDigit(last) || last == ',') {
		s += "…"
	}
	var p *html.Node
	for _, line := range strings.Split(s, "\n") {
		if line = Text(line, maxQuote); line == "" {
			p = nil
			continue
		}
		if p == nil {
			p = el(atom.P)
			out = append(out, p)
		} else {
			p.AppendChild(el(atom.Br))
		}
		p.AppendChild(text(line))
	}
	return out
}

func day(s string) string {
	t, err := time.Parse(time.RFC3339, s)
	if err != nil {
		return ""
	}
	return t.Format("Jan 2, 2006")
}

func first(a, b string) string {
	if a != "" {
		return a
	}
	return b
}

func join(parts ...string) string {
	var some []string
	for _, p := range parts {
		if p != "" {
			some = append(some, p)
		}
	}
	return strings.Join(some, " · ")
}

func el(a atom.Atom, children ...*html.Node) *html.Node {
	n := &html.Node{Type: html.ElementNode, Data: a.String(), DataAtom: a}
	for _, c := range children {
		n.AppendChild(c)
	}
	return n
}

func text(s string) *html.Node { return &html.Node{Type: html.TextNode, Data: s} }

func link(addr string, child *html.Node) *html.Node {
	a := el(atom.A, child)
	a.Attr = []html.Attribute{{Key: "href", Val: addr}}
	return a
}

// within says whether n is a, or is inside one.
func within(n *html.Node, a atom.Atom) bool {
	for ; n != nil; n = n.Parent {
		if n.DataAtom == a {
			return true
		}
	}
	return false
}
