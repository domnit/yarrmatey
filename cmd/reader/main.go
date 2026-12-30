// Command reader is YarrMatey: a web server for the app, and the commands
// that fetch feeds and look after the database.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"github.com/domnit/yarrmatey/internal/api"
	"github.com/domnit/yarrmatey/internal/confine"
	"github.com/domnit/yarrmatey/internal/fetch"
	"github.com/domnit/yarrmatey/internal/job"
	"github.com/domnit/yarrmatey/internal/opml"
	"github.com/domnit/yarrmatey/internal/platform"
	"github.com/domnit/yarrmatey/internal/speak"
	"github.com/domnit/yarrmatey/internal/store"
	"github.com/domnit/yarrmatey/internal/webapp"
)

// Set by the build. Only one for a Sprite has a source: its owner/name on GitHub.
var commit, source = "development", ""

const usage = `usage: reader <command> [flags]

  serve      run the web server
  fetch      fetch feeds; --mode daily also makes the backup
  preview    find feeds at the address on standard input; --article reads the article there
  speak      read the post on standard input aloud, as sound on standard output
  import     subscribe to the OPML list on standard input
  export     print subscriptions as OPML
  removals   total what the cleaner removes from posts
  backup     copy the database to a file, and print how many sources it has
  restore    replace the database with a backup (stop the server first);
             --if-upgraded only if a newer version changed its structure since
  new-epoch  make every phone rebuild; run after restoring a checkpoint
  version    print the commit this was built from
`

func main() {
	log.SetFlags(0)
	if len(os.Args) < 2 {
		fmt.Fprint(os.Stderr, usage)
		os.Exit(2)
	}
	if err := command(os.Args[1], os.Args[2:]); err != nil {
		log.Print(err)
		os.Exit(1)
	}
}

func command(name string, args []string) error {
	fl := flag.NewFlagSet(name, flag.ExitOnError)
	if name == "fetch" || name == "preview" {
		if err := confine.Fetcher(); err != nil {
			return err
		}
	}
	if name == "speak" {
		if err := confine.Speaker(); err != nil {
			return err
		}
	}
	data := fl.String("data", "data", "folder for the database and its backups")
	switch name {
	case "serve":
		where := fl.String("platform", "sprite", "sprite, or local for this computer only")
		port := fl.Int("port", 8080, "port to listen on")
		origin := fl.String("origin", "", "the app's address, such as https://name.sprites.app")
		fl.Parse(args)
		return serve(*where, *port, *origin, *data)
	case "fetch":
		mode := fl.String("mode", "open", "open, manual, one or daily")
		feed := fl.Int64("feed", 0, "source id, for --mode one")
		fl.Parse(args)
		return fetchCommand(*data, *mode, *feed)
	case "preview":
		article := fl.Bool("article", false, "read the article there instead")
		fl.Parse(args)
		return preview(*article)
	case "speak":
		from := fl.Int("from", 0, "the piece to start with")
		voice := fl.String("voice", speak.Dir, "folder with the voice")
		fl.Parse(args)
		return speak.Command(*voice, *from, os.Stdin, os.Stdout)
	case "version":
		fmt.Println(commit)
		return nil
	case "backup", "restore":
		upgraded := new(bool)
		if name == "restore" {
			upgraded = fl.Bool("if-upgraded", false, "only if a newer version changed the database's structure since")
		}
		fl.Parse(args)
		if fl.NArg() != 1 {
			return fmt.Errorf("usage: reader %s --data <folder> <backup file>", name)
		}
		syscall.Umask(0o077)
		file, db := fl.Arg(0), database(*data)
		if name == "backup" {
			n, err := store.Copy(db, file)
			if err == nil {
				fmt.Println(n)
			}
			return err
		}
		if *upgraded {
			if newer, err := store.Upgraded(db, file); err != nil || !newer {
				if err == nil {
					fmt.Println("nothing to undo")
				}
				return err
			}
		}
		return store.Restore(file, db)
	case "import", "export", "removals", "new-epoch":
		fl.Parse(args)
	default:
		return errors.New(usage)
	}
	s, err := open(*data)
	if err != nil {
		return err
	}
	defer s.Close()
	switch name {
	case "new-epoch":
		return s.NewEpoch()
	case "import":
		return importCommand(s)
	case "export":
		list, err := s.Export()
		if err != nil {
			return err
		}
		_, err = os.Stdout.Write(opml.Write(list))
		return err
	}
	rows, err := s.Removals()
	for _, r := range rows {
		site := r.Site
		if site == "" {
			site = "-"
		}
		fmt.Printf("%6d  %-16s %-28s %s\n", r.Posts, r.Kind, site, r.Example)
	}
	return err
}

func database(dir string) string { return filepath.Join(dir, "reader.db") }

func open(dir string) (*store.Store, error) {
	syscall.Umask(0o077) // nobody else may read the data
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	return store.Open(database(dir))
}

func serve(where string, port int, origin, dir string) error {
	if err := confine.Server(); err != nil {
		return err
	}
	p, err := platform.New(where)
	if err != nil {
		return err
	}
	if p.Name() == "sprite" {
		if os.Geteuid() == 0 {
			return errors.New("refusing to run as root; run as the reader account")
		}
		u, err := url.Parse(origin)
		if err != nil || u.Scheme != "https" || u.Host == "" || u.Path != "" {
			return errors.New("--origin must be the app's https address, with no trailing slash")
		}
	}
	s, err := open(dir)
	if err != nil {
		return err
	}
	defer s.Close()
	if !p.Private() {
		log.Print("can't confirm this address is private; serving only a warning until that changes")
	}
	self, err := os.Executable()
	if err != nil {
		return err
	}
	if dir, err = filepath.Abs(dir); err != nil {
		return err
	}
	srv := &http.Server{
		Addr: p.Listen(port),
		Handler: api.New(api.Config{Store: s, Platform: p, Origin: p.Origin(origin, port), Assets: webapp.Files(), Commit: commit,
			Child: api.Command{Path: self, DataDir: dir}}),
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       time.Minute,
		IdleTimeout:       15 * time.Second, // idle connections would keep a Sprite awake
		MaxHeaderBytes:    32 << 10,
		ErrorLog:          log.New(io.Discard, "", 0), // it can quote requests
	}
	stop, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	go func() {
		<-stop.Done()
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		srv.Shutdown(ctx)
	}()
	log.Printf("YarrMatey %s listening on %s", commit, srv.Addr)
	if err := srv.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
		return errors.New("can't listen on that port")
	}
	return nil
}

func fetchCommand(dir, mode string, feed int64) error {
	m, ok := map[string]store.DueMode{"open": store.DueOpen, "manual": store.DueManual, "one": store.DueOne, "daily": store.DueAll}[mode]
	if !ok || (mode == "one") != (feed > 0) {
		return errors.New("--mode must be open, manual or daily, or one with --feed")
	}
	s, err := open(dir)
	if err != nil {
		return err
	}
	defer s.Close()
	lines := make(chan job.Line)
	done := make(chan struct{})
	go func() {
		defer close(done)
		for l := range lines {
			json.NewEncoder(os.Stdout).Encode(l)
		}
	}()
	r := job.Runner{Store: s, Client: fetch.New(), DataDir: dir, Emit: func(l job.Line) { lines <- l }, Commit: commit, Source: source}
	err = r.Run(context.Background(), m, feed)
	close(lines)
	<-done
	return err
}

func preview(article bool) error {
	addr, err := io.ReadAll(io.LimitReader(os.Stdin, 8<<10))
	if err != nil {
		return errors.New("no address")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 80*time.Second)
	defer cancel()
	var res api.PreviewResult
	if article {
		res.Article, err = fetch.Read(ctx, fetch.New().Pages(), string(addr))
	} else {
		res.Feeds, err = fetch.Preview(ctx, fetch.New(), string(addr), time.Now())
	}
	if err != nil {
		res.Error = "internal"
		var e fetch.Error
		if errors.As(err, &e) {
			res.Error = string(e)
		}
	}
	return json.NewEncoder(os.Stdout).Encode(res)
}

func importCommand(s *store.Store) error {
	b, err := io.ReadAll(io.LimitReader(os.Stdin, 5<<20))
	if err != nil {
		return err
	}
	list, report, err := opml.Parse(b)
	if err != nil {
		return errors.New("that isn't an OPML list")
	}
	valid := list[:0]
	refused := 0
	for _, x := range list {
		if u, err := fetch.CheckURL(x.URL); err == nil {
			x.URL = u.String()
			valid = append(valid, x)
		} else {
			refused++
		}
	}
	added, existing, err := s.Import(valid)
	if err != nil {
		return err
	}
	fmt.Printf("%d added, %d already there, %d refused, %d over the limits\n", added, existing, refused, report.Sources+report.Levels)
	return nil
}
