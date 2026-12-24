package fetch

import (
	"bytes"
	"context"
	"encoding/binary"
	"image"
	"image/color"
	_ "image/gif"
	_ "image/jpeg"
	"image/png"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/domnit/yarrmatey/internal/clean"
	"golang.org/x/image/draw"
	_ "golang.org/x/image/webp"
	"golang.org/x/net/html"
)

const (
	maxCandidates = 6
	previewItems  = 5
	iconSize      = 64
	maxIconSide   = 1024
)

// Candidate is a feed offered while adding a source.
type Candidate struct {
	URL   string        `json:"url"`
	Title string        `json:"title"`
	Site  string        `json:"site"`
	Items []PreviewItem `json:"items"`
}

// PreviewItem is a cleaned headline.
type PreviewItem struct {
	Title     string `json:"title"`
	Excerpt   string `json:"excerpt"`
	Published int64  `json:"published"`
}

// links walks a page's <link> tags, giving each its full address.
func links(page []byte, base string, each func(rel []string, attrs map[string]string, href string)) {
	z := html.NewTokenizer(bytes.NewReader(page))
	for {
		switch z.Next() {
		case html.ErrorToken:
			return
		case html.StartTagToken, html.SelfClosingTagToken:
			t := z.Token()
			if t.Data != "link" && t.Data != "base" {
				continue
			}
			a := map[string]string{}
			for _, at := range t.Attr {
				a[at.Key] = at.Val
			}
			href := clean.URL(a["href"], base)
			if t.Data == "base" {
				if href != "" {
					base = href
				}
				continue
			}
			if href != "" {
				each(strings.Fields(strings.ToLower(a["rel"])), a, href)
			}
		}
	}
}

func has(list []string, s string) bool {
	for _, v := range list {
		if v == s {
			return true
		}
	}
	return false
}

func findFeeds(page []byte, base string) (out []Candidate) {
	seen := map[string]bool{}
	links(page, base, func(rel []string, a map[string]string, href string) {
		if !has(rel, "alternate") || seen[href] || len(out) == maxCandidates {
			return
		}
		switch strings.ToLower(strings.TrimSpace(strings.Split(a["type"], ";")[0])) {
		case "application/rss+xml", "application/atom+xml", "application/feed+json", "application/json", "application/xml", "text/xml":
			seen[href] = true
			out = append(out, Candidate{URL: href, Title: clean.Text(a["title"], clean.MaxText)})
		}
	})
	return
}

// Preview finds the feeds at a feed or site address, with their latest items.
func Preview(ctx context.Context, c *Client, addr string, now time.Time) ([]Candidate, error) {
	addr = strings.TrimSpace(addr)
	if rest, ok := strings.CutPrefix(addr, "feed://"); ok {
		addr = "https://" + rest
	}
	addr = strings.TrimPrefix(addr, "feed:")
	guess := !strings.Contains(addr, "://")
	if guess {
		addr = "https://" + addr
	}
	res, err := c.Get(ctx, addr, nil)
	if guess && err != nil && err != errBlocked {
		res, err = c.Get(ctx, "http://"+strings.TrimPrefix(addr, "https://"), nil)
	}
	if err != nil {
		return nil, err
	}
	if res.Status != http.StatusOK {
		return nil, statusError(res.Status)
	}
	feed, err := Parse(res.Body, res.FinalURL, now)
	if err == nil {
		return []Candidate{candidate(feed, res.FinalURL)}, nil
	}
	var out []Candidate
	last := err
	for _, f := range findFeeds(res.Body, res.FinalURL) {
		res, err := c.Get(ctx, f.URL, nil)
		if err != nil {
			last = err
			continue
		}
		if res.Status != http.StatusOK {
			last = statusError(res.Status)
			continue
		}
		feed, err := Parse(res.Body, res.FinalURL, now)
		if err != nil {
			last = err
			continue
		}
		cand := candidate(feed, f.URL)
		if cand.Title == "" {
			cand.Title = f.Title
		}
		out = append(out, cand)
	}
	if len(out) == 0 {
		return nil, last
	}
	return out, nil
}

func statusError(status int) error { return Error("http_" + strconv.Itoa(status)) }

func candidate(f *Feed, addr string) Candidate {
	c := Candidate{URL: addr, Title: f.Title, Site: f.Site, Items: []PreviewItem{}}
	for i := len(f.Items) - 1; i >= 0 && len(c.Items) < previewItems; i-- {
		it := f.Items[i]
		c.Items = append(c.Items, PreviewItem{it.Title, it.Excerpt, it.Published.Unix()})
	}
	return c
}

// FetchIcon returns a site's icon as a 64 px PNG, or nil.
func FetchIcon(ctx context.Context, c *Client, site string) []byte {
	var tries []string
	if res, err := c.Get(ctx, site, nil); err == nil && res.Status == http.StatusOK {
		var small []string
		links(res.Body, res.FinalURL, func(rel []string, a map[string]string, href string) {
			if strings.Contains(a["type"], "svg") || strings.HasSuffix(href, ".svg") {
				return
			}
			if has(rel, "apple-touch-icon") {
				tries = append(tries, href)
			} else if has(rel, "icon") {
				small = append(small, href)
			}
		})
		tries = append(tries[:min(len(tries), 1)], small[:min(len(small), 3)]...)
		site = res.FinalURL
	}
	if u, err := CheckURL(site); err == nil {
		tries = append(tries, u.Scheme+"://"+u.Host+"/favicon.ico")
	}
	for _, t := range tries {
		res, err := c.Get(ctx, t, nil)
		if err != nil || res.Status != http.StatusOK {
			continue
		}
		if icon, ok := convertIcon(res.Body); ok {
			return icon
		}
	}
	return nil
}

// convertIcon accepts PNG, JPEG, GIF, WebP and ICO, judged by content.
func convertIcon(b []byte) (out []byte, ok bool) {
	defer func() {
		if recover() != nil {
			out, ok = nil, false
		}
	}()
	img := decodeIcon(b, true)
	if img == nil {
		return nil, false
	}
	dst := image.NewRGBA(image.Rect(0, 0, iconSize, iconSize))
	r := img.Bounds()
	w, h := iconSize, iconSize
	if r.Dx() > r.Dy() {
		h = max(1, iconSize*r.Dy()/r.Dx())
	} else if r.Dy() > r.Dx() {
		w = max(1, iconSize*r.Dx()/r.Dy())
	}
	x, y := (iconSize-w)/2, (iconSize-h)/2
	draw.CatmullRom.Scale(dst, image.Rect(x, y, x+w, y+h), img, r, draw.Src, nil)
	var buf bytes.Buffer
	if png.Encode(&buf, dst) != nil {
		return nil, false
	}
	return buf.Bytes(), true
}

func decodeIcon(b []byte, allowICO bool) image.Image {
	if allowICO && len(b) > 6 && bytes.HasPrefix(b, []byte{0, 0, 1, 0}) {
		return decodeICO(b)
	}
	cfg, _, err := image.DecodeConfig(bytes.NewReader(b))
	if err != nil || cfg.Width < 1 || cfg.Height < 1 || cfg.Width > maxIconSide || cfg.Height > maxIconSide {
		return nil
	}
	img, _, err := image.Decode(bytes.NewReader(b))
	if err != nil {
		return nil
	}
	return img
}

func decodeICO(b []byte) image.Image {
	le := binary.LittleEndian
	var best []byte
	bestW := 0
	for i := range min(int(le.Uint16(b[4:])), 32) {
		e := 6 + 16*i
		if e+16 > len(b) {
			break
		}
		w := int(b[e])
		if w == 0 {
			w = 256
		}
		size, off := uint64(le.Uint32(b[e+8:])), uint64(le.Uint32(b[e+12:]))
		if off+size > uint64(len(b)) || size < 40 {
			continue
		}
		// The smallest image that covers 64 px, else the largest.
		if best == nil || bestW < iconSize && w > bestW || w >= iconSize && w < bestW {
			best, bestW = b[off:off+size], w
		}
	}
	if best == nil {
		return nil
	}
	if bytes.HasPrefix(best, []byte("\x89PNG")) {
		return decodeIcon(best, false)
	}
	return decodeDIB(best)
}

// decodeDIB reads the uncompressed bitmaps found inside ICO files.
func decodeDIB(b []byte) image.Image {
	le := binary.LittleEndian
	head, w, h, bpp := int(le.Uint32(b)), int(int32(le.Uint32(b[4:]))), int(int32(le.Uint32(b[8:])))/2, int(le.Uint16(b[14:]))
	if head < 40 || head > 200 || w < 1 || h < 1 || w > 256 || h > 256 || le.Uint32(b[16:]) != 0 {
		return nil
	}
	var pal []color.NRGBA
	pos := head
	switch bpp {
	case 1, 4, 8:
		n := int(le.Uint32(b[32:]))
		if n == 0 || n > 1<<bpp {
			n = 1 << bpp
		}
		for range n {
			pal = append(pal, color.NRGBA{b[pos+2], b[pos+1], b[pos], 255})
			pos += 4
		}
	case 24, 32:
	default:
		return nil
	}
	stride, maskStride := (w*bpp+31)/32*4, (w+31)/32*4
	pix, mask := b[pos:pos+stride*h], b[pos+stride*h:]
	img := image.NewNRGBA(image.Rect(0, 0, w, h))
	opaque := false
	for y := range h {
		row := pix[(h-1-y)*stride:]
		for x := range w {
			var c color.NRGBA
			switch bpp {
			case 32:
				c = color.NRGBA{row[x*4+2], row[x*4+1], row[x*4], row[x*4+3]}
				opaque = opaque || c.A != 0
			case 24:
				c = color.NRGBA{row[x*3+2], row[x*3+1], row[x*3], 255}
			default:
				v := int(row[x*bpp/8]>>(8-bpp-x*bpp%8)) & (1<<bpp - 1)
				if v < len(pal) {
					c = pal[v]
				}
			}
			img.SetNRGBA(x, y, c)
		}
	}
	// Without alpha, the mask says which pixels are clear.
	if !opaque && len(mask) >= maskStride*h {
		for y := range h {
			for x := range w {
				c := img.NRGBAAt(x, y)
				c.A = 255
				if mask[(h-1-y)*maskStride+x/8]>>(7-x%8)&1 == 1 {
					c.A = 0
				}
				img.SetNRGBA(x, y, c)
			}
		}
	}
	return img
}
