package fetch

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/domnit/yarrmatey/internal/clean"
)

var now = time.Date(2026, 12, 24, 12, 0, 0, 0, time.UTC)

func parse(t *testing.T, body string) *Feed {
	t.Helper()
	f, err := Parse([]byte(body), "https://blog.example/feed", now)
	if err != nil {
		t.Fatalf("%v in %.80q", err, body)
	}
	return f
}

func rss(items string) string {
	return `<?xml version="1.0"?><rss version="2.0"><channel><title>T</title><link>https://blog.example/</link>` + items + `</channel></rss>`
}

func TestParseSavedPublicFeeds(t *testing.T) {
	files, _ := filepath.Glob("../../testdata/feeds/*")
	if len(files) < 30 {
		t.Fatalf("only %d saved feeds", len(files))
	}
	for _, f := range files {
		body, _ := os.ReadFile(f)
		got, err := Parse(body, "https://blog.example/feed", now)
		if err != nil {
			t.Errorf("%s: %v", f, err)
			continue
		}
		if got.Title == "" || len(got.Items) == 0 {
			t.Errorf("%s: title %q, %d items", f, got.Title, len(got.Items))
		}
		for i, it := range got.Items {
			if it.Title == "" && it.Excerpt == "" || it.Key == "" || it.Published.IsZero() || it.Published.After(now) {
				t.Errorf("%s: item %+v", f, it)
			}
			if i > 0 && it.Published.Before(got.Items[i-1].Published) {
				t.Errorf("%s: items out of order", f)
			}
		}
	}
}

func TestParseFormats(t *testing.T) {
	for name, body := range map[string]string{
		"atom":     `<feed xmlns="http://www.w3.org/2005/Atom"><title>T</title><entry><id>1</id><title>A</title><link href="/a"/><updated>2026-01-02T03:04:05Z</updated><content type="html">&lt;p&gt;x&lt;/p&gt;</content></entry></feed>`,
		"jsonfeed": `{"version":"https://jsonfeed.org/version/1.1","title":"T","items":[{"id":"1","title":"A","url":"https://blog.example/a","content_html":"<p>x</p>","date_published":"2026-01-02T03:04:05Z"}]}`,
		"rss":      rss(`<item><guid>1</guid><title>A</title><link>https://blog.example/a</link><description>&lt;p&gt;x&lt;/p&gt;</description><pubDate>Fri, 02 Jan 2026 03:04:05 GMT</pubDate></item>`),
	} {
		f := parse(t, body)
		if len(f.Items) != 1 || f.Title != "T" {
			t.Fatalf("%s: %+v", name, f)
		}
		it := f.Items[0]
		if it.Title != "A" || it.Link != "https://blog.example/a" || it.HTML != "<p>x</p>" || it.Published.Unix() != 1767323045 || it.Key != "g:1" {
			t.Errorf("%s: %+v", name, it)
		}
	}
}

func TestParseTroublesomeFeeds(t *testing.T) {
	latin := rss("<item><guid>1</guid><title>Caf\xe9 \x93hi\x94</title></item>")
	if got := parse(t, strings.Replace(latin, `version="1.0"`, `version="1.0" encoding="UTF-8"`, 1)).Items[0].Title; got != "Café “hi”" {
		t.Errorf("mislabeled encoding: %q", got)
	}
	if got := parse(t, rss(`<item><guid>1</guid><title>Fish & chips`+"\x01"+`</title></item>`)).Items[0].Title; got != "Fish & chips" {
		t.Errorf("stray ampersand: %q", got)
	}
	f := parse(t, rss(`<item><guid>f</guid><title>future</title><pubDate>Fri, 02 Jan 2099 03:04:05 GMT</pubDate></item>
		<item><guid>n</guid><title>none</title></item>`))
	for _, it := range f.Items {
		if !it.Published.Equal(now) {
			t.Errorf("%s: %v", it.Title, it.Published)
		}
	}
	// Feeds list the newest first, so equal dates keep that order reversed.
	if f.Items[0].Title != "none" {
		t.Error("undated items should run oldest to newest")
	}
	// Relative links in item HTML resolve against the item.
	f = parse(t, rss(`<item><guid>1</guid><link>https://blog.example/2026/post</link><title>x</title><description>&lt;img src="i.png"&gt;&lt;a href="/z"&gt;z&lt;/a&gt;</description></item>`))
	if got := f.Items[0].HTML; got != `<img src="https://blog.example/2026/i.png"/><a href="https://blog.example/z">z</a>` {
		t.Error(got)
	}
	if _, err := Parse([]byte(rss(`<item><title>a</title></item>`)[:120]), "", now); code(err) != "parse" {
		t.Errorf("cut off: %v", err)
	}
	for _, s := range []string{"", "hello", "<html><body>hi</body></html>", `{"a":1}`} {
		if _, err := Parse([]byte(s), "", now); code(err) != "not_feed" {
			t.Errorf("%q: %v", s, err)
		}
	}
}

func TestParsePaidPosts(t *testing.T) {
	const post = `<item><guid>%[1]s</guid><title>%[1]s</title><link>https://blog.example/p/%[1]s</link><description>In short</description>
		<content:encoded xmlns:content="http://purl.org/rss/1.0/modules/content/"><![CDATA[<p>Text.</p>%[2]s]]></content:encoded></item>`
	posts := fmt.Sprintf(post, "free", "") + fmt.Sprintf(post, "cut", "\n<p>\n<a href=\"https://blog.example/p/cut\">\nRead more\n</a>\n</p>\n")
	for maker, substack := range map[string]bool{
		"<generator>Substack</generator>": true, "<generator> Substack\n</generator>": true,
		"<generator>https://wordpress.org/?v=6.9</generator>": false, "": false, // they end summaries this way too
	} {
		for _, it := range parse(t, rss(maker+posts)).Items {
			if it.Paid != (substack && it.Title == "cut") {
				t.Errorf("%q: %s is %v", maker, it.Title, it.Paid)
			}
		}
	}
}

func TestParseHostileFeeds(t *testing.T) {
	if _, err := Parse([]byte(rss(strings.Repeat("<item/>", 300000))), "", now); code(err) != "too_many_items" {
		t.Errorf("300,000 items: %v", err)
	}
	if _, err := Parse([]byte(`{"version":"https://jsonfeed.org/version/1","items":[`+strings.Repeat(`{},`, 30000)+`{}]}`), "", now); code(err) != "too_many_items" {
		t.Errorf("JSON items: %v", err)
	}
	if _, err := Parse([]byte(rss("<item>"+strings.Repeat("<a>", 5000)+strings.Repeat("</a>", 5000)+"</item>")), "", now); err == nil {
		t.Error("deep nesting accepted")
	}
	f, err := Parse([]byte(`<!DOCTYPE r [<!ENTITY x SYSTEM "file:///etc/passwd"><!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;">]>`+
		rss(`<item><guid>1</guid><title>&x;&b;</title></item>`)[21:]), "", now)
	if err == nil && (strings.Contains(f.Items[0].Title, "root:") || strings.Contains(f.Items[0].Title, "aaaa")) {
		t.Errorf("entities expanded: %q", f.Items[0].Title)
	}
	it := parse(t, rss(`<item><guid>1</guid><title>&lt;script&gt;x&lt;/script&gt;</title><author>&lt;b&gt;</author><link>javascript:alert(1)</link>
		<enclosure url="data:audio/mp3,x" type="audio/mpeg" length="1"/><description>&lt;svg onload=alert(1)&gt;&lt;script&gt;1&lt;/script&gt;ok</description></item>`)).Items[0]
	if it.Title != "<script>x</script>" || it.Link != "" || it.AttachURL != "" || it.HTML != "" && it.HTML != "ok" {
		t.Errorf("%+v", it)
	}
	big := parse(t, rss(`<item><guid>`+strings.Repeat("g", 9000)+`</guid><title>`+strings.Repeat("t", 9000)+`</title></item>`)).Items[0]
	if len(big.Title) > clean.MaxText || len(big.Key) > 100 {
		t.Errorf("title %d key %d", len(big.Title), len(big.Key))
	}
}

func TestParseKeepsNewest500AndDedupes(t *testing.T) {
	var b strings.Builder
	for i := range 700 {
		fmt.Fprintf(&b, "<item><guid>%d</guid><title>i%d</title><pubDate>%s</pubDate></item>", i, i, now.Add(-time.Duration(i)*time.Hour).Format(time.RFC1123Z))
	}
	b.WriteString("<item><guid>0</guid><title>copy</title></item>")
	f := parse(t, rss(b.String()))
	if len(f.Items) != 500 || f.Items[499].Title != "i0" {
		t.Errorf("%d items, newest %q", len(f.Items), f.Items[len(f.Items)-1].Title)
	}
}

func TestParseKeysAndAttachments(t *testing.T) {
	f := parse(t, rss(`<item><title>only title</title><pubDate>Fri, 02 Jan 2026 03:04:05 GMT</pubDate></item>
		<item><title>link</title><link>https://blog.example/l</link><enclosure url="http://cdn.example/a.mp3" type="audio/mpeg" length="5"/></item>`))
	keys := map[string]string{}
	for _, it := range f.Items {
		keys[it.Title] = it.Key[:2]
		if it.Title == "link" && (it.AttachURL != "http://cdn.example/a.mp3" || it.AttachType != "audio/mpeg") {
			t.Errorf("%+v", it)
		}
	}
	if keys["only title"] != "h:" || keys["link"] != "l:" {
		t.Error(keys)
	}
}
