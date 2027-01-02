# YarrMatey

A single-user RSS reader: a Go server and fetcher, and a Preact app that works
from its own copy of the data. The design is in the
[RSS reader spec](https://claude.ai/artifact/HJ857pb3gb9qFRm2SLY4pD) (private to
its owner).

## Rules that must never break

- Every outside request uses the guarded client in `internal/fetch/guard.go`.
  No flag, variable or build setting may loosen it. The server makes none; it
  starts `reader fetch`, `reader preview` or `reader speak`, and nothing else.
  The Sprite's own jobs, `update` and `backup`, are never started by the app.
- `reader fetch` and `reader preview` give up everything but internet sockets and
  files before they read anything, in `internal/confine`. Anything on a Sprite
  can use its control socket to become root, so they must never need it. The same
  controls answer at an address, so `RULES` in `scripts/deploy` keeps the `reader`
  account, which is the server's too, from every address that isn't on the internet
  but its own. On a Sprite without that, fetch and preview refuse to start.
  `reader speak` gives up every socket, and so does the voice it starts.
- Reads never change data.
- The screen never waits for the network.
- Feed text is cleaned by `internal/clean` before it is stored. Cleaned HTML
  enters the page in one component, `web/src/ui/Html.tsx`. Everything else is
  shown as text.
- No other site's code runs in the page. Embeds are remade as plain quotes, links
  and pictures in `internal/clean/embed.go`. The only frames are YouTube's and
  Vimeo's players, which `web/src/ui/video.ts` makes from a video's id once it's
  tapped. Of what they say, only how it's going is used.
- Feed addresses are secrets. Store and log fixed error codes and source ids,
  never addresses, network errors or response bodies.
- Only `internal/platform` talks to Sprites.

## Design

What the owner has asked for. Hold new work to it.

- **The screen shows, it doesn't tell.** No tips, no "pull to refresh", no
  button that only repeats a gesture. If something needs explaining, change it.
- **Gestures move the real thing.** It follows the finger, shows what's
  underneath, and what letting go will do appears as it goes. Until then it can
  be taken back. Things leave the way they came, or the way they were pushed.
- **One fluid motion.** Holding, sliding and letting go is a single gesture.
- **A menu opens beside what it's about**: its three dots, or the finger that's held there.
  Holding, sliding and letting go chooses, on all three dots, a section and what a card in
  Catch up shows. What asks for anything else, as for a name, a section or what to play, rises
  from the bottom.
- **Play, save and three dots** are beside an open post's title, always there and always in
  that order. Behind the dots is only what has no button. What tapping the title does, to open
  the original or to share it, isn't there again. Holding the text selects it, as anywhere.
- **The title comes back as a bar**, with its buttons, when scrolling back in a post. It is the
  title's own row, held at the top: it comes and goes with the finger, unfolds as its place
  gets there, and the next one comes in behind it. It isn't the title being there, so it
  changes nothing in what's read. Tapping it goes to where the post begins.
  In a wide window the buttons stay in the margin instead.
- **Undo, not "Are you sure?"** Undo puts back exactly what was there.
- **Read in place.** Posts start open in their source. Settings can have long ones start
  collapsed instead, shorter than the display, to open where they are: for all, on each
  device, and for one source, on every device. It changes nothing in a source while it's read. The title goes to the original,
  and has an arrow if that leaves the app. Only a saved post
  opens as its own screen: back keeps it, lifting it away at its end removes it.
  The source's name over it opens the source at that post, and back is the saved one.
- **Read means scrolled past.** Opening a source reads nothing, however long it's
  open. A post is read once its title was scrolled off the top, so a long one can be
  left half way. While its title shows, it's unread, however little there is under it.
  One that comes in from above, end first, is unread until its title was there. So is one
  that was marked unread half way, unless a later one is read. Opening the
  original doesn't read it. Those whose titles still show at the end take turns, in order, as
  it's scrolled on through the space there, the last one at its end. If there's nothing to
  scroll, the pull that closes the source reads them, and puts them back if it's taken back.
  A source that scrolls at all has the whole space to scroll. Only a title turns grey, never the text, which may still be being read. The space is just enough to stop a fling. Going back only closes the
  source. Catch up can mark a whole source read.
- **Saving a post in its source reads it**, however it's saved. On a card in Catch up
  it doesn't: what's done with the card decides that. Saving has no Undo, removing does.
- **A source is unread from one place on**, the New line. Reading a post passes all
  before it, so there are no gaps, and no marking single posts: one that's wanted
  later is saved. "Mark unread from here" puts the line at a post that was read.
  It stays there while the source is open. A grey Unread line goes along with what's read,
  and is gone where it would be on the New line. Once nothing's unread, it's under the last
  post and says All read, unless more have arrived. Both lie on the line that parts two posts,
  so they take no room.
- **What's passed over is offered, once.** Opened further down, at a headline or at
  what has just arrived, a button says how many new posts were skipped, and goes back
  to the first. It makes way while scrolling on, and is there again on scrolling up,
  at the end, and as a swipe begins to go back. In a wide window it stays. Left alone,
  they were skipped. Going back to them makes what was read since new again, until
  they're read too.
- **A link in a post opens as a post**, over it, if it's likely to lead to something to
  read: `web/src/core/links.ts` says which. It opens at once. If there's
  no article, it does what its title would and closes, or has a button for that if it took
  too long for the browser to allow it. It can be saved and read aloud as any post can,
  and unless it was saved, nothing of it is kept.
  So does one post on X or Bluesky, but for one that's quoted, whose text is there already,
  and one on Mastodon, on any server. What its author added under it comes along, but for X,
  which doesn't say. A video in one plays in the browser.
- **A title that leads to another site opens as a link in the post would**, as on a blog of
  links: `leadsAway` says when. One to the source's own site never does, whose text is here
  already. In what it opened, the title goes to the original.
- **What a link led to says how it was found**, once it's saved: "via" and the source it
  began in, on the line under its title, where it's open in Read later and nowhere else. The
  author gives way first, so it's one line. Tapping it shows every post on the way, from the
  source on, as they were then. Each opens, and a site that's no source yet has a plus. Only there can the credit be copied,
  the nearest first, with the names sources give themselves. What it was found through first counts, until it's removed and found anew.
- **A footnote opens under the line its number is on.** Its note is nowhere else.
- **Tapping a picture shows it large**, with what it says, its alt text, over its end on a
  translucent shade. A tap hides or shows that, however close it is. It's hidden on looking
  closer, and there again with all of the picture, unless it was put away. A small one
  that says nothing stays as it is. A link that leads to a picture opens the same way, over the
  small one that's here already; any other link stays a link. One that's cut off shows in full
  first. One finger is enough to look closer: two taps, or a tap and then holding and sliding.
  All of it showing, a swipe goes back. What turns out to be no picture goes to the browser.
- **How long a post takes** is under its title, on one line with when it was
  posted and who wrote it: 3h ago, 1 min read, author.
- **What sources link to** is only on Add a source, under everything.
- **Never move what's being read**, whatever arrives, loads or turns grey.
- **Oldest first**, for the posts of a source and on its card in Catch up.
- **One order for sources**, the list's: by section, unread ones first, then by the
  time the row shows. The button over the list puts it by name, to find one in.
- **Catch up is shuffled**, across sections too, and anew each time it starts over.
  One that's under way keeps its order, whatever arrives. Going back from a source
  that was opened there goes on to the next card, and skips what's still unread.
  With nothing new, and no trial to ask about, its button is off. A section's still
  goes through what was read.
- **A trial's end asks, and does nothing else.** The source stays until it's
  answered: Keep or Unsubscribe, the only words for it. It's asked after the
  posts, under the source's last one and on Catch up's last card, which has them
  all. There, right puts it off until tomorrow, left skips it as on any card, and
  no swipe answers. The row says "Keep?" until then, among the unread ones.
- **Dense lists.** One line a source, unread ones showing, the rest folded. The books over
  the list show every source, in every section, and lie on grey while they do. They're off
  again when the app starts over. What was read is folded by the time the list is back.
  If the list is beside it, what Catch up reads is folded at its end.
- **Leave the browser what it does well**, such as its menu on a held picture,
  link or title. So a title is a real link, everywhere.
- **Everything starts from the list.** On a phone, Catch up and Read later are
  side by side under it, for a thumb, and open over it as a source does. A swipe
  right goes back, on every screen but a card.
- **Holding a source selects it**, sliding on takes in those it passes, and then a
  tap adds or removes one. Its menu is behind its three dots, or a right click.
- **A long saved post opens where it was left**, unless that was its end. That's also
  where it was when it was saved, if it was open. It's the same on every device: the last one
  it was read on says where, and nothing moves in a post that's open.
- **Any open post can be read aloud**, by a play button beside its title, as
  podcasts are played. It shows how that's going, and spins until there's
  something to hear. The rest is only in the bar. All of it comes at once, so
  that the Sprite can sleep while it plays. The sentence that's being said is
  marked, and tapping one goes to it, or marks it and waits if the voice isn't
  there yet. The page goes along only if the last one was in sight.
- **Read later is the list of downloads.** Audio is kept on a device only while its
  post is there. What was played may come from the browser's cache, but nothing
  counts on that or says so. Listen later saves a post with its audio. Offline, only what's on
  the device has a play button.
- **A saved post follows its source**, though never while it's being read. If it was
  edited, its audio comes again. Until then the old one plays, says that it's old,
  and is followed as well as can be.
- **Play plays, unless something else is playing.** Then it asks: Play now, or Add to
  queue. What's interrupted comes right after, from where it was.
- **A video interrupts, too.** What was playing waits with its queue, and goes on once
  the video is over or put away, if it was playing. Videos themselves never queue: a phone
  in a pocket can't start one. One that's interrupted goes on from there the next time.
- **The queue lies on the player**, which works under it. A tap plays one now, its handle
  moves it, a swipe left removes it. Its button is there only if something's in it.
  Putting the player away clears it, with Undo.
- **Speed is a slider and the usual ones**, on the player too.
- **What's playing goes on when its post closes.** Its bar is under everything, or
  under the list in a wide window, has all its controls, and leads back to it, at the sentence
  that's being said. At its end the queue goes on, and the last one stays, to go back in or to save, until it's put
  away; the next time, it starts over. A video that plays goes
  there once it's out of sight, and back once it isn't, without starting over.
- **The app updates itself while nobody is looking**, once nothing would be lost by
  starting over: nothing is open, playing, scrolled, half decided or waiting for an Undo.
  Until then, a banner over the list has a button that takes it at once.
- **Stats say what happened**, from Settings: no scores, streaks or goals.
- **Few settings**, each a plain choice between things people would really pick.

In a wide window, and with keys:

- **The list stays, everything else opens beside it.** One readable column in
  the middle, with the buttons in its margin.
- **By touch it keeps the phone's sizes.** Everything pressed is at least 44 px,
  but for links in a post: `web/e2e/touch.spec.ts` measures it. Only with a
  mouse does it sit closer together.
- **Everything has a key**, and `web/src/ui/KeyList.tsx` lists it. Right is done
  and left is keep, everywhere. A button's tooltip says its key.
  By touch, nothing mentions keys until one is used.
- **One post is current**, always one that shows. The pointer, scrolling and
  keys all move it. Going on with `j` reads the post it leaves.
- **The focus shows and is never lost.** What closes gives it back; when
  something goes, it's on what took its place. The list is one stop for Tab.
- **The browser keeps its keys and its menu**, but for Undo and for the menu on
  a source.

## How it looks

All of it comes from the logo, `web/icon.svg`, and is named at the top of
`web/src/style.css`. `web/src/style.test.ts` checks it, contrast included.

- **Orange is what's new**: unread counts, the New line. The focus and Undo have
  it too. Where you are is ink, and what's open or on lies on grey, `--here`.
- **What you're about to do is filled with ink**: a swipe that will take, either
  way, and the one button to press next. In the dark that is near-white with dark
  words, `--bar` and `--on-bar`.
- **Links are blue**, `--link`, and never orange.
- **Only the logo is filled with orange**.
  Orange words on white are `--rust`. Greys are the ink, thinned.
- **Three corners**: `--tile` for icons, the app's and the sources' alike,
  `--corner` for what's pressed or typed in, `--sheet` for what lies on top.
- **Lines are cut square**, in icons too.
- **The logo shows once**, at the top of the list, and winks when pressed. In
  the dark, its patch is over the other eye. Offline, it wears an eye mask and
  frowns; no word says so. Its smile alone is only for being caught up.

## Working here

- `make check` runs everything CI does, except the secret scan (`make secrets`). `make run` serves the app at
  http://localhost:8080.
- Every commit runs `make quick`. Claude Code sessions turn that on; elsewhere,
  run `make hooks` once. Never skip it.
- Write the failing test first.
- A test earns its place by failing for a likely mistake that no other test
  catches. If you can't name the mistake, don't write it. Before adding one, look for
  one that already gets there, and extend that. When a change makes one redundant,
  remove it, and say which other covers it.
- Test in the cheapest place that can catch it: rules and sums in a unit test,
  `web/e2e` only for what needs a real browser, such as touch, layout, focus, playing,
  storage and being offline. A browser test takes seconds, a unit test
  milliseconds, so put its cases in a table there.
- A test's name claims only what it checks. Check what the owner would notice, not
  how it's done, and nothing that has to change with every change of taste.
- Browser tests run four at once, each worker with its own server, which `start`
  resets. So a test never counts on another. It waits for what it's waiting for, and
  for a fixed time only to see that nothing happens or that a motion is over. It goes
  to a place in the audio instead of listening up to it.
- Things settle in 200 ms: `SETTLE` in `web/src/ui/gestures.ts` and `--ease` in
  `web/src/style.css` must match. A gesture moves only `transform` and `opacity`.
- A title's row may be held at the top, so ask `titleAt` in `web/src/ui/bar.ts` where a title
  is, never the title. `BAR` there is how high the bar is.
- A window is wide from 900 px: `web/src/ui/wide.ts` and `style.css` must match.
- A screen's keys go through `useKeys` in `web/src/ui/keys.ts`, never its own
  listener.
- The voice is `VOICE` in `scripts/deploy`, which fetches it once, into
  `/opt/yarrmatey/voice`. Tests use stand-ins. Its engine has GPL code in it, so
  it stays a separate program, and out of this repository. Check a new voice's
  license: many come from recordings that are only for research.
- `internal/speak/text.go` cuts sentences where the engine does, by its rules, and
  `web/src/ui/Follow.tsx` finds them in the page. What one leaves out, so must the
  other. Raise `CACHE` in `web/src/ui/spoken.ts` and `made` in
  `internal/speak/speak.go` when what's sent changes, or the voice.
- Speech is asked for by a hash of its text, so the browser may cache it for good.
  Never send other text under that name. Nothing else in `/api` is cached.
- A picture always comes straight from its site, in an `<img>`, where even an SVG can't run
  anything. Never fetch one through the server, or put one in the page any other way.
- What a link leads to is in no source: its feed is 0, and its id is below 0, made from its
  address by `linkId` in `web/src/core/links.ts`, which can never change. The app sends its
  text along to save it, and to have it read aloud.
- What's read aloud is one stream from start to end, which `web/src/ui/audio.ts`
  feeds piece by piece. A phone stops a page in the background if its player goes
  from one file to the next, so never give it another in between.
  The next one in the queue goes into the same stream, after its end. Only a podcast
  is a file of its own.
- `web/src/sw.ts` can't share a module with the app; the build fails if it does.
- Raise `clean.Version` when the cleaner's output changes.
- Never edit a migration that has shipped; add one to `internal/store/schema.go`.
- `Version` in `internal/api/api.go` and `web/src/core/version.ts` must match.
  The server accepts the previous version too.

## Deploying

Every commit on `main` is deployed, as CI built it on its branch. So put there only what may go
live, and only when the owner says so. To do it, push the branch and start `land`, without
waiting for CI:

    gh api -X POST repos/domnit/yarrmatey/actions/workflows/land.yml/dispatches -f ref=main -f 'inputs[branch]=BRANCH'

GitHub then waits until the branch passed, puts that very commit on `main`, deploys it, and removes
a `claude/` branch. If `main` moved meanwhile, it's merged into the branch, and only `make quick` is
run on both together before that lands. All tests are run on `main` afterwards. So two branches
that only a browser test shows to clash can be live until it's fixed.

Follow that run to its end, and tell the owner how it went: it fails if anything on the way did,
deploy and later tests included, and its page says what and whether the branch is on `main`. After a conflict,
merge `main` into the branch, settle it and `land` again. If tests fail on `main` afterwards, a fix
comes before anything else. Don't push to the branch until it's over. Several can land at once.

A rule on GitHub, "main passes CI", takes only commits that passed `check`, from anyone. GitHub may
not let `land` change what's in `.github/workflows`: then push the commit that passed to `main` yourself.

`.github/workflows/deploy.yml` leaves the Sprite a link to the build, and starts its `update`
job, which is `UPDATE` in `scripts/deploy`. The link isn't trusted: the Sprite takes only the
newest commit on `main`, only if it's newer than what runs, and only a file with the SHA-256
that GitHub gives for that commit's build. Nothing is built there, so that no package's build
code runs beside the owner's data. The link works for a minute without a login, so never print
it. The job's last run is in `~/yarrmatey-update.log` on the Sprite.

To deploy `main` again, start the workflow:
`gh api -X POST repos/domnit/yarrmatey/actions/workflows/deploy.yml/dispatches -f ref=main`.
A build is gone after 90 days; re-running its `check` makes it again.

### Trying a branch

A branch can take main's place on the Sprite for a while, on a copy of the data. Do it only
when asked, and say first that what's read, saved or added meanwhile is lost with the copy.

1. Push the branch, with `main` merged into it, so that it knows the newest database.
2. Start the workflow. It waits until the branch passed CI, then deploys what CI built:
   `gh api -X POST repos/domnit/yarrmatey/actions/workflows/deploy.yml/dispatches -f ref=main -f 'inputs[branch]=BRANCH'`.
   From a computer with a `fly` login, `scripts/deploy <sprite> --branch` does it for a commit
   that isn't pushed.
3. Look at it on the devices. They start over from the copy. Starting the workflow again after
   a push starts from a fresh one.
4. It ends with the next deploy of `main`, whoever makes it: `land` the branch,
   or start the workflow without one. Devices start over from the real data.

The workflow is always main's, and `ref` is always `main`: only that can use the token, and
none of the branch's code runs beside it. Never let another branch use it. The branch's app does run as
`reader`, so a copy keeps the data from its mistakes, not from malice. Backups stay with the real
data. A branch that changes the version of the devices' storage, or of syncing, is refused, since
main couldn't take over from it: try that on another Sprite. Changes to `scripts/deploy` can't be tried
this way either, as main's is used.

### What it runs on

`scripts/connect-github` gives GitHub its token, and replaces it when it expires after a year.
Running a job and leaving it the link take `exec`, so the token can run anything on that one Sprite, and only `main`
may use it. The repository is public, and so is what a deploy
says: never name the Sprite or its organization there. When a deploy fails, its page says what to do.

The daily backup is `BACKUP` in `scripts/deploy`. Its last run is in `~/yarrmatey-backup.log`.
It takes its bucket from the connector it was given by name, which only the job knows. It
never deletes, reads back what it sent, and only then writes down that it worked, in
`/opt/yarrmatey/backup`. Never write a bucket or a connector's id in this repository.

An update keeps the data as it was, and puts it back if it goes back after
upgrading the database, which the version before couldn't open.

Deploy in any other way only when asked. `scripts/deploy <sprite>` builds on the computer it
runs on, from any commit, and needs a `fly` login. So do the first deploy, how often feeds are
checked, where backups go, and `--restore`. Without `--hourly`, feeds go back to being checked
daily.

With only Fly's MCP tools, `scripts/deploy --here --restore-backup` can be run in a clone on the
Sprite. That and `--restore` replace the owner's data, so ask first.
