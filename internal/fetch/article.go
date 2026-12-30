package fetch

import (
	"bytes"
	"context"
	"mime"
	"net/http"
	"net/url"
	"strings"

	"codeberg.org/readeck/go-readability/v2"
	"golang.org/x/net/html"
	"golang.org/x/net/html/charset"

	"github.com/domnit/yarrmatey/internal/clean"
)

const (
	errNotArticle = Error("not_article")
	acceptPages   = "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1"
	// A page with fewer characters than this has a notice or a teaser, not an article.
	leastText = 500
)

// Article is what a page says, without what's around it.
type Article struct {
	Title     string `json:"title,omitempty"`
	Author    string `json:"author,omitempty"`
	Published int64  `json:"published,omitempty"`
	HTML      string `json:"html"`
}

// Read finds the article on the page at an address. Nothing of it is kept.
func Read(ctx context.Context, c Getter, addr string) (*Article, error) {
	res, err := c.Get(ctx, addr, nil)
	if err != nil {
		return nil, err
	}
	if res.Status != http.StatusOK {
		return nil, statusError(res.Status)
	}
	kind := res.Header.Get("Content-Type")
	if t, _, err := mime.ParseMediaType(kind); err == nil && t != "text/html" && t != "application/xhtml+xml" {
		return nil, errNotArticle
	}
	r, err := charset.NewReader(bytes.NewReader(res.Body), kind)
	if err != nil {
		return nil, errNotArticle
	}
	doc, err := html.Parse(r)
	if err != nil { // nested too deeply to be real
		return nil, errNotArticle
	}
	at, err := url.Parse(res.FinalURL)
	if err != nil {
		return nil, errNotArticle
	}
	found, err := readability.FromDocument(doc, at)
	if err != nil || found.Node == nil {
		return nil, errNotArticle
	}
	var b strings.Builder
	if err := found.RenderHTML(&b); err != nil {
		return nil, errNotArticle
	}
	text := clean.HTML(b.String(), res.FinalURL)
	if text.TextLen < leastText {
		return nil, errNotArticle
	}
	a := &Article{Title: clean.Text(found.Title(), clean.MaxText), Author: clean.Text(found.Byline(), clean.MaxText), HTML: text.HTML}
	if t, err := found.PublishedTime(); err == nil && t.Unix() > 0 {
		a.Published = t.Unix()
	}
	return a, nil
}
