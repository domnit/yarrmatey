package fetch

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"regexp"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/domnit/yarrmatey/internal/clean"
	"github.com/mmcdole/gofeed/v2"
	"golang.org/x/text/encoding/charmap"
)

const (
	maxDepth     = 64
	maxFeedItems = 20000 // refused before parsing
	keepPerFetch = 500

	errNotFeed  = Error("not_feed")
	errParse    = Error("parse")
	errTooMany  = Error("too_many_items")
	errInternal = Error("internal")
)

// Feed is a parsed feed whose every field is already cleaned.
type Feed struct {
	Title, Site string
	Items       []Item // oldest first
}

// Item is one cleaned post.
type Item struct {
	Key, Title, Author, Link string
	Published                time.Time
	HTML, Excerpt, Thumbnail string
	TextLen                  int
	Paid                     bool // the rest is for paying subscribers
	AttachURL, AttachType    string
	Removed                  []clean.Removal
}

var gofeedParser = gofeed.NewParser(gofeed.WithMaxDepth(maxDepth), gofeed.WithMaxDocumentSize(MaxBody))

var (
	itemTag  = regexp.MustCompile(`(?i)<(?:[a-z0-9_-]+:)?(?:item|entry)[\s/>]`)
	declared = regexp.MustCompile(`(?i)^\s*<\?xml[^>]*encoding\s*=\s*["']([^"']+)["']`)
)

// Parse reads a feed body. It is the only caller of gofeed. A crash inside a
// parser is reported as an error against this feed alone.
func Parse(body []byte, feedURL string, now time.Time) (feed *Feed, err error) {
	defer func() {
		if recover() != nil {
			feed, err = nil, errInternal
		}
	}()
	body = bytes.TrimSpace(bytes.TrimPrefix(body, []byte("\xef\xbb\xbf")))
	if tooManyItems(body) {
		return nil, errTooMany
	}
	if !utf8.Valid(body) {
		enc := "utf-8"
		if m := declared.FindSubmatch(body[:min(len(body), 300)]); m != nil {
			enc = strings.ToLower(string(m[1]))
		}
		utf16 := bytes.HasPrefix(body, []byte("\xff\xfe")) || bytes.HasPrefix(body, []byte("\xfe\xff"))
		if (enc == "utf-8" || enc == "utf8") && !utf16 {
			if body, err = charmap.Windows1252.NewDecoder().Bytes(body); err != nil {
				return nil, errParse
			}
		}
	}
	raw, err := gofeedParser.Parse(bytes.NewReader(body), gofeed.WithBaseURL(feedURL))
	if errors.Is(err, gofeed.ErrUnknownFormat) {
		return nil, errNotFeed
	}
	if err != nil || raw == nil {
		return nil, errParse
	}
	f := &Feed{Title: clean.Text(raw.Title, clean.MaxText), Site: clean.URL(raw.Link, feedURL)}
	// Order by date before cleaning, so only the newest 500 cost anything.
	type dated struct {
		*gofeed.Item
		at time.Time
	}
	items := make([]dated, 0, len(raw.Items))
	for i := len(raw.Items) - 1; i >= 0; i-- {
		it := &raw.Items[i]
		at := it.Published
		if at.IsZero() {
			at = it.Updated
		}
		if at.IsZero() || at.After(now) || at.Year() < 1970 {
			at = now
		}
		items = append(items, dated{it, at})
	}
	sort.SliceStable(items, func(i, j int) bool { return items[i].at.Before(items[j].at) })
	// Substack doesn't say which posts are for paying subscribers, but it cuts
	// off just those. Others cut off all of theirs, so it has to be Substack.
	substack := strings.TrimSpace(raw.Generator) == "Substack"
	seen := map[string]bool{}
	for i := len(items) - 1; i >= 0 && len(f.Items) < keepPerFetch; i-- {
		it := convert(items[i].Item, items[i].at, feedURL, f.Site, substack)
		if !seen[it.Key] {
			seen[it.Key] = true
			f.Items = append(f.Items, it)
		}
	}
	for i, j := 0, len(f.Items)-1; i < j; i, j = i+1, j-1 {
		f.Items[i], f.Items[j] = f.Items[j], f.Items[i]
	}
	return f, nil
}

func tooManyItems(body []byte) bool {
	if len(body) > 0 && body[0] == '{' {
		return tooManyJSON(body)
	}
	return len(itemTag.FindAllIndex(body, maxFeedItems+1)) > maxFeedItems
}

func tooManyJSON(body []byte) bool {
	d := json.NewDecoder(bytes.NewReader(body))
	if _, err := d.Token(); err != nil {
		return false
	}
	for d.More() {
		k, err := d.Token()
		if err != nil {
			return false
		}
		if k != "items" {
			var skip json.RawMessage
			if d.Decode(&skip) != nil {
				return false
			}
			continue
		}
		if t, err := d.Token(); err != nil || t != json.Delim('[') {
			return false
		}
		for n := 0; d.More(); n++ {
			var skip json.RawMessage
			if n >= maxFeedItems {
				return true
			}
			if d.Decode(&skip) != nil {
				return false
			}
		}
		d.Token()
	}
	return false
}

func convert(raw *gofeed.Item, at time.Time, feedURL, site string, substack bool) Item {
	it := Item{
		Title:     clean.Text(raw.Title, clean.MaxText),
		Link:      clean.URL(raw.Link, feedURL),
		Published: at.UTC().Truncate(time.Second),
	}
	if len(raw.Authors) > 0 {
		it.Author = clean.Text(raw.Authors[0].Name, clean.MaxText)
	}
	base := it.Link
	if base == "" {
		if base = site; base == "" {
			base = feedURL
		}
	}
	src := raw.Content
	if src == "" {
		src = raw.Description
	} else if raw.ContentType == "text/plain" {
		src = plainToHTML(src)
	}
	c := clean.HTML(src, base)
	it.HTML, it.Excerpt, it.Thumbnail, it.TextLen, it.Removed = c.HTML, c.Excerpt, c.Thumbnail, c.TextLen, c.Removed
	it.Paid = substack && c.CutOff
	if it.Thumbnail == "" {
		it.Thumbnail = clean.ImageURL(raw.Image.URL, base)
	}
	for _, e := range raw.Enclosures {
		addr := clean.URL(e.URL, base)
		if addr == "" {
			continue
		}
		if strings.HasPrefix(e.Type, "image/") {
			if it.Thumbnail == "" {
				it.Thumbnail = clean.ImageURL(addr, "")
			}
		} else if it.AttachURL == "" {
			it.AttachURL, it.AttachType = addr, clean.Text(e.Type, 100)
		}
	}
	switch id := strings.TrimSpace(raw.ID); {
	case id != "":
		it.Key = "g:" + shorten(id)
	case it.Link != "":
		it.Key = "l:" + shorten(it.Link)
	default:
		// The raw date, since a missing one is replaced with the fetch time.
		it.Key = "h:" + digest(it.Title+"\x00"+raw.PublishedRaw+"\x00"+raw.UpdatedRaw)
	}
	return it
}

func plainToHTML(s string) string {
	s = strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;").Replace(s)
	return "<p>" + strings.ReplaceAll(strings.ReplaceAll(s, "\r\n", "\n"), "\n\n", "</p><p>") + "</p>"
}

func shorten(s string) string {
	if len(s) <= 90 && utf8.ValidString(s) {
		return s
	}
	return "#" + digest(s)
}

func digest(s string) string {
	h := sha256.Sum256([]byte(s))
	return hex.EncodeToString(h[:16])
}
