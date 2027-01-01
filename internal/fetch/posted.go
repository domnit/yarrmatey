package fetch

import (
	"html"
	"strconv"
	"strings"
	"time"

	"github.com/domnit/yarrmatey/internal/clean"
)

// What posts on Bluesky and Mastodon are made of. All of it goes through
// clean.HTML, in postArticle.

// when is a time as an app wrote it. Any can write one, so a bad one is none.
type when struct{ time.Time }

func (w *when) UnmarshalJSON(b []byte) error {
	w.Time, _ = time.Parse(`"`+time.RFC3339+`"`, string(b))
	return nil
}

func postArticle(name, user string, at when, said string) (*Article, error) {
	text := clean.HTML(said, "")
	if text.HTML == "" {
		return nil, errNotArticle
	}
	a := &Article{Title: "@" + clean.Text(user, clean.MaxText), Excerpt: text.Excerpt, HTML: text.HTML}
	if name = clean.Text(name, clean.MaxText); name != "" {
		a.Title = name + " (" + a.Title + ")"
	}
	if at.Unix() > 0 {
		a.Published = at.Unix()
	}
	return a, nil
}

// quotePost looks as embedded posts do, in internal/clean/embed.go.
func quotePost(name, user, link string, at when, said string) string {
	who, rest := name, " @"+user
	if name == "" {
		who, rest = "@"+user, ""
	}
	if at.Unix() > 0 {
		rest += " · " + at.Format("Jan 2, 2006")
	}
	return "<blockquote><p>" + anchor(link, "<strong>"+html.EscapeString(who)+"</strong>") + html.EscapeString(rest) + "</p>" + said + "</blockquote>"
}

func linkCard(link, title, about string) string {
	if title == "" {
		title = link
	}
	if about = html.EscapeString(about); about != "" {
		about = "<p>" + about + "</p>"
	}
	return "<blockquote><p>" + anchor(link, "<strong>"+html.EscapeString(title)+"</strong>") + "</p>" + about + "</blockquote>"
}

func anchor(link, inside string) string {
	return `<a href="` + html.EscapeString(link) + `">` + inside + "</a>"
}

func photo(src, alt string, width, height int) string {
	size := ""
	if width > 2 && height > 2 {
		size = ` width="` + strconv.Itoa(width) + `" height="` + strconv.Itoa(height) + `"`
	}
	return `<img src="` + html.EscapeString(src) + `" alt="` + html.EscapeString(alt) + `"` + size + ">"
}

// lines makes paragraphs of escaped text.
func lines(s string) string {
	var b strings.Builder
	for _, p := range strings.Split(s, "\n\n") {
		if p = strings.Trim(p, "\n"); strings.TrimSpace(p) != "" {
			b.WriteString("<p>" + strings.ReplaceAll(p, "\n", "<br>") + "</p>")
		}
	}
	return b.String()
}
