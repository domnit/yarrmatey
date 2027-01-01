package fetch

import (
	"context"
	"encoding/json"
	"html"
	"net/http"
	"net/url"
	"regexp"
	"strings"
)

// web/src/core/links.ts has the same.
var skyPost = regexp.MustCompile(`^https?://(?:www\.)?bsky\.app/profile/([\w.:-]+)/post/(\w+)/?(?:[?#].*)?$`)

type skyAuthor struct {
	ID     string `json:"did"`
	Handle string `json:"handle"`
	Name   string `json:"displayName"`
}

type skyText struct {
	Text    string `json:"text"`
	Created when   `json:"createdAt"`
	Facets  []struct {
		Index struct {
			Start int `json:"byteStart"`
			End   int `json:"byteEnd"`
		} `json:"index"`
		Features []struct {
			Link    string `json:"uri"`
			Mention string `json:"did"`
		} `json:"features"`
	} `json:"facets"`
}

type skyPicture struct {
	Src   string `json:"fullsize"`
	Alt   string `json:"alt"`
	Ratio struct {
		Width  int `json:"width"`
		Height int `json:"height"`
	} `json:"aspectRatio"`
}

// skyEmbed is what hangs on a post. Only what belongs to its kind is there.
type skyEmbed struct {
	Images   []skyPicture `json:"images"`
	Items    []skyPicture `json:"items"`     // a gallery's
	Still    string       `json:"thumbnail"` // a video's
	Alt      string       `json:"alt"`
	External *struct {
		URL   string `json:"uri"`
		Title string `json:"title"`
		About string `json:"description"`
	} `json:"external"`
	Media  *skyEmbed       `json:"media"`
	Record json.RawMessage `json:"record"` // what's quoted, one deeper if there's media too
}

type skyQuoted struct {
	URI    string     `json:"uri"`
	Author skyAuthor  `json:"author"`
	Value  skyText    `json:"value"`
	Embeds []skyEmbed `json:"embeds"`
	Record *skyQuoted `json:"record"`
}

type skyThread struct {
	Post *struct {
		Author skyAuthor `json:"author"`
		Record skyText   `json:"record"`
		Embed  *skyEmbed `json:"embed"`
	} `json:"post"`
	Replies []*skyThread `json:"replies"`
}

// readSky gets one post from Bluesky, and what its author added under it.
func readSky(ctx context.Context, c Getter, addr, who, id string) (*Article, error) {
	ask := url.Values{"uri": {"at://" + who + "/app.bsky.feed.post/" + id}, "depth": {"100"}, "parentHeight": {"0"}}
	res, err := c.Get(ctx, "https://public.api.bsky.app/xrpc/app.bsky.feed.getPostThread?"+ask.Encode(), nil)
	if err != nil {
		return nil, err
	}
	if res.Status != http.StatusOK {
		return nil, statusError(res.Status)
	}
	var got struct {
		Thread *skyThread `json:"thread"`
	}
	if json.Unmarshal(res.Body, &got) != nil || got.Thread == nil || got.Thread.Post == nil {
		return nil, errNotArticle
	}
	first := got.Thread.Post
	var b strings.Builder
	for t := got.Thread; t != nil; {
		b.WriteString(t.Post.Record.html())
		if t.Post.Embed != nil {
			b.WriteString(t.Post.Embed.html(addr, true))
		}
		var next *skyThread
		for _, r := range t.Replies {
			if r.Post != nil && r.Post.Author.ID == first.Author.ID && (next == nil || r.Post.Record.Created.Before(next.Post.Record.Created.Time)) {
				next = r
			}
		}
		t = next
	}
	return postArticle(first.Author.Name, first.Author.Handle, first.Record.Created, b.String())
}

func (t *skyText) html() string {
	var b strings.Builder
	at := 0
	for _, f := range t.Facets { // in bytes, and made by anyone's app
		from, to := f.Index.Start, f.Index.End
		if from < at || to <= from || to > len(t.Text) {
			continue
		}
		for _, x := range f.Features {
			if x.Mention != "" {
				x.Link = "https://bsky.app/profile/" + x.Mention
			}
			if x.Link != "" {
				b.WriteString(html.EscapeString(t.Text[at:from]) + anchor(x.Link, html.EscapeString(t.Text[from:to])))
				at = to
				break
			}
		}
	}
	b.WriteString(html.EscapeString(t.Text[at:]))
	return lines(b.String())
}

// html shows what hangs on a post. A video only plays at the post's address.
func (e *skyEmbed) html(addr string, quoting bool) string {
	var b strings.Builder
	for _, p := range append(e.Images, e.Items...) {
		b.WriteString("<p>" + photo(p.Src, p.Alt, p.Ratio.Width, p.Ratio.Height) + "</p>")
	}
	if e.Still != "" {
		b.WriteString("<p>" + anchor(addr, photo(e.Still, e.Alt, 0, 0)) + "</p>")
	}
	if x := e.External; x != nil {
		b.WriteString(linkCard(x.URL, x.Title, x.About))
	}
	if e.Media != nil {
		b.WriteString(e.Media.html(addr, false))
	}
	var q *skyQuoted
	if !quoting || len(e.Record) == 0 || json.Unmarshal(e.Record, &q) != nil || q == nil {
		return b.String()
	}
	if q.Record != nil {
		q = q.Record
	}
	if q.Author.Handle == "" { // it's gone, or is no post
		return b.String()
	}
	link := "https://bsky.app/profile/" + q.Author.ID + "/post/" + q.URI[strings.LastIndexByte(q.URI, '/')+1:]
	said := q.Value.html()
	for _, e := range q.Embeds {
		said += e.html(link, false)
	}
	b.WriteString(quotePost(q.Author.Name, q.Author.Handle, link, q.Value.Created, said))
	return b.String()
}
