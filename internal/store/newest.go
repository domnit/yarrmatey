package store

import "encoding/json"

// Newest is the newest version of the app that could be put here, as seen from
// the one that looked.
type Newest struct {
	From    string   `json:"from"`              // the commit that looked
	Tried   int64    `json:"tried"`             // when it last looked
	Checked int64    `json:"checked"`           // when it last got an answer
	Passed  int64    `json:"passed,omitempty"`  // when the newest passed its tests
	Changes int      `json:"changes,omitempty"` // how many it has that this doesn't
	Titles  []string `json:"titles,omitempty"`  // of those, the newest first, up to a limit
}

func (s *Store) Newest() (n Newest, err error) {
	var b []byte
	if err = s.read.QueryRow(`SELECT newest FROM settings`).Scan(&b); err == nil {
		err = json.Unmarshal(b, &n)
	}
	return
}

func (s *Store) SetNewest(n Newest) error {
	b, err := json.Marshal(n)
	if err == nil {
		_, err = s.db.Exec(`UPDATE settings SET newest = ?`, string(b))
	}
	return err
}
