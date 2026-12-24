package opml

import (
	"fmt"
	"reflect"
	"strings"
	"testing"
)

func TestParse(t *testing.T) {
	in := `<?xml version="1.0"?><opml version="1.0"><head><title>x</title></head><body>
		<outline text="Loose" xmlUrl="https://loose.example/f" htmlUrl="https://loose.example/"/>
		<outline text=" News "><outline title="&lt;b&gt;A&lt;/b&gt;" type="rss" xmlUrl="https://a.example/f"/>
			<outline text="Deep"><outline text="B" XMLURL="https://b.example/f"/></outline></outline>
		<outline text="Cooking"><outline text="A again" xmlUrl="https://a.example/f"/><outline text="C" xmlUrl="https://c.example/f"/></outline>
		<outline text="News"><outline text="D" xmlUrl="https://d.example/f"/></outline>
		<outline text=""><outline text="E" xmlUrl="https://e.example/f"/></outline>
		<outline text="Empty"/></body></opml>`
	got, rep, err := Parse([]byte(in))
	if err != nil {
		t.Fatal(err)
	}
	want := []Source{
		{"https://loose.example/f", "Loose", ""}, {"https://a.example/f", "<b>A</b>", "News"}, {"https://b.example/f", "B", "News"},
		{"https://c.example/f", "C", "Cooking"}, {"https://d.example/f", "D", "News"}, {"https://e.example/f", "E", ""},
	}
	if !reflect.DeepEqual(got, want) || rep != (Report{}) {
		t.Errorf("%+v %+v", got, rep)
	}
}

func TestParseLimits(t *testing.T) {
	var b strings.Builder
	b.WriteString("<opml><body>")
	for i := range 2100 {
		fmt.Fprintf(&b, `<outline text="s"><outline text="x" xmlUrl="https://e.example/%d"/></outline>`, i)
	}
	for i := range 300 {
		fmt.Fprintf(&b, `<outline text="s%d"><outline text="x" xmlUrl="https://e.example/%d"/></outline>`, i, i)
	}
	got, rep, err := Parse([]byte(b.String() + "</body></opml>"))
	if err != nil || len(got) != MaxSources || rep.Sources != 100 {
		t.Errorf("%d sources, %+v, %v", len(got), rep, err)
	}
	b.Reset()
	for i := range 210 {
		fmt.Fprintf(&b, `<outline text="s%d"><outline xmlUrl="https://e.example/%d"/></outline>`, i, i)
	}
	got, rep, _ = Parse([]byte("<opml><body>" + b.String() + "</body></opml>"))
	if len(got) != 210 || got[205].Section != "" || rep.Sections != 10 {
		t.Errorf("sections: %d %+v", len(got), rep)
	}
	deep := strings.Repeat(`<outline text="d">`, 25) + `<outline xmlUrl="https://e.example/"/>` + strings.Repeat("</outline>", 25)
	got, rep, _ = Parse([]byte("<opml><body>" + deep + "</body></opml>"))
	if len(got) != 0 || rep.Levels != 1 {
		t.Errorf("depth: %d %+v", len(got), rep)
	}
	for _, s := range []string{"", "hello", "<html/>", "<opml><body>"} {
		if _, _, err := Parse([]byte(s)); err == nil {
			t.Errorf("%q accepted", s)
		}
	}
	if got, _, _ := Parse([]byte(`<!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]><opml><body><outline text="&e;" xmlUrl="https://a.example/"/></body></opml>`)); len(got) > 0 && strings.Contains(got[0].Title, "root:") {
		t.Errorf("entity: %+v", got)
	}
}

func TestRoundTrip(t *testing.T) {
	in := []Source{{"https://a.example/?a=1&b=2", `A "<x>" & co`, "News & more"}, {"https://b.example/", "B", ""}, {"https://c.example/", "C", "News & more"}}
	got, _, err := Parse(Write(in))
	if err != nil || len(got) != 3 {
		t.Fatal(err, got)
	}
	m := map[string]Source{}
	for _, s := range got {
		m[s.URL] = s
	}
	for _, s := range in {
		if m[s.URL] != s {
			t.Errorf("%+v became %+v", s, m[s.URL])
		}
	}
}
