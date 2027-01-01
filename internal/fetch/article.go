package fetch

import (
	"bytes"
	"context"
	"mime"
	"net/http"
	"net/url"
	"slices"
	"strings"

	"codeberg.org/readeck/go-readability/v2"
	"golang.org/x/net/html"
	"golang.org/x/net/html/atom"
	"golang.org/x/net/html/charset"

	"github.com/domnit/yarrmatey/internal/clean"
)

const (
	errNotArticle = Error("not_article")
	errPicture    = Error("picture") // which the app shows by itself
	acceptPages   = "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1"
	// A page with fewer characters than this has a notice or a teaser, not an article.
	leastText = 500
)

// Article is what a page says, without what's around it.
type Article struct {
	Title     string `json:"title,omitempty"`
	Author    string `json:"author,omitempty"`
	Published int64  `json:"published,omitempty"`
	Excerpt   string `json:"excerpt,omitempty"`
	HTML      string `json:"html"`
}

// Read finds the article on the page at an address.
func Read(ctx context.Context, c Getter, addr string) (*Article, error) {
	if m := xPost.FindStringSubmatch(addr); m != nil {
		return readX(ctx, c, m[1], m[2])
	}
	if m := skyPost.FindStringSubmatch(addr); m != nil {
		return readSky(ctx, c, addr, m[1], m[2])
	}
	if m := tootLink.FindStringSubmatch(addr); m != nil {
		if a := readToot(ctx, c, m[1], m[2]); a != nil {
			return a, nil
		}
	}
	res, err := c.Get(ctx, addr, nil)
	if err != nil {
		return nil, err
	}
	if res.Status != http.StatusOK {
		return nil, statusError(res.Status)
	}
	kind := res.Header.Get("Content-Type")
	if t, _, err := mime.ParseMediaType(kind); err == nil && t != "text/html" && t != "application/xhtml+xml" {
		if strings.HasPrefix(t, "image/") {
			return nil, errPicture
		}
		return nil, errNotArticle
	}
	if a := extract(res, kind, false); a != nil {
		return a, nil
	}
	if a := extract(res, kind, true); a != nil {
		return a, nil
	}
	return nil, errNotArticle
}

func extract(res *Response, kind string, hidden bool) *Article {
	r, err := charset.NewReader(bytes.NewReader(res.Body), kind)
	if err != nil {
		return nil
	}
	doc, err := html.Parse(r)
	if err != nil { // nested too deeply to be real
		return nil
	}
	if hidden && !uncover(doc) {
		return nil
	}
	at, err := url.Parse(res.FinalURL)
	if err != nil {
		return nil
	}
	found, err := readability.FromDocument(doc, at)
	if err != nil || found.Node == nil {
		return nil
	}
	var b strings.Builder
	if err := found.RenderHTML(&b); err != nil {
		return nil
	}
	text := clean.HTML(b.String(), res.FinalURL)
	if text.TextLen < leastText {
		return nil
	}
	a := &Article{Title: clean.Text(found.Title(), clean.MaxText), Author: clean.Text(found.Byline(), clean.MaxText), Excerpt: text.Excerpt, HTML: text.HTML}
	if t, err := found.PublishedTime(); err == nil && t.Unix() > 0 {
		a.Published = t.Unix()
	}
	return a
}

// uncover shows what holds a whole article and is hidden. Some sites send it
// like that, for search engines, and have a script draw it again.
func uncover(doc *html.Node) (any bool) {
	for n := range doc.Descendants() {
		if n.DataAtom != atom.Article && n.DataAtom != atom.Main {
			continue
		}
		for p := n; p != nil; p = p.Parent {
			was := len(p.Attr)
			p.Attr = slices.DeleteFunc(p.Attr, func(a html.Attribute) bool { return a.Key == "hidden" || a.Key == "aria-hidden" || a.Key == "style" })
			any = any || len(p.Attr) != was
		}
	}
	return any
}
