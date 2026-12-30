// Package store is the database: sources, items, read state and everything
// the phone syncs. Every change is one transaction that also assigns the
// revision numbers syncing relies on.
package store

import (
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"time"

	_ "modernc.org/sqlite"
)

var (
	ErrExists  = errors.New("exists")
	ErrInvalid = errors.New("invalid")
)

// Store is safe for use by several programs at once.
type Store struct {
	db, read *sql.DB
	path     string
	Now      func() time.Time
}

func connect(path, extra string) (*sql.DB, error) {
	return sql.Open("sqlite", "file:"+(&url.URL{Path: path}).EscapedPath()+"?_pragma=busy_timeout(15000)&_pragma=foreign_keys(1)&_pragma=secure_delete(1)&"+extra)
}

// Open opens or creates the database and brings its structure up to date.
func Open(path string) (*Store, error) {
	db, err := connect(path, "_pragma=journal_mode(WAL)&_pragma=synchronous(NORMAL)&_txlock=immediate")
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	s := &Store{db: db, path: path, Now: time.Now}
	if err := s.migrate(); err != nil {
		db.Close()
		return nil, err
	}
	if s.read, err = connect(path, "_pragma=query_only(1)"); err != nil {
		db.Close()
		return nil, err
	}
	s.read.SetMaxOpenConns(4)
	return s, nil
}

func (s *Store) Close() error {
	s.read.Close()
	return s.db.Close()
}

func (s *Store) migrate() error {
	return s.write(func(t *tx) error {
		var v int
		if err := t.QueryRow(`PRAGMA user_version`).Scan(&v); err != nil {
			return err
		}
		if v > len(migrations) {
			return fmt.Errorf("database is from a newer version (%d)", v)
		}
		for ; v < len(migrations); v++ {
			if _, err := t.Exec(migrations[v]); err != nil {
				return fmt.Errorf("migration %d: %w", v+1, err)
			}
			if _, err := t.Exec(fmt.Sprintf(`PRAGMA user_version = %d`, v+1)); err != nil {
				return err
			}
		}
		_, err := t.Exec(`INSERT OR IGNORE INTO settings (id, epoch) VALUES (1, ?)`, token())
		return err
	})
}

func token() string {
	b := make([]byte, 16)
	rand.Read(b)
	return hex.EncodeToString(b)
}

type tx struct {
	*sql.Tx
	err error
}

// rev hands out the next revision. Each changed row gets its own, so a sync
// can stop and resume at any row.
func (t *tx) rev() (n int64) {
	if err := t.QueryRow(`UPDATE settings SET rev = rev + 1 RETURNING rev`).Scan(&n); err != nil && t.err == nil {
		t.err = err
	}
	return
}

func (s *Store) write(f func(*tx) error) error {
	raw, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer raw.Rollback()
	t := &tx{Tx: raw}
	if err := f(t); err != nil {
		return err
	}
	if t.err != nil {
		return t.err
	}
	return raw.Commit()
}

// NewEpoch tells every phone to discard its copy. Run it after restoring any
// backup or checkpoint, before the server starts.
func (s *Store) NewEpoch() error {
	return s.write(func(t *tx) error {
		_, err := t.Exec(`UPDATE settings SET epoch = ?, lock_token = '', lock_until = 0`, token())
		return err
	})
}

// Epoch returns the database's identity.
func (s *Store) Epoch() (e string, err error) {
	err = s.read.QueryRow(`SELECT epoch FROM settings`).Scan(&e)
	return
}

const lockFor = 6 * time.Minute

// Lock takes the fetch lock, unless a live run holds it.
func (s *Store) Lock() (holder string, ok bool, err error) {
	holder = token()
	now := s.Now()
	res, err := s.db.Exec(`UPDATE settings SET lock_token = ?, lock_until = ? WHERE lock_until <= ?`,
		holder, now.Add(lockFor).Unix(), now.Unix())
	if err != nil {
		return "", false, err
	}
	n, _ := res.RowsAffected()
	return holder, n == 1, nil
}

func (s *Store) Renew(holder string) error {
	_, err := s.db.Exec(`UPDATE settings SET lock_until = ? WHERE lock_token = ?`, s.Now().Add(lockFor).Unix(), holder)
	return err
}

func (s *Store) Unlock(holder string) error {
	_, err := s.db.Exec(`UPDATE settings SET lock_token = '', lock_until = 0, last_run = ? WHERE lock_token = ?`, s.Now().Unix(), holder)
	return err
}

// SetDiskLow records whether items are being dropped for lack of space.
func (s *Store) SetDiskLow(low bool) error {
	_, err := s.db.Exec(`UPDATE settings SET disk_low = ?`, low)
	return err
}

const backupsKept = 7

// Backup writes a checked copy of the database and keeps the last seven.
func (s *Store) Backup(dir string) (string, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", err
	}
	path := filepath.Join(dir, s.Now().UTC().Format("reader-20060102.db"))
	tmp := path + ".tmp"
	os.Remove(tmp)
	defer os.Remove(tmp)
	if _, err := s.db.Exec(`VACUUM INTO ?`, tmp); err != nil {
		return "", err
	}
	if err := check(tmp); err != nil {
		return "", err
	}
	if err := os.Rename(tmp, path); err != nil {
		return "", err
	}
	files, _ := filepath.Glob(filepath.Join(dir, "reader-*.db"))
	sort.Strings(files)
	for len(files) > backupsKept {
		os.Remove(files[0])
		files = files[1:]
	}
	return path, nil
}

// Copy writes a checked copy of the database at from, which may be in use and
// which it doesn't upgrade. It says how many sources are in it.
func Copy(from, to string) (sources int, err error) {
	src, err := connect(from, "mode=ro")
	if err != nil {
		return 0, err
	}
	defer src.Close()
	tmp := to + ".tmp"
	os.Remove(tmp)
	defer os.Remove(tmp)
	if _, err := src.Exec(`VACUUM INTO ?`, tmp); err != nil {
		return 0, err
	}
	if err := check(tmp); err != nil {
		return 0, err
	}
	if err := src.QueryRow(`SELECT count(*) FROM feeds WHERE erased = 0`).Scan(&sources); err != nil {
		return 0, err
	}
	return sources, os.Rename(tmp, to)
}

// Upgraded reports whether the database's structure is newer than a copy's, so
// that the version which made the copy can't open it.
func Upgraded(path, since string) (bool, error) {
	version := func(p string) (v int, err error) {
		db, err := connect(p, "mode=ro")
		if err != nil {
			return 0, err
		}
		defer db.Close()
		err = db.QueryRow(`PRAGMA user_version`).Scan(&v)
		return
	}
	now, err := version(path)
	if err != nil {
		return false, err
	}
	was, err := version(since)
	return now > was, err
}

func check(path string) error {
	db, err := connect(path, "mode=ro")
	if err != nil {
		return err
	}
	defer db.Close()
	var res string
	if err := db.QueryRow(`PRAGMA integrity_check`).Scan(&res); err != nil {
		return err
	}
	if res != "ok" {
		return errors.New("copy failed its integrity check")
	}
	return db.QueryRow(`SELECT epoch FROM settings`).Scan(&res)
}

// Restore replaces the database at target with a checked copy, under a new
// epoch. Nothing may have target open.
func Restore(from, target string) error {
	if err := check(from); err != nil {
		return err
	}
	tmp := target + ".restore"
	os.Remove(tmp)
	defer os.Remove(tmp)
	src, err := connect(from, "mode=ro")
	if err != nil {
		return err
	}
	_, err = src.Exec(`VACUUM INTO ?`, tmp)
	src.Close()
	if err != nil {
		return err
	}
	db, err := connect(tmp, "")
	if err != nil {
		return err
	}
	_, err = db.Exec(`UPDATE settings SET epoch = ?, lock_token = '', lock_until = 0`, token())
	db.Close()
	if err != nil {
		return err
	}
	os.Remove(target + "-wal")
	os.Remove(target + "-shm")
	return os.Rename(tmp, target)
}
