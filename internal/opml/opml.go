// Package opml reads and writes subscription lists.
package opml

import (
	"bytes"
	"encoding/xml"
	"errors"
	"io"
	"strings"

	"github.com/domnit/yarrmatey/internal/clean"
)

const (
	MaxSources  = 2000
	MaxSections = 200
	MaxLevels   = 20
)

// Source is one subscription. Section is a plain name.
type Source struct{ URL, Title, Section string }

// Report counts what was beyond the limits.
type Report struct {
	Sources  int `json:"sources"`  // not imported
	Sections int `json:"sections"` // imported without their section
	Levels   int `json:"levels"`   // nested too deeply, not imported
}

// Parse reads a list. Nested folders join their top-level folder, and a
// source listed twice goes in the first.
func Parse(b []byte) (out []Source, rep Report, err error) {
	bad := errors.New("not_opml")
	d := xml.NewDecoder(bytes.NewReader(b))
	d.Strict = false
	d.CharsetReader = func(label string, r io.Reader) (io.Reader, error) { return r, nil }
	var folders []string // names of open outlines; "" for a source
	top := func() string {
		for _, f := range folders {
			if f != "" {
				return f
			}
		}
		return ""
	}
	seen, sections, skipped := map[string]bool{}, map[string]bool{}, map[string]bool{}
	root, closed := false, false
	for {
		tok, err := d.Token()
		if err == io.EOF {
			break
		}
		if err != nil {
			return nil, rep, bad
		}
		switch t := tok.(type) {
		case xml.StartElement:
			if !root {
				if !strings.EqualFold(t.Name.Local, "opml") {
					return nil, rep, bad
				}
				root = true
			}
			if !strings.EqualFold(t.Name.Local, "outline") {
				continue
			}
			a := map[string]string{}
			for _, at := range t.Attr {
				a[strings.ToLower(at.Name.Local)] = at.Value
			}
			name := a["title"]
			if name == "" {
				name = a["text"]
			}
			addr := strings.TrimSpace(a["xmlurl"])
			if addr == "" {
				folders = append(folders, trim(name))
				continue
			}
			section := top()
			depth := len(folders)
			folders = append(folders, "")
			switch {
			case seen[addr]:
				continue
			case depth > MaxLevels:
				rep.Levels++
				continue
			case len(out) == MaxSources:
				rep.Sources++
				seen[addr] = true
				continue
			}
			seen[addr] = true
			if section != "" && !sections[section] {
				if len(sections) == MaxSections {
					if !skipped[section] {
						skipped[section] = true
						rep.Sections++
					}
					section = ""
				} else {
					sections[section] = true
				}
			}
			out = append(out, Source{addr, clean.Text(name, clean.MaxText), section})
		case xml.EndElement:
			if strings.EqualFold(t.Name.Local, "outline") && len(folders) > 0 {
				folders = folders[:len(folders)-1]
			}
			closed = closed || strings.EqualFold(t.Name.Local, "opml")
		}
	}
	if !root || !closed {
		return nil, rep, bad
	}
	return out, rep, nil
}

func trim(s string) string {
	r := []rune(clean.Text(s, clean.MaxText))
	if len(r) > 100 {
		r = r[:100]
	}
	return strings.TrimSpace(string(r))
}

type outline struct {
	XMLName  xml.Name  `xml:"outline"`
	Text     string    `xml:"text,attr"`
	Title    string    `xml:"title,attr,omitempty"`
	Type     string    `xml:"type,attr,omitempty"`
	URL      string    `xml:"xmlUrl,attr,omitempty"`
	Children []outline `xml:",omitempty"`
}

// Write produces a list with sections as folders.
func Write(src []Source) []byte {
	var body []outline
	folder := map[string]int{}
	for _, s := range src {
		// Escaped once more, because titles are decoded once when read.
		text := strings.NewReplacer("&", "&amp;").Replace(s.Title)
		o := outline{Text: text, Title: text, Type: "rss", URL: s.URL}
		if s.Section == "" {
			body = append(body, o)
			continue
		}
		i, ok := folder[s.Section]
		if !ok {
			i = len(body)
			folder[s.Section] = i
			body = append(body, outline{Text: strings.ReplaceAll(s.Section, "&", "&amp;")})
		}
		body[i].Children = append(body[i].Children, o)
	}
	b, _ := xml.MarshalIndent(struct {
		XMLName xml.Name  `xml:"opml"`
		Version string    `xml:"version,attr"`
		Title   string    `xml:"head>title"`
		Body    []outline `xml:"body>outline"`
	}{Version: "2.0", Title: "YarrMatey subscriptions", Body: body}, "", "  ")
	return append([]byte(xml.Header), b...)
}
