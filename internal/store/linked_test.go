package store

import (
	"fmt"
	"testing"

	"github.com/domnit/yarrmatey/internal/fetch"
)

func TestLinked(t *testing.T) {
	s := open(t)
	a, b := addFeed(t, s, 1), addFeed(t, s, 2)
	post := func(n int, html string) fetch.Item {
		it := batch(n, n)[0]
		it.HTML = html
		return it
	}
	link := func(addr string) string { return `<p><a href="` + addr + `">x</a></p>` }
	ingest(t, s, a, []fetch.Item{
		post(1, link("https://www.blog.example/one")+link("https://blog.example/two")+link("https://once.example/")),
		post(2, link("https://Blog.example/three")+link("https://essays.example/p/one")+link("https://friend.example/x")+link("https://en.wikipedia.org/wiki/A")+link("mailto:a@b.example")),
		post(3, link("https://essays.example/p/two?utm_source=x")+link("https://shared.example/")+link("https://en.wikipedia.org/wiki/B")+link("https://f1.example/1")),
		post(4, link("https://f1.example/2")+link("https://friend.example/y")+link("https://www.cs.uni.edu/~a")+link("https://10.0.0.1/a")),
		post(5, link("https://www.cs.uni.edu/~b")+link("https://10.0.0.1/b")+`<img src="https://pictures.example/1"><p>https://words.example/ href="https://words.example/"</p>`),
		post(6, `<img src="https://pictures.example/2"><p>https://words.example/ href="https://words.example/"</p>`),
	})
	ingest(t, s, b, []fetch.Item{post(7, link("https://shared.example/2"))})
	must(s.db.Exec(`UPDATE feeds SET site = 'https://www.friend.example/' WHERE id = ?`, b))
	before := must(s.Sync(0)).Rev
	got := must(s.Linked())
	want := []LinkedSite{ // what two sources link to, then what looks like a blog, then the rest
		{Site: "shared.example", Feeds: []int64{a, b}, Posts: 2},
		{Site: "essays.example", Feeds: []int64{a}, Posts: 2, blog: true},
		{Site: "blog.example", Feeds: []int64{a}, Posts: 2},
	}
	if fmt.Sprint(got) != fmt.Sprint(want) {
		t.Errorf("got  %v\nwant %v", got, want)
	}
	if must(s.Sync(0)).Rev != before {
		t.Error("reading changed something")
	}
}
