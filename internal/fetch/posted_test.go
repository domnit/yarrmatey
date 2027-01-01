package fetch

import (
	"context"
	"reflect"
	"testing"
)

func TestReadSky(t *testing.T) {
	const ask = "https://public.api.bsky.app/xrpc/app.bsky.feed.getPostThread?depth=100&parentHeight=0&uri=at%3A%2F%2F"
	post := func(did, at, text, more string) string {
		return `{"post":{"author":{"did":"` + did + `","handle":"ann.example","displayName":"Ann <B>"},"record":{"createdAt":"` + at + `","text":"` + text + `"` + more
	}
	c := answers{
		ask + "ann.example%2Fapp.bsky.feed.post%2F3a": `{"thread":` +
			post("did:plc:a", "2026-12-25T17:33:39.914Z", `é <i> a.example @bob\nnext\n\nlast`, `,"facets":[
				{"index":{"byteStart":7,"byteEnd":16},"features":[{"uri":"https://a.example/?a=1&b"}]},
				{"index":{"byteStart":8,"byteEnd":12},"features":[{"uri":"https://over.example/"}]},
				{"index":{"byteStart":17,"byteEnd":21},"features":[{"did":"did:plc:b"}]},
				{"index":{"byteStart":22,"byteEnd":999},"features":[{"uri":"https://past.example/"}]}]}`) +
			`,"embed":{"media":{"thumbnail":"https://v.example/t.jpg","alt":"Waves"},"record":{"record":{"uri":"at://did:plc:b/app.bsky.feed.post/3q","author":{"did":"did:plc:b","handle":"bob.example"},"value":{"createdAt":"2026-12-24T01:00:00Z","text":"Said"},"embeds":[{"images":[{"fullsize":"https://v.example/q.jpg","alt":"A \"cat\"","aspectRatio":{"width":30,"height":40}}]}]}}}},"replies":[` +
			post("did:plc:c", "not a time", "Someone else", `}}}`) + `,{"uri":"at://gone","notFound":true},` +
			post("did:plc:a", "2026-12-25T19:00:00Z", "An aside", `}}}`) + `,` +
			post("did:plc:a", "2026-12-25T18:00:00Z", "Second", `},"embed":{"items":[{"fullsize":"https://v.example/g.jpg"}]}},"replies":[`) +
			post("did:plc:a", "2026-12-25T20:00:00Z", "", `},"embed":{"external":{"uri":"https://c.example/","title":"Card","description":"About <it>"}}}}`) + `]}]}}`,
		ask + "ann.example%2Fapp.bsky.feed.post%2F3b": `{"thread":{"notFound":true}}`,
		ask + "ann.example%2Fapp.bsky.feed.post%2F3c": `{"thread":` + post("did:plc:a", "", "", `},"embed":{"record":{"uri":"at://x","notFound":true}}}}`) + `}`,
	}
	const addr = "https://bsky.app/profile/ann.example/post/3a"
	want := Article{Title: "Ann <B> (@ann.example)", Published: 1798220019, Excerpt: "é <i> a.example @bob next last @bob.example · Dec 24, 2026 Said Second Card About <it>",
		HTML: `<p>é &lt;i&gt; <a href="https://a.example/?a=1&amp;b">a.example</a> <a href="https://bsky.app/profile/did:plc:b">@bob</a><br/>next</p><p>last</p>` +
			`<p><a href="` + addr + `"><img src="https://v.example/t.jpg" alt="Waves"/></a></p>` +
			`<blockquote><p><a href="https://bsky.app/profile/did:plc:b/post/3q"><strong>@bob.example</strong></a> · Dec 24, 2026</p><p>Said</p><p><img src="https://v.example/q.jpg" alt="A &#34;cat&#34;" width="30" height="40"/></p></blockquote>` +
			`<p>Second</p><p><img src="https://v.example/g.jpg"/></p><blockquote><p><a href="https://c.example/"><strong>Card</strong></a></p><p>About &lt;it&gt;</p></blockquote>`}
	if a, err := Read(context.Background(), c, addr); err != nil || !reflect.DeepEqual(*a, want) {
		t.Errorf("%v\n got %+v\nwant %+v", err, a, want)
	}
	for id, want := range map[string]string{"3b": "not_article", "3c": "not_article", "3d": "http_404"} {
		if a, err := Read(context.Background(), c, "https://bsky.app/profile/ann.example/post/"+id); code(err) != want {
			t.Errorf("%s: %v %+v", id, err, a)
		}
	}
}

func TestReadToot(t *testing.T) {
	const api = "https://m.example/api/v1/statuses/"
	toot := func(id, to, who, at, content, more string) string {
		return `{"id":"` + id + `","in_reply_to_id":` + to + `,"created_at":"` + at + `","content":"` + content + `","url":"https://m.example/@` + who + `/` + id + `","account":{"id":"` + who + `","acct":"` + who + `","display_name":""}` + more + `}`
	}
	c := answers{
		api + "1": toot("1", "null", "ann", "2026-12-21T14:59:04.804Z", `<p class=\"quote-inline\">RE: <a href=\"https://m.example/@bob/9\">x</a></p><p>One <script>x()</script><a href=\"https://m.example/tags/a\" class=\"mention\">#<span>a</span></a></p>`,
			`,"spoiler_text":"Cats & dogs","poll":{"options":[{"title":"Yes"}]},"media_attachments":[
				{"type":"image","url":"https://f.example/a.jpg","description":"A cat","meta":{"original":{"width":30,"height":40}}},
				{"type":"video","url":"https://f.example/a.mp4","preview_url":"https://f.example/p.jpg","description":null,"meta":null},
				{"type":"audio","url":null,"remote_url":"https://f.example/a.mp3","preview_url":"https://f.example/c.jpg","description":"A song"}],
			"quote":{"state":"accepted","quoted_status":`+toot("9", "null", "bob", "2026-12-20T00:00:00Z", "<p>Said</p>", "")+`}`),
		api + "1/context": `{"ancestors":[],"descendants":[` + toot("2", `"1"`, "cy", "2026-12-21T15:00:00Z", "<p>Someone else</p>", "") + `,` +
			toot("3", `"1"`, "ann", "2026-12-21T15:01:00Z", "<p>Two</p>", "") + `,` + toot("4", `"3"`, "ann", "2026-12-21T15:02:00Z", "<p>Three</p>", `,"card":{"url":"https://c.example/","title":"Card","description":""}`) + `]}`,
		api + "5": toot("5", "null", "ann", "2026-12-21T14:59:04Z", "<p>Alone</p>", ""),
	}
	said := `<p><strong>Cats &amp; dogs</strong></p><p>One <a href="https://m.example/tags/a">#a</a></p><ul><li>Yes</li></ul>` +
		`<p><img src="https://f.example/a.jpg" alt="A cat" width="30" height="40"/></p><p><a href="https://f.example/a.mp4"><img src="https://f.example/p.jpg"/></a></p><p><a href="https://f.example/a.mp3">A song</a></p>` +
		`<blockquote><p><a href="https://m.example/@bob/9"><strong>@bob</strong></a> · Dec 20, 2026</p><p>Said</p></blockquote><p>Two</p><p>Three</p><blockquote><p><a href="https://c.example/"><strong>Card</strong></a></p></blockquote>`
	for addr, want := range map[string]string{
		"https://m.example/@ann/1":                 said,
		"https://m.example/@ann@far.example/1?a#b": said,
		"https://m.example/users/ann/statuses/1":   said,
		"https://m.example/@ann/1/embed":           said,
		"https://m.example/@ann/5":                 "<p>Alone</p>", // even if what's under it can't be had
	} {
		if a, err := Read(context.Background(), c, addr); err != nil || a.HTML != want || a.Title != "@ann" || a.Published != 1797865144 {
			t.Errorf("%s: %v\n got %+v\nwant %s", addr, err, a, want)
		}
	}
	// Anything else that looks like one is read as a page.
	c["https://blog.example/@ann/7"] = `{}`
	if _, err := Read(context.Background(), c, "https://blog.example/@ann/7"); code(err) != "not_article" {
		t.Error(err)
	}
}
