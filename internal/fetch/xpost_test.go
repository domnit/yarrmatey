package fetch

import (
	"context"
	"net/http"
	"reflect"
	"testing"
)

type answers map[string]string

func (a answers) Get(_ context.Context, addr string, _ *Validators) (*Response, error) {
	body, ok := a[addr]
	if !ok {
		return &Response{Status: 404, FinalURL: addr}, nil
	}
	return &Response{Status: 200, Header: http.Header{"Content-Type": {"application/json"}}, Body: []byte(body), FinalURL: addr}, nil
}

func TestReadX(t *testing.T) {
	const ask = "https://publish.x.com/oembed?dnt=1&omit_script=1&url=https%3A%2F%2Fx.com%2F"
	c := answers{
		ask + "ann_b%2Fstatus%2F1617979122625712128": `{"author_name":"Ann &lt;B&gt;","author_url":"https://x.com/ann_b","html":"<blockquote class=\"twitter-tweet\"><p lang=\"en\">One &amp; two<br><br>three <a href=\"https://t.co/a\" onclick=\"x()\">pic.twitter.com/a</a><script>x()</script></p>&mdash; Ann (@ann_b) <a href=\"https://x.com/ann_b/status/1?ref_src=x\">January 24, 2023</a></blockquote>\n"}`,
		ask + "ann%2Fstatus%2F20":                    `{"author_name":"","html":"<blockquote><p>Early</p>&mdash; ann (@ann) <a href=\"https://x.com/ann/status/20\">March 21, 2006</a></blockquote>"}`,
		ask + "ann%2Fstatus%2F21":                    `{"html":"<blockquote><p></p></blockquote>"}`,
		ask + "ann%2Fstatus%2F22":                    `<html>`,
	}
	for addr, want := range map[string]Article{
		"https://x.com/ann_b/status/1617979122625712128?s=20":           {Title: "Ann <B> (@ann_b)", Published: 1674591258, Excerpt: "One & two three pic.twitter.com/a", HTML: `<p>One &amp; two<br/><br/>three <a href="https://t.co/a">pic.twitter.com/a</a></p>`},
		"http://mobile.twitter.com/ann_b/status/1617979122625712128/#a": {Title: "Ann <B> (@ann_b)", Published: 1674591258, Excerpt: "One & two three pic.twitter.com/a", HTML: `<p>One &amp; two<br/><br/>three <a href="https://t.co/a">pic.twitter.com/a</a></p>`},
		"https://twitter.com/ann/status/20":                             {Title: "@ann", Published: 1142899200, Excerpt: "Early", HTML: `<p>Early</p>`},
	} {
		if a, err := Read(context.Background(), c, addr); err != nil || !reflect.DeepEqual(*a, want) {
			t.Errorf("%s: %v %+v", addr, err, a)
		}
	}
	for addr, want := range map[string]string{
		"https://x.com/ann/status/21": "not_article", "https://x.com/ann/status/22": "not_article", "https://x.com/ann/status/23": "http_404",
		"https://notx.com/ann/status/20": "http_404", "https://x.com/ann/status/20/photo/1": "http_404", "https://x.com/ann": "http_404",
	} {
		if a, err := Read(context.Background(), c, addr); code(err) != want {
			t.Errorf("%s: %v %+v", addr, err, a)
		}
	}
}
