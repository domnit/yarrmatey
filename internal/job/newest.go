package job

import (
	"context"
	"encoding/json"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/domnit/yarrmatey/internal/fetch"
	"github.com/domnit/yarrmatey/internal/store"
)

const (
	lookEvery = 10 * time.Minute // GitHub answers 60 times an hour, two of them for each look
	maxTitles = 50
	maxTitle  = 200
)

// look finds out whether main has a newer version that passed its tests, and
// what changed in it. scripts/deploy picks the same one. When there's no answer,
// the last one stays.
func (r *Runner) look(ctx context.Context) error {
	if r.Source == "" { // built by hand, not for a Sprite
		return nil
	}
	was, err := r.Store.Newest()
	if err != nil {
		return err
	}
	now := r.Store.Now()
	if was.From != r.Commit {
		was = store.Newest{From: r.Commit}
	} else if now.Sub(time.Unix(was.Tried, 0)) < lookEvery {
		return nil
	}
	was.Tried = now.Unix()
	if n, ok := r.newest(ctx); ok {
		n.From, n.Tried, n.Checked = r.Commit, was.Tried, was.Tried
		was = n
	}
	return r.Store.SetNewest(was)
}

func (r *Runner) newest(ctx context.Context) (n store.Newest, ok bool) {
	api := "https://api.github.com/repos/" + r.Source
	var passed struct {
		Runs []struct {
			Commit string    `json:"head_sha"`
			At     time.Time `json:"updated_at"`
		} `json:"workflow_runs"`
	}
	if !r.ask(ctx, api+"/actions/workflows/check.yml/runs?branch=main&event=push&status=success&per_page=1", &passed) || len(passed.Runs) == 0 {
		return n, false
	}
	var since struct {
		Status  string
		Total   int `json:"total_commits"`
		Commits []struct {
			Parents []struct{}
			Commit  struct{ Message string }
		}
	}
	if !r.ask(ctx, api+"/compare/"+r.Commit+"..."+passed.Runs[0].Commit, &since) {
		return n, false
	}
	if since.Status != "ahead" { // this one, or older, or not in its history
		return n, true
	}
	n.Passed, n.Changes = passed.Runs[0].At.Unix(), since.Total
	for i := len(since.Commits) - 1; i >= 0; i-- { // they come oldest first
		c := since.Commits[i]
		if len(c.Parents) > 1 { // a merge changes nothing itself
			n.Changes--
			continue
		}
		title, _, _ := strings.Cut(strings.TrimSpace(c.Commit.Message), "\n")
		if utf8.RuneCountInString(title) > maxTitle {
			title = string([]rune(title)[:maxTitle]) + "…"
		}
		if title != "" && len(n.Titles) < maxTitles {
			n.Titles = append(n.Titles, title)
		}
	}
	n.Changes = max(n.Changes, 1)
	return n, true
}

func (r *Runner) ask(ctx context.Context, addr string, v any) bool {
	res, err := r.Client.Get(ctx, addr, &fetch.Validators{})
	return err == nil && res.Status == 200 && json.Unmarshal(res.Body, v) == nil
}
