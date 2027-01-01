<img src="web/icon.svg" alt="" width="72">

# YarrMatey

A quiet feed reader for one person. A small Go server checks your feeds once a
day; an installable web app works from its own copy, so it opens at once and
works offline.

On a phone it works by touch. In a wide window the source list stays beside what
you read, and everything has a key: press `?` to see them.

## What it does

- **Catch up**: a card for each source with something new, shuffled. Swipe right to mark
  it read, left to skip it.
- **Read later**: saved posts stay on your device, to read offline.
- **Listen**: any post can be read aloud, by a voice that runs on your own
  server.
- **Trials**: try a source for some days, then choose whether to keep it.
- **Private**: no other site's code runs in the page but a
  video's player, once you tap it.

## Try it

Needs Go 1.27, Node 22 and Make.

    make run

Open http://localhost:8080. It listens only on your own computer and keeps its
data in `data/`. It can't read posts aloud unless the voice is installed, which
deploying does.

## Put it on a Sprite

Needs Python 3 and [flyctl](https://fly.io/docs/flyctl/install/), signed in
with `fly auth login`, in a Fly organization with Sprites 2 turned on and only
you in it. From a clean commit:

    scripts/deploy my-reader --create

Then open the address it prints on your phone, sign in to Fly, and choose
"Add to Home screen". Leave out `--create` to update. A deploy goes
back to the old version if the new one doesn't start, and otherwise removes it.
It saves no checkpoint of your data.

The first deploy also downloads the voice that reads posts aloud, an English
one, and later ones keep it. It goes in `/opt/yarrmatey/voice`.

| To | Run |
|---|---|
| Check feeds hourly | `scripts/deploy my-reader --hourly` |
| Try a commit on a copy of your data, until the next deploy | `scripts/deploy my-reader --branch` |
| Back up every day to a bucket | `scripts/deploy my-reader --backup-to my-connector` |
| Put the newest backup back | `scripts/deploy my-reader --restore-backup` |
| Go back to a checkpoint, data included | `scripts/deploy my-reader --restore v3` |

### Deploy every commit

With [gh](https://cli.github.com) signed in too, let GitHub do it:

    scripts/connect-github my-reader --org my-org

From then on, each commit on `main` goes on the Sprite, as CI built it on its branch.
In the repository's settings, add a ruleset for `main` that requires the status check
`check`, from GitHub Actions: nothing is tested again on `main`. GitHub gets
a token that can only run things on that Sprite, which only `main` can use. It lasts a year;
run the same command again to replace it. If a deploy fails, its page on GitHub says
what to do, and GitHub mails you if you've turned that on for Actions in its settings.

To put a branch on `main` once it passes, run the `land` workflow on GitHub with its name.
If it conflicts or fails, so does that run, and GitHub tells who started it.
To try a branch first, run the `deploy` workflow on GitHub with its name. It works on a
copy of your data, which is gone once `main` is deployed again.

The app takes a new version by itself while it's in the background, or from
Settings, which has a dot when there is one.

The Sprite must stay private: Fly's sign-in is the only lock. If its address is
made public, the app stops serving.

### Backups

The last seven days are always kept on the Sprite. To have them elsewhere too, add
an S3-compatible bucket as a connector in Fly's dashboard, let the Sprite use it,
and give its name to `--backup-to`. Later deploys and updates keep that, and `none` stops it.
Settings says when the last one was made, and the list says if they stop.

The files have your feeds' full addresses, so keep the bucket private, with encryption on.
Nothing here deletes them, so give the bucket a rule that does, such as Backblaze B2's
lifecycle settings: hide after 90 days, delete 30 days later. With Object Lock and a
default retention, not even someone on the Sprite can delete them before.

If the Sprite is lost, make a new one, let it use the connector, and say where to look:

    scripts/deploy my-reader --create
    scripts/deploy my-reader --restore-backup --backup-to my-connector

An older one goes by its name in the bucket, after `--restore-backup`. What was
there before is kept on the Sprite. Without Fly, download one, unpack it with
`gunzip`, and put it in place with `reader restore`.

## Work on it

`make check` runs the checks, and `make hooks` runs the quick ones before every
commit. The rules that must never break are in
[AGENTS.md](AGENTS.md).

`reader` also has commands for the terminal: `import`, `export`, `removals`,
`backup`, `restore` and `new-epoch`.
