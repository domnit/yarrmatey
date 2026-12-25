package store

import (
	"cmp"
	"net/netip"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"time"
)

const (
	linkedDays = 90
	linkedMost = 30
)

// LinkedSite is a site the sources link to that isn't one of them.
type LinkedSite struct {
	Site  string  `json:"site"`
	Feeds []int64 `json:"feeds"` // whose posts link to it
	Posts int     `json:"posts"` // how many do
	blog  bool
}

var (
	href = regexp.MustCompile(`<a href="(https?://[^"]+)"`) // as internal/clean writes them
	// How the addresses of posts look on most blogs.
	postPath = regexp.MustCompile(`^/(p/.|(19|20)\d\d/\d)`)
	blogHost = regexp.MustCompile(`\.(substack\.com|wordpress\.com|ghost\.io|blogspot\.com|tumblr\.com|bearblog\.dev|github\.io)$`)
)

// Places everyone links to, which nobody would follow for that.
var notSources = func() map[string]bool {
	m := map[string]bool{}
	for _, s := range strings.Fields(`x.com twitter.com t.co facebook.com instagram.com threads.net threads.com linkedin.com reddit.com tiktok.com bsky.app
		youtube.com youtu.be vimeo.com twitch.tv spotify.com soundcloud.com podcasts.apple.com apple.com imgur.com flickr.com unsplash.com giphy.com
		wikipedia.org wikimedia.org wiktionary.org archive.org archive.is archive.ph web.archive.org britannica.com imdb.com goodreads.com
		google.com goo.gl bing.com bit.ly dropbox.com amazon.com amzn.to amazonaws.com ebay.com etsy.com bookshop.org
		github.com gitlab.com stackoverflow.com stackexchange.com npmjs.com docs.rs pypi.org
		substack.com substackcdn.com patreon.com paypal.com ko-fi.com medium.com eventbrite.com surveymonkey.com
		doi.org arxiv.org ssrn.com nih.gov jstor.org nber.org nature.com science.org sciencedirect.com springer.com wiley.com oup.com tandfonline.com researchgate.net
		nytimes.com wsj.com washingtonpost.com ft.com bloomberg.com reuters.com apnews.com bbc.com bbc.co.uk theguardian.com cnn.com nbcnews.com cbsnews.com
		abcnews.go.com foxnews.com npr.org politico.com axios.com thehill.com usatoday.com latimes.com theatlantic.com newyorker.com economist.com
		cnbc.com forbes.com businessinsider.com time.com wired.com theverge.com vox.com yahoo.com msn.com
		statista.com yougov.com ipsos.com pewresearch.org gallup.com ourworldindata.org`) {
		m[s] = true
	}
	return m
}()

func isSource(host string) bool {
	if _, err := netip.ParseAddr(host); err == nil || !strings.Contains(host, ".") {
		return false
	}
	for _, end := range []string{".edu", ".gov", ".mil", ".gov.uk", ".ac.uk"} {
		if strings.HasSuffix(host, end) {
			return false
		}
	}
	if blogHost.MatchString("."+host) && strings.Count(host, ".") > 1 {
		return true
	}
	for s := host; ; {
		if notSources[s] {
			return false
		}
		_, rest, ok := strings.Cut(s, ".")
		if !ok {
			return true
		}
		s = rest
	}
}

func hostOf(u *url.URL) string {
	return strings.TrimPrefix(strings.ToLower(u.Hostname()), "www.")
}

// Linked lists the sites that more than one post of the last months links to:
// those of the most sources first, and of those, what looks like a blog. It
// only reads what's stored.
func (s *Store) Linked() ([]LinkedSite, error) {
	out := []LinkedSite{}
	known := map[string]bool{} // unsubscribed ones too, since that was a choice
	rows, err := s.read.Query(`SELECT url, site FROM feeds WHERE erased = 0`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var a [2]string
		if err := rows.Scan(&a[0], &a[1]); err != nil {
			return nil, err
		}
		for _, x := range a {
			if u, err := url.Parse(x); err == nil {
				known[hostOf(u)] = true
			}
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	posts, err := s.read.Query(`SELECT i.feed, i.html FROM items i JOIN feeds f ON f.id = i.feed
		WHERE i.removed = 0 AND f.deleted_at = 0 AND i.first_seen >= ? AND i.html LIKE '%<a href%' ORDER BY i.feed`, s.Now().Add(-linkedDays*24*time.Hour).Unix())
	if err != nil {
		return nil, err
	}
	defer posts.Close()
	all := map[string]*LinkedSite{}
	for posts.Next() {
		var feed int64
		var text string
		if err := posts.Scan(&feed, &text); err != nil {
			return nil, err
		}
		seen := map[string]bool{}
		for _, m := range href.FindAllStringSubmatch(text, -1) {
			u, err := url.Parse(m[1])
			if err != nil {
				continue
			}
			host := hostOf(u)
			if known[host] || !isSource(host) {
				continue
			}
			x := all[host]
			if x == nil {
				x = &LinkedSite{Site: host, blog: blogHost.MatchString(host)}
				all[host] = x
			}
			x.blog = x.blog || postPath.MatchString(u.Path)
			if seen[host] {
				continue
			}
			seen[host] = true
			x.Posts++
			if n := len(x.Feeds); n == 0 || x.Feeds[n-1] != feed {
				x.Feeds = append(x.Feeds, feed)
			}
		}
	}
	if err := posts.Err(); err != nil {
		return nil, err
	}
	for _, x := range all {
		if x.Posts > 1 {
			out = append(out, *x)
		}
	}
	yes := func(b bool) int {
		if b {
			return 1
		}
		return 0
	}
	slices.SortFunc(out, func(a, b LinkedSite) int {
		return cmp.Or(len(b.Feeds)-len(a.Feeds), yes(b.blog)-yes(a.blog), b.Posts-a.Posts, strings.Compare(a.Site, b.Site))
	})
	return out[:min(len(out), linkedMost)], nil
}
