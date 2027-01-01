package fetch

import (
	"context"
	"encoding/json"
	"html"
	"net/http"
	"regexp"
	"strings"
)

var (
	// Anyone can run a server, so only the address says that it may be one.
	tootLink = regexp.MustCompile(`^https?://([^/?#@]+)/(?:@[\w.-]+(?:@[\w.:-]+)?|users/[\w.-]+/statuses)/(\d{1,20})(?:/embed)?/?(?:[?#].*)?$`)
	// What stands in for a quoted post where those can't be shown.
	tootQuoted = regexp.MustCompile(`(?s)<p class="quote-inline">.*?</p>`)
)

type toot struct {
	ID      string `json:"id"`
	To      string `json:"in_reply_to_id"`
	URL     string `json:"url"`
	Created when   `json:"created_at"`
	Warning string `json:"spoiler_text"`
	Content string `json:"content"`
	Account struct {
		ID   string `json:"id"`
		Acct string `json:"acct"`
		Name string `json:"display_name"`
	} `json:"account"`
	Media []struct {
		Type    string `json:"type"`
		URL     string `json:"url"`
		Remote  string `json:"remote_url"`
		Preview string `json:"preview_url"`
		Alt     string `json:"description"`
		Meta    struct {
			Original struct {
				Width  int `json:"width"`
				Height int `json:"height"`
			} `json:"original"`
		} `json:"meta"`
	} `json:"media_attachments"`
	Poll *struct {
		Options []struct {
			Title string `json:"title"`
		} `json:"options"`
	} `json:"poll"`
	Card *struct {
		URL   string `json:"url"`
		Title string `json:"title"`
		About string `json:"description"`
	} `json:"card"`
	Quote *struct {
		Post *toot `json:"quoted_status"`
	} `json:"quote"`
}

// readToot gets one post from Mastodon, and what its author added under it, or
// nil if the server there doesn't give any.
func readToot(ctx context.Context, c Getter, host, id string) *Article {
	api := "https://" + host + "/api/v1/statuses/" + id
	var first *toot
	if !getJSON(ctx, c, api, &first) || first == nil || first.ID != id || first.Account.ID == "" {
		return nil
	}
	var around struct {
		After []*toot `json:"descendants"`
	}
	getJSON(ctx, c, api+"/context", &around) // without it, there's still the post
	var b strings.Builder
	b.WriteString(first.html(true))
	for last := first.ID; last != ""; {
		var next *toot
		for _, t := range around.After {
			if t != nil && t.To == last && t.Account.ID == first.Account.ID && (next == nil || t.Created.Before(next.Created.Time)) {
				next = t
			}
		}
		last = ""
		if next != nil && next.ID != next.To {
			b.WriteString(next.html(true))
			last = next.ID
		}
	}
	a, _ := postArticle(first.Account.Name, first.Account.Acct, first.Created, b.String())
	return a
}

func getJSON(ctx context.Context, c Getter, addr string, to any) bool {
	res, err := c.Get(ctx, addr, nil)
	return err == nil && res.Status == http.StatusOK && json.Unmarshal(res.Body, to) == nil
}

func (t *toot) html(quoting bool) string {
	var b strings.Builder
	if t.Warning != "" {
		b.WriteString("<p><strong>" + html.EscapeString(t.Warning) + "</strong></p>")
	}
	quoted := quoting && t.Quote != nil && t.Quote.Post != nil
	if quoted {
		b.WriteString(tootQuoted.ReplaceAllString(t.Content, ""))
	} else {
		b.WriteString(t.Content)
	}
	if t.Poll != nil {
		b.WriteString("<ul>")
		for _, o := range t.Poll.Options {
			b.WriteString("<li>" + html.EscapeString(o.Title) + "</li>")
		}
		b.WriteString("</ul>")
	}
	for _, m := range t.Media {
		file := m.URL
		if file == "" { // it isn't on this server yet
			file = m.Remote
		}
		size := m.Meta.Original
		switch {
		case m.Type == "image":
			b.WriteString("<p>" + photo(file, m.Alt, size.Width, size.Height) + "</p>")
		case m.Preview != "" && m.Type != "audio":
			b.WriteString("<p>" + anchor(file, photo(m.Preview, m.Alt, size.Width, size.Height)) + "</p>")
		case file != "":
			words := m.Alt
			if words == "" {
				words = file
			}
			b.WriteString("<p>" + anchor(file, html.EscapeString(words)) + "</p>")
		}
	}
	if t.Card != nil && !quoted {
		b.WriteString(linkCard(t.Card.URL, t.Card.Title, t.Card.About))
	}
	if quoted {
		q := t.Quote.Post
		b.WriteString(quotePost(q.Account.Name, q.Account.Acct, q.URL, q.Created, q.html(false)))
	}
	return b.String()
}
