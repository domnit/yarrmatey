# YarrMatey

A single-user RSS reader: a Go server and fetcher, and a Preact app that works
from its own copy of the data. The design is in the
[RSS reader spec](https://claude.ai/artifact/HJ857pb3gb9qFRm2SLY4pD) (private to
its owner).

## Rules that must never break

- Every outside request uses the guarded client in `internal/fetch/guard.go`.
  No flag, variable or build setting may loosen it. The server makes none; it
  starts `reader fetch` or `reader preview`.
- Reads never change data.
- The screen never waits for the network.
- Feed text is cleaned by `internal/clean` before it is stored. Cleaned HTML
  enters the page in one component, `web/src/ui/Html.tsx`. Everything else is
  shown as text.
- Feed addresses are secrets. Store and log fixed error codes and source ids,
  never addresses, network errors or response bodies.
- Only `internal/platform` talks to Sprites.

## Working here

- `make check` runs everything CI does, except the secret scan (`make secrets`). `make run` serves the app at
  http://localhost:8080.
- Write the failing test first.
- Things settle in 200 ms: `SETTLE` in `web/src/ui/gestures.ts` and `--ease` in
  `web/src/style.css` must match. A gesture moves only `transform` and `opacity`.
- Nothing on the screen explains how to use it: no tips, no "pull to refresh".
  Show what a gesture does by moving the real thing.
- Raise `clean.Version` when the cleaner's output changes.
- Never edit a migration that has shipped; add one to `internal/store/schema.go`.
- `Version` in `internal/api/api.go` and `web/src/core/version.ts` must match.
  The server accepts the previous version too.

## Deploying

Deploy only when asked. With a `fly` login, run `scripts/deploy <sprite>`.
Without one, use Fly's MCP tools:

1. Push to `main` and wait for CI to pass. The script refuses anything else.
2. Find the Sprite with `list_sprites`; ask if it isn't obvious which one.
3. Make one `exec` call on it, with the commit to deploy:

       ["bash", "-c", "set -e; d=$(mktemp -d); trap 'rm -rf $d' EXIT; git clone -q https://github.com/domnit/yarrmatey $d; cd $d; git checkout -q COMMIT; scripts/deploy --here 2>&1"]

It builds there, checks for known holes, saves a checkpoint, switches over, goes
back if the new version isn't the one answering, and checks that the address is
still private. It worked only if the last line starts with `Done:`.

- Without `--hourly`, feeds go back to being checked daily.
- If the reply is lost, read `/opt/yarrmatey/history` and
  `readlink /opt/yarrmatey/current` before running it again.
- The first deploy and `--restore` need a `fly` login. Restoring also rewinds
  the owner's data, so ask first.
