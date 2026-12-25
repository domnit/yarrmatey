<img src="web/icon.svg" alt="" width="72">

# YarrMatey

A quiet feed reader for one person. A small Go server checks your feeds once a
day; an installable web app works from its own copy, so it opens at once and
works offline.

On a phone it works by touch. In a wide window the source list stays beside what
you read, and everything has a key: press `?` to see them.

## What it does

- **Catch up**: a card for each source with something new. Swipe right to mark
  it read, left to skip it.
- **Read in place**: long posts start short and open where they are. Posts turn
  grey as you scroll past them. Footnotes open under their line.
- **Read later**: saved posts stay on your device, and long ones open where you
  left off.
- **Listen**: any post can be read aloud, by a voice that runs on your own
  server. The sentence being said is marked; tap another to go to it. Keep the
  audio with a saved post to play it offline.
- **Videos**: YouTube and Vimeo play in the post, and go on in a small player
  when you scroll away.
- **Add a source** from a site's address or its feed's. It also suggests sites
  your sources link to.
- **Trials**: try a source for some days, then choose whether to keep it.
- **Sections**: group sources, by newest or by name. Mute the ones that
  shouldn't stand out.
- **Undo** for swipes, marking read and unsubscribing.
- **Stats**: what you open, when you read, and which sources you only skip or
  have gone quiet.
- **Take it with you**: import and export OPML, or download a backup with
  everything in Read later.
- **Private**: posts are stripped of scripts, and no other site's code runs in
  the page but a video's player, once you tap it.

## Try it

Needs Go 1.27, Node 22 and Make.

    make run

Open http://localhost:8080. It listens only on your own computer and keeps its
data in `data/`.

## Put it on a Sprite

Needs Python 3 and [flyctl](https://fly.io/docs/flyctl/install/), signed in
with `fly auth login`, in a Fly organization with Sprites 2 turned on and only
you in it. From a clean commit:

    scripts/deploy my-reader --create

Then open the address it prints on your phone, sign in to Fly, and choose
"Add to Home screen". Leave out `--create` to update. A deploy goes
back to the old version if the new one doesn't start, and otherwise removes it.
It saves no checkpoint of your data.

| To | Run |
|---|---|
| Check feeds hourly | `scripts/deploy my-reader --hourly` |
| Go back to a checkpoint, data included | `scripts/deploy my-reader --restore v3` |

After that, "Update the app" in Settings takes the newest `main`
that passed CI. A dot on Settings says when there is one.

An agent with only Fly's MCP tools can update it too, without your login; see
[AGENTS.md](AGENTS.md).

The Sprite must stay private: Fly's sign-in is the only lock. If its address is
made public, the app stops serving.

## Work on it

`make check` runs the checks, and `make hooks` runs the quick ones before every
commit. The rules that must never break are in
[AGENTS.md](AGENTS.md).

`reader` also has commands for the terminal: `import`, `export`, `removals`,
`restore` and `new-epoch`.
