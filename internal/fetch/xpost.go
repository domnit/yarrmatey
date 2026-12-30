package fetch

import (
	"context"
	"encoding/json"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"time"

	"github.com/domnit/yarrmatey/internal/clean"
)

var (
	// web/src/core/links.ts has the same.
	xPost = regexp.MustCompile(`^https?://(?:(?:www|mobile)\.)?(?:x|twitter)\.com/(\w{1,15})/status/(\d{1,19})/?(?:[?#].*)?$`)
	xSaid = regexp.MustCompile(`(?s)<p\b[^>]*>.*</p>`)
	xDay  = regexp.MustCompile(`>(\w+ \d+, \d{4})</a>`)
)

// readX gets one post from X, whose own pages are empty without their scripts.
// This is what X has for showing posts elsewhere: only the text, and a long one
// is cut off.
func readX(ctx context.Context, c Getter, user, id string) (*Article, error) {
	ask := url.Values{"url": {"https://x.com/" + user + "/status/" + id}, "omit_script": {"1"}, "dnt": {"1"}}
	res, err := c.Get(ctx, "https://publish.x.com/oembed?"+ask.Encode(), nil)
	if err != nil {
		return nil, err
	}
	if res.Status != http.StatusOK {
		return nil, statusError(res.Status)
	}
	var got struct {
		Name string `json:"author_name"`
		HTML string `json:"html"`
	}
	if json.Unmarshal(res.Body, &got) != nil {
		return nil, errNotArticle
	}
	text := clean.HTML(xSaid.FindString(got.HTML), "")
	if text.TextLen == 0 {
		return nil, errNotArticle
	}
	a := &Article{Title: "@" + user, Excerpt: text.Excerpt, HTML: text.HTML}
	if name := clean.Text(got.Name, clean.MaxText); name != "" {
		a.Title = name + " (@" + user + ")"
	}
	// Ids have the time in them, but for the oldest.
	if n, err := strconv.ParseInt(id, 10, 64); err == nil && n > 1<<40 {
		a.Published = (n>>22 + 1288834974657) / 1000
	} else if m := xDay.FindStringSubmatch(got.HTML); m != nil {
		if t, err := time.Parse("January 2, 2006", m[1]); err == nil {
			a.Published = t.Unix()
		}
	}
	return a, nil
}
