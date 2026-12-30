package speak

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/kazzmir/opus-go/ogg"
	"github.com/kazzmir/opus-go/opus"
	"github.com/kazzmir/opus-go/resample"
)

// Dir is where scripts/deploy puts the voice.
const Dir = "/opt/yarrmatey/voice"

const (
	hz      = 24000 // Opus takes this, and it's above all the voice has
	frame   = hz / 50
	bitrate = 32000
	maxWAV  = 64 << 20 // about 25 minutes, where a piece takes 5
)

// Failures, for the app. None has any of the post in it.
var (
	ErrNothing = errors.New("nothing to say")
	ErrVoice   = errors.New("the voice failed")
)

// Here reports whether there is a voice in a folder.
func Here(dir string) bool {
	_, err := os.Stat(filepath.Join(dir, "engine"))
	return err == nil
}

// made is what's sent, and by which voice. It goes up when that changes, with
// CACHE in web/src/ui/spoken.ts.
const made = "spoken-2"

// Tag names what a cleaned post sounds like, by its text. The app works it out
// the same way, in web/src/core/engine.ts.
func Tag(post string) string {
	sum := sha256.Sum256([]byte(made + "\n" + post))
	return hex.EncodeToString(sum[:8])
}

// Post writes a cleaned post as speech, from its nth piece on. Each piece is a
// file that plays by itself, sent as soon as it's made. Before it come four
// numbers: its size in bytes, how long it is, about how long all that follows is,
// both in milliseconds, and the size of the list between them and it, which says
// when each sentence starts. After the last piece nothing follows, so that number
// is 0 only there. web/src/core/speech.ts reads this.
func Post(ctx context.Context, dir, post string, from int, w io.Writer) error {
	all := pieces(sentences(post))
	if len(all) == 0 {
		return ErrNothing
	}
	from = min(max(from, 0), len(all)-1)
	left := 0
	for _, p := range all[from:] {
		left += len(text(p))
	}
	var said, made int
	for i, p := range all[from:] {
		samples, rate, took, err := speak(ctx, dir, text(p))
		if err != nil {
			return err
		}
		ms := len(samples) * 1000 / rate
		n := len(text(p))
		said, made, left = said+n, made+ms, left-n
		follows := 0
		if from+i < len(all)-1 {
			follows = max(1, left*made/said)
		}
		if err := Send(w, samples, rate, follows, starts(p, took, len(samples), rate)); err != nil {
			return err
		}
	}
	return nil
}

// A Start is when a sentence starts in a piece, in milliseconds, and what it is
// in the post.
type Start struct {
	At   int
	Text string
}

func (s Start) MarshalJSON() ([]byte, error) { return json.Marshal([]any{s.At, s.Text}) }

// starts works out when each sentence starts from how many samples the engine
// says each took. If it cut them some other way, they get their share.
func starts(p []sentence, took []int, samples, rate int) []Start {
	sum := 0
	for _, n := range took {
		sum += n
	}
	exact, all := len(took) == len(p) && sum == samples, 0
	for _, s := range p {
		all += len(s.said)
	}
	out := []Start{}
	at, early := 0, -1
	for i, s := range p {
		start := at
		if early >= 0 {
			start = early
		}
		if s.shown != "" {
			out = append(out, Start{start * 1000 / rate, s.shown})
			early = -1
		} else if !s.ends { // "Quote." goes with what it's about
			early = start
		}
		if exact {
			at += took[i]
		} else {
			at += samples * len(s.said) / all
		}
	}
	return out
}

// Send writes one piece.
func Send(w io.Writer, samples []int16, rate, follows int, starts []Start) error {
	file, err := encode(samples, rate)
	if err != nil {
		return ErrVoice
	}
	list, err := json.Marshal(starts)
	if err != nil {
		return ErrVoice
	}
	head := make([]byte, 0, 16+len(list)+len(file))
	for _, n := range []int{len(file), len(samples) * 1000 / rate, follows, len(list)} {
		head = binary.BigEndian.AppendUint32(head, uint32(n))
	}
	_, err = w.Write(append(append(head, list...), file...))
	return err
}

var progress = regexp.MustCompile(`sample=(\d+)`)

// speak has the engine speak, and returns how many samples each sentence took as
// well, by its own count. The text can't be taken for one of its options,
// because of the space before it.
func speak(ctx context.Context, dir, text string) ([]int16, int, []int, error) {
	in := func(name string) string { return filepath.Join(dir, name) }
	r, w, err := os.Pipe()
	if err != nil {
		return nil, 0, nil, ErrVoice
	}
	defer r.Close()
	cmd := exec.CommandContext(ctx, in("engine"), "--vits-model="+in("voice.onnx"), "--vits-tokens="+in("tokens.txt"), "--vits-data-dir="+in("espeak-ng-data"),
		"--num-threads=4", "--output-filename=/dev/fd/3", " "+text)
	cmd.Env = []string{"LD_LIBRARY_PATH=" + in("lib")}
	cmd.Dir = dir
	cmd.ExtraFiles = []*os.File{w}
	var says bytes.Buffer
	cmd.Stdout = &says
	cmd.WaitDelay = time.Second
	if err := cmd.Start(); err != nil {
		w.Close()
		return nil, 0, nil, ErrVoice
	}
	w.Close()
	b, rerr := io.ReadAll(io.LimitReader(r, maxWAV))
	r.Close() // more than that, and it stops there
	if err := cmd.Wait(); err != nil || rerr != nil {
		return nil, 0, nil, ErrVoice
	}
	samples, rate, err := wav(b)
	var took []int
	for _, m := range progress.FindAllStringSubmatch(says.String(), -1) {
		n, _ := strconv.Atoi(m[1])
		took = append(took, n)
	}
	return samples, rate, took, err
}

// wav reads the one kind of file the engine writes: 16 bits, one channel.
func wav(b []byte) ([]int16, int, error) {
	if len(b) < 12 || string(b[:4]) != "RIFF" || string(b[8:12]) != "WAVE" {
		return nil, 0, ErrVoice
	}
	rate := 0
	for b = b[12:]; len(b) >= 8; {
		id, size := string(b[:4]), int(binary.LittleEndian.Uint32(b[4:]))
		if b = b[8:]; id == "data" {
			b = b[:min(size, len(b))]
			out := make([]int16, len(b)/2)
			for i := range out {
				out[i] = int16(binary.LittleEndian.Uint16(b[2*i:]))
			}
			if rate < 8000 || rate > 96000 || len(out) == 0 {
				return nil, 0, ErrVoice
			}
			return out, rate, nil
		}
		if id == "fmt " && size >= 16 && len(b) >= 16 {
			if binary.LittleEndian.Uint16(b[2:]) != 1 || binary.LittleEndian.Uint16(b[14:]) != 16 {
				return nil, 0, ErrVoice
			}
			rate = int(binary.LittleEndian.Uint32(b[4:]))
		}
		b = b[min(size+size%2, len(b)):]
	}
	return nil, 0, ErrVoice
}

// encode makes an Ogg Opus file.
func encode(samples []int16, rate int) ([]byte, error) {
	const to48 = 48000 / hz // Opus counts at 48 kHz, whatever it's given
	in := resample.Int16(samples, 1, rate, hz)
	e, err := opus.NewEncoder(hz, 1, opus.ApplicationVoIP)
	if err != nil {
		return nil, err
	}
	defer e.Close()
	if err := e.SetBitrate(bitrate); err != nil {
		return nil, err
	}
	skip, err := e.PreSkip()
	if err != nil {
		return nil, err
	}
	end := uint64(skip) + uint64(len(in))*to48
	for uint64(len(in))*to48 < end || len(in)%frame != 0 { // what the encoder holds back must come out too
		in = append(in, 0)
	}

	var out bytes.Buffer
	pw := ogg.NewPacketWriter(&out, 1)
	head := append([]byte("OpusHead"), 1, 1)
	head = binary.LittleEndian.AppendUint16(head, uint16(skip))
	head = binary.LittleEndian.AppendUint32(head, uint32(rate))
	head = append(head, 0, 0, 0)
	tags := append([]byte("OpusTags"), 0, 0, 0, 0, 0, 0, 0, 0)
	for i, p := range [][]byte{head, tags} { // each on a page of its own
		if err := pw.WritePacket(p, 0, i == 0, false); err != nil {
			return nil, err
		}
		if err := pw.Flush(); err != nil {
			return nil, err
		}
	}
	buf := make([]byte, 4000)
	for at := frame; at <= len(in); at += frame {
		n, err := e.Encode(in[at-frame:at], frame, buf)
		if err != nil {
			return nil, err
		}
		if err := pw.WritePacket(bytes.Clone(buf[:n]), min(uint64(at)*to48, end), false, at == len(in)); err != nil {
			return nil, err
		}
	}
	err = pw.Flush()
	return out.Bytes(), err
}

// Command is the speak command: a post on in, speech on out.
func Command(dir string, from int, in io.Reader, out io.Writer) error {
	b, err := io.ReadAll(io.LimitReader(in, 16<<20))
	if err != nil {
		return ErrVoice
	}
	return Post(context.Background(), dir, strings.ToValidUTF8(string(b), ""), from, out)
}
