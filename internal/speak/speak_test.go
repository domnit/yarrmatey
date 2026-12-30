package speak

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"unicode/utf8"

	"github.com/kazzmir/opus-go/ogg"
	"github.com/kazzmir/opus-go/opus"
)

func TestText(t *testing.T) {
	for in, want := range map[string]string{
		`<h2>A heading</h2><p>One  two.</p><p>Three</p>`:                                                          "A heading.\nOne two.\nThree.",
		`<p>Said so.<sup data-note="1">1</sup> Yes</p><aside data-note="1"><p>A note</p></aside>`:                 "Said so. Yes.",
		`<p>E = mc<sup>2</sup></p>`:                                                                               "E = mc2.",
		`<p>Before</p><pre><code>rm -rf /</code></pre><p>Use <code>ls</code> now</p>`:                             "Before.\nUse ls now.",
		`<blockquote><p>First</p><p>Second</p></blockquote><p>After</p>`:                                          "Quote. First.\nSecond.\nEnd quote.\nAfter.",
		`<blockquote><img src="https://x.example/a.png"></blockquote>`:                                            "",
		`<ul><li>One<ul><li>Two</li></ul></li><li>Three;</li></ul>`:                                               "One.\nTwo.\nThree.",
		`<figure><img src="https://x.example/a.png" alt="A cat"><figcaption>Photo</figcaption></figure><p>Hi</p>`: "Hi.",
		`<p>See <a href="https://x.example/">https://www.x.example/a/b?c=d</a> for more</p>`:                      "See x.example for more.",
		`<table><tr><th>City</th><th>Rent</th></tr><tr><td>Oslo</td><td>9</td></tr></table>`:                      "City, Rent.\nOslo, 9.",
		`<p>He said “stop.”</p><p>Yay 🎉</p><p>🎉</p><p>***</p><p>20°</p>`:                                          "He said “stop.”\nYay.\n20°.",
		`<p>Dr. Jones vs. Mr. Smith, i.e. us. No. I see No. 10.</p>`:                                              "Dr Jones vs Mr Smith, that is, us. No. I see No 10.",
		`<p>The U.S. and J. R. Smith, e.g., in 1.5 days. Plan B. We</p>`:                                          "The U S and J R Smith, for example, in 1.5 days. Plan B. We.",
		`<p>a<br>b</p>loose <em>words</em>`:                                                                       "a.\nb.\nloose words.",
		`<p>--output-filename=/x</p>`:                                                                             "--output-filename=/x.",
		``:                                                                                                        "",
	} {
		if got := text(sentences(in)); got != want {
			t.Errorf("%s\n got %q\nwant %q", in, got, want)
		}
	}
}

func TestSplit(t *testing.T) {
	for in, want := range map[string]string{
		"One. Two? three! Four":                          "One.|Two?|three!|Four",
		"At 3 p.m. we left. It cost $3.50, etc. and so":  "At 3 p.m. we left.|It cost $3.50, etc. and so",
		"He said “stop.” She (Dr. No) left. “Yes.”":      "He said “stop.”|She (Dr. No) left.|“Yes.”",
		"The U.S. and J. R. Smith, i.e. Bob. Plan B. We": "The U.S. and J. R. Smith, i.e. Bob.|Plan B.|We",
		"Wait… what? Wait... What":                       "Wait… what?|Wait...|What",
		"":                                               "",
	} {
		if got := strings.Join(split(in), "|"); got != want {
			t.Errorf("%s\n got %q\nwant %q", in, got, want)
		}
	}
}

func TestPieces(t *testing.T) {
	line := "This sentence has about fifty letters in it, or so. "
	for name, post := range map[string]string{
		"paragraphs":   strings.Repeat("<p>"+strings.Repeat(line, 8)+"</p>", 60),
		"one":          "Short.",
		"no full stop": strings.Repeat("word ", 5000),
		"no spaces":    strings.Repeat("é", 9000),
		"one long":     strings.Repeat(line, 500),
	} {
		all := sentences(post)
		got := pieces(all)
		if !slices.Equal(slices.Concat(got...), all) {
			t.Errorf("%s: something was lost", name)
		}
		for i, p := range got {
			if n := len(text(p)); n > longest+limit || n == 0 || !utf8.ValidString(text(p)) {
				t.Errorf("%s: piece %d has %d bytes", name, i, n)
			}
		}
		if name != "one" && (len(text(got[0])) > limit+10 || len(got) > 16) || name == "one long" && len(text(got[0])) > 3*first {
			t.Errorf("%s: the first of %d has %d bytes", name, len(got), len(text(got[0])))
		}
	}
}

func TestStarts(t *testing.T) {
	p := sentences(`<p>Look. It <b>says</b> 🎉:</p><blockquote><p>One. Two</p></blockquote><p>See https://x.example/a</p>`)
	say := func(took ...int) string { b, _ := json.Marshal(starts(p, took, 6000, 1000)); return string(b) }
	if got, want := say(100, 200, 300, 1000, 2000, 400, 2000), `[[0,"Look."],[100,"It says 🎉:"],[300,"One."],[1600,"Two"],[4000,"See https://x.example/a"]]`; got != want {
		t.Errorf(" got %s\nwant %s", got, want)
	}
	// The engine cut it some other way.
	if got := starts(p, []int{6000}, 6000, 1000); len(got) != 5 || got[0].At != 0 || got[1].At < 300 || got[4].At < 3500 || got[4].At > 5000 {
		t.Error(got)
	}
	if b, _ := json.Marshal(starts(nil, nil, 0, 1000)); string(b) != "[]" {
		t.Error(string(b))
	}
}

// voice is a stand-in that says as many samples as the text has bytes, times a
// hundred, and writes down how it was called.
func voice(t *testing.T, script string) string {
	dir := t.TempDir()
	if script == "" {
		script = `for a; do printf '%s\n' "[$a]" >>calls; done
n=$((${#6} * 200))
le() { printf "\\$(printf %03o $(($1 & 255)))\\$(printf %03o $(($1 >> 8 & 255)))\\$(printf %03o $(($1 >> 16 & 255)))\\$(printf %03o $(($1 >> 24 & 255)))"; }
{ printf RIFF; le $((n + 36)); printf 'WAVEfmt '; le 16; printf '\001\000\001\000'; le 22050; le 44100; printf '\002\000\020\000data'; le $n; head -c $n /dev/zero; } >&3`
	}
	if err := os.WriteFile(filepath.Join(dir, "engine"), []byte("#!/bin/bash\nexport LC_ALL=C PATH=/usr/bin:/bin\n"+script), 0o755); err != nil {
		t.Fatal(err)
	}
	return dir
}

type piece struct {
	file       []byte
	ms, follow int
	starts     string
}

func parse(t *testing.T, b []byte) (out []piece) {
	for len(b) > 0 {
		n := func(i int) int { return int(binary.BigEndian.Uint32(b[4*i:])) }
		at := 16 + n(3)
		end := at + n(0)
		out = append(out, piece{b[at:end], n(1), n(2), string(b[16:at])})
		b = b[end:]
	}
	return
}

func TestPost(t *testing.T) {
	dir := voice(t, "")
	if !Here(dir) || Here(t.TempDir()) {
		t.Error("Here")
	}
	post := strings.Repeat("<p>"+strings.Repeat("This is a sentence of some length. ", 5)+"</p>", 10)
	var out bytes.Buffer
	if err := Post(context.Background(), dir, post, 0, &out); err != nil {
		t.Fatal(err)
	}
	all := parse(t, bytes.Clone(out.Bytes()))
	if len(all) < 3 {
		t.Fatalf("%d pieces", len(all))
	}
	if !strings.HasPrefix(all[1].starts, `[[0,"This is a sentence of some length."],[`) {
		t.Error(all[1].starts)
	}
	after := 0
	for i := len(all) - 1; i >= 0; i-- {
		p := all[i]
		if (p.follow == 0) != (i == len(all)-1) || p.follow < after*8/10 || p.follow > after*12/10 {
			t.Errorf("piece %d says %d follows, and %d does", i, p.follow, after)
		}
		after += p.ms
		if got := length(t, p.file); got < p.ms-1 || got > p.ms+1 {
			t.Errorf("piece %d plays for %d ms, not %d", i, got, p.ms)
		}
	}
	calls, _ := os.ReadFile(filepath.Join(dir, "calls"))
	if s := string(calls); !strings.Contains(s, "[--output-filename=/dev/fd/3]\n[ This is a") || strings.Contains(s, "<p>") {
		t.Errorf("%s", s)
	}

	// Cut off, it goes on from there.
	out.Reset()
	if err := Post(context.Background(), dir, post, 2, &out); err != nil {
		t.Fatal(err)
	}
	if rest := parse(t, bytes.Clone(out.Bytes())); len(rest) != len(all)-2 || !bytes.Equal(rest[0].file, all[2].file) {
		t.Errorf("%d pieces, not %d", len(rest), len(all)-2)
	}
	for _, from := range []int{-1, 99} {
		if err := Post(context.Background(), dir, "<p>Hi</p>", from, io.Discard); err != nil {
			t.Error(err)
		}
	}
}

func TestWhatFails(t *testing.T) {
	if err := Post(context.Background(), voice(t, ""), `<img src="https://x.example/a.png">`, 0, io.Discard); !errors.Is(err, ErrNothing) {
		t.Error(err)
	}
	for name, dir := range map[string]string{
		"none": t.TempDir(), "fails": voice(t, "exit 1"), "silent": voice(t, "exit 0"), "nonsense": voice(t, "echo nonsense >&3"), "endless": voice(t, "exec cat /dev/zero >&3"),
	} {
		var out bytes.Buffer
		if err := Post(context.Background(), dir, "<p>Hi</p>", 0, &out); !errors.Is(err, ErrVoice) || out.Len() > 0 {
			t.Errorf("%s: %v", name, err)
		}
	}
}

// length decodes a file to find how many milliseconds it plays for.
func length(t *testing.T, file []byte) int {
	t.Helper()
	r := ogg.NewPacketReader(bytes.NewReader(file))
	d, err := opus.NewDecoder(48000, 1)
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	pcm := make([]float32, 5760)
	skip, end, got := 0, 0, 0
	for i := 0; ; i++ {
		p, err := r.ReadPacket()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			t.Fatal(err)
		}
		if i == 0 {
			skip = int(binary.LittleEndian.Uint16(p.Data[10:]))
		}
		if i < 2 {
			continue
		}
		n, err := d.DecodeF32(p.Data, pcm, 5760, false)
		if err != nil {
			t.Fatal(err)
		}
		got += n
		if p.GranuleValid {
			end = max(end, int(p.GranulePosition))
		}
	}
	if got < end {
		t.Errorf("it has %d samples, and says %d", got, end)
	}
	return (end - skip) / 48
}

func TestTag(t *testing.T) { // web/src/core/engine.test.ts has the same one
	if got := Tag("<p>b7</p>"); got != "d0467606dacaf007" {
		t.Error(got)
	}
}
