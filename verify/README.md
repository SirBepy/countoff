# verify/

A tracked (not gitignored) Playwright verify harness for countoff. Ten sessions each hand-wrote
substantially the same seed script into `.for_bepy/`, which is gitignored, and lost it. This lives
at top-level `verify/` on purpose, not `.claude/verify/`: `.claude/` is a directory people routinely
gitignore wholesale, and burying the anti-gitignore-loss harness there would repeat the exact bug
this exists to fix.

## Running the whole suite

`npm run verify` (or `node verify/run-all.cjs [--port N]`) runs every probe below in one
command, serially, against whatever dev server(s) and Firebase emulator are already up.
It discovers probes from disk and reads each one's default port straight out of this
file's own run-list, so it can't drift from the list the way a hand-written script would.
A probe whose server isn't reachable (or, for `collab-probe.cjs`, whose Firebase emulator
isn't reachable, or, for `bpm-window.cjs`, whose declared fixture file is missing) is
reported SKIPPED with the reason, never silently dropped. Pass/fail is decided from each
probe's exit code only. See `verify/run-all.cjs` for the exact rules.

Every probe below defaults to port 42210, the one dev-server port the suite expects up by
default (see .claude/todos/58-...). Each probe's own browser launch (`withBrowser` ->
`chromium.launch()`, never `launchPersistentContext`) gets a fresh, unnamed profile
directory per process, so two probes sharing 42210 never share IndexedDB even though
IndexedDB is per-origin - confirmed empirically 2026-09-25 (write a marker in one throwaway
probe run, read it back in a second separate one: the second saw no trace of the first's
database).
`share-cache-probe.cjs` has a second reason to want 42210 specifically, not just any shared
port: `cors.json` allowlists Storage GET requests from `http://localhost:42210` and the
production origins only, so it is the one localhost port a real cross-origin Storage fetch
will actually succeed from. `collab-probe.cjs` (talks to the Firebase emulator, not
production) and `viewing-as-probe.cjs`, `menu-probe.cjs` and the rest of the suite were
already on 42210 before this note was added.

## Running a probe

The dev server must already be running (`npm run dev`, or via `/supervised-run`). Then:

```
node verify/menu-probe.cjs [port]      # sheet menu, comments, drag, lanes - defaults to 42210
node verify/mobile-probe.cjs [port]    # phone touch/scroll/layout findings - defaults to 42210
node verify/desktop-check.cjs [port]   # 1440px layout regression - defaults to 42210
node verify/restore-race.cjs [port]    # snapshot-restore vs debounced-save race
node verify/floor-probe.cjs [port]     # cast, movements, the walk menu, the sheet cue lane
node verify/row-truncation-probe.cjs [port]  # a row cut mid-song stops its grid, lyric and blocks at the cut
node verify/setup-cuts-probe.cjs [port]  # setup step 1 shows only the timeline and start/end, a typed m:ss.mmm lands to the millisecond and survives a reload, and adding a cut runs no tempo scan
node verify/setup-beats-probe.cjs [port]  # setup step 2 nudges the anchor and tempo across a reload and never silently overwrites an already-approved tempo
node verify/setup-lyrics-probe.cjs [port]  # setup step 3 stops nagging a song marked as having no lyrics, keeps hand-placed lines put through a fit, and backfills the marker on an older project
node --experimental-strip-types verify/setup-lyrics-fit-unit.mjs  # direct unit test for src/lib/fit.ts's computeFit (no dev server, no port): the two-point scale/offset solve, same-line and same-srcTime rejection, an implausible-scale rejection, an identity fit, and a negative offset
node verify/undo-steps-unit.mjs  # direct unit test for the store's undo history (no dev server, no port): a fill or alternate is one undo step, never a phantom empty row, and clearing empty counts pushes no history
node verify/plural-unit.mjs  # direct unit test for plural() in src/lib/grid.ts (no dev server, no port): "1 song", "2 songs", never "1 songs"
node verify/qa2-probe.cjs [port]  # the 2026-12-25 QA round 2 defects: a deleted project stays deleted, a second lyrics paste appends, a lyric time types as typed, an export carries the last edit, Enter on a Home rename stays on Home, Play with no song refuses and says why, and an import lands where its reload does - defaults to 42210
node verify/tempo-unit.mjs  # direct unit test for todo pc-0069 (no dev server, no port): synthesised click tracks from 75 to 170 BPM read on the right octave at 20, 30 and 45s, and import and the Beats step agree on the same song
node verify/lyrics-unit.mjs  # direct unit test for src/lib/lrc.ts's line rules (no dev server, no port): a second paste appends, an untimed line is on no row, tap-to-sync times lines in pasted order, a double Add line makes one line
node verify/qa-high-probe.cjs [port]  # the 2026-12-24 QA highs: setup wizard play button and way home, a non-audio file no longer freezes the import, a restored backup opens in place and asks for the song, Escape closes modals - defaults to 42210
node --experimental-strip-types verify/dropped-work-unit.mjs  # direct unit test for src/lib/droppedWork.ts (no dev server, no port): which collections a newer device copy is missing from the cloud copy, the check that holds a sign-in push back
node verify/movement-probe.cjs [port]  # rehearse runway scroll/labels and the floor mini-map - defaults to 42210
node verify/turns-probe.cjs [port]     # move shapes and turns: a half turn keeps the facing and is chased until something undoes it, a full turn passes through the same angles and leaves nothing
node verify/boot-probe.cjs [port]      # empty-state routing to an already-pulled project, and whether the audio element and store survive a dev-mode hot reload
node verify/bpm-window.cjs [port]      # splitSongAt on a real multi-tempo file, checking each cut's segment gets its own re-measured bpm - needs fixture `.for_bepy/probe.mp3` (or env `BPM_WINDOW_AUDIO`)
node verify/collab-probe.cjs [port]   # the whole collaboration model against the REAL rules in the Firebase emulator: an owner's push, the song upload, invite by address, claiming it on the next sign-in, an outsider being refused, the join link, and a demotion landing - defaults to 42210, needs `firebase emulators:start --only auth,firestore,storage` running as well
node verify/comments-rule-probe.cjs [firestore-port]  # the shares/{token}/comments create rule against the REAL firestore.rules: an anonymous comment lands on an existing share and is refused under a made-up token or with an extra field - defaults to 8080, needs `firebase emulators:start --only auth,firestore,storage` running as well
node verify/stale-device-probe.cjs [port]  # a newer but poorer device copy is held back at sign-in and on its next edit, while a newer copy that only adds work still pushes - defaults to 42210, needs `firebase emulators:start --only auth,firestore,storage` running as well
node verify/csp-probe.cjs [port]       # a candidate Content-Security-Policy, injected as a header rather than shipped, raises no violation through boot, blob: song playback, a live lrclib.net search and a signed-in push with song upload; does NOT cover the real Google sign-in popup - defaults to 42210, needs `firebase emulators:start --only auth,firestore,storage` running as well
node verify/chair-probe.cjs [port]     # the focus chair's keyframes interpolate during playback, rescale with the floor, and don't move on a pre-keyframe project - defaults to 42210
node verify/crop-probe.cjs [port]      # a take's crop renders correctly (pixel-sampled) on both the editor monitor and rehearse's fixed-ratio box - defaults to 42210
node verify/runway-probe.cjs [port]    # the tracked 9-assertion probe: next song's moves, lyrics and counts show up on the runway ahead of the cut - defaults to 42210
node verify/share-cache-probe.cjs [port] [token]  # a shared link caches firestore/storage reads across reloads, and a corrupted cache falls back to a full re-fetch - defaults to 42210, needs a healthy link to Firebase Storage (the runner skips it when Storage answers slower than 1.5s)
node verify/share-probe.cjs [port]     # a read-only share view can't mutate or persist the project through any edit gesture or store call - defaults to 42210
node verify/take-backup-probe.cjs [port]  # footage never reaches Storage for an unshared project, and does for a shared one - defaults to 42210
node verify/take-error-probe.cjs [port] [token]  # the background take download refuses a 404 instead of caching the error page as footage, and still caches a good response - defaults to 42210
node verify/take-sharing-probe.cjs [port]  # duplicating a project shares its source take rather than copying the file, and deletes only the copy's own reference - defaults to 42210
node verify/video-probe.cjs [port]     # footage laid over a song: the clip track editor and rehearse's video layout - defaults to 42210
node verify/preload-probe.cjs [port]   # the next clip has its own element parked on its opening frame and the cut shows that very element (never a reload), also for a second cut into the take already on screen; the pool is the clip on screen plus one, a take only reachable over the network warms by metadata only, a cut onto slow footage lands without a seek storm, and a take whose file is on this device is never streamed back out of its uploaded url - defaults to 42210
node verify/timeline-zoom-probe.cjs [port]  # both timelines zoom the same way: a slider in the transport, a logarithmic range, ctrl+scroll still working, and every zoom change re-centring on the playhead on the clip track and the walk track alike - defaults to 42210
node verify/clip-times-probe.cjs [port]  # the video inspector as fields: a typed song time to the millisecond, the 0.01/0.1 step chip governing both carets and arrow keys, footage sync holding the clip still, a typed From trimming only the head, and the clamp at the take's first frame - defaults to 42210
node verify/viewing-as-probe.cjs [port]  # reading the app as one dancer: the sheet's fold and per-count override, the cue lane, the floor, rehearse, what a move placed under the lens is tagged with, and whether the choice survives a reload
```

`node verify/rehearse-shot.cjs [port|origin] [token]` is a screenshot tool, not an assertion probe -
it has no pass count. It loads a real share token (IndexedDB is per-origin, so localhost has no
projects of its own) and shoots the rehearse screen through a real play-through.

`node verify/viewer-measure.cjs [link] [seconds] [throttleKbps] [startAt] [mobile 0|1]` is a
measuring tool, not an assertion probe - it has no pass count either. It opens a real share link
in a fresh profile, optionally throttles the connection via CDP `Network.emulateNetworkConditions`,
plays the song, and prints one row per second plus a final `stallRuns` count: seconds with no frame
at the playhead (`readyState < 3` while the song plays and a clip covers it). That is the honest
"footage looks stuck" number - the app's own drift-correction seek keeps `currentTime` advancing
even on a stuck video, which is why the weaker `stuckRuns` count (frozen `currentTime`) is printed
only alongside it, never in place of it. This is what found, fixed and A/B-verified the 2026-09-10
viewer stall (28s vs 0s "no frame" at 3 Mbps from song start) - see .claude/todos/53-....

A different, older 45-assertion probe also named `runway-probe.cjs` covered the floor mini-map; it
has been rescued as `verify/movement-probe.cjs` above. The tracked `runway-probe.cjs` above is the
9-assertion song-lookahead probe, not that one.

## The collaboration probe needs a second server

`collab-probe.cjs` is the only probe here that talks to Firebase. It runs against the emulator
suite, never the real project, and it loads `firestore.rules` and `storage.rules` straight out of
this repo, so a rules mistake fails it rather than reaching production:

```
firebase emulators:start --only auth,firestore,storage
npm run dev -- --port 42210
node verify/collab-probe.cjs 42210
```

The app only talks to the emulator when the URL carries `?emulator=1` AND the build is a dev
build (`src/lib/firebase.ts`), so there is no path from a production bundle into it. That same
branch is where `window.__testSignIn` and `window.__testGet` live: the first seeds a signed-in
account without a Google popup, the second reads a document AS that account, which is the only
way to assert what the rules actually allow rather than what an admin connection can see.

**What a green run does not prove.** The emulator does not enforce indexes, so it cannot tell you
whether the collection-group index in `firestore.indexes.json` is deployed. The library query
(`collectionGroup('members').where('uid','==',...)`) needs it on the real project, and without it
every account's library comes back empty with an index error in the console.

## Where a probe writes screenshots

Always `screenshotDir('<label>')` from `harness.cjs`, which resolves to
`.for_bepy/screenshots/verify-<label>/` and creates it for you. Never build the path by hand.
A hand-built one reached two tracked probes on 2026-09-05 carrying the authoring session's own
`<pid>-<ticks>` id, so every later run wrote into a folder named after a session that had long
since ended, which the cleanup tooling treats as that session's to own and therefore never reclaims.
Nothing checks this: `readme-list-check.cjs` only verifies a probe is listed above, and no assertion
reads the path back, so a wrong directory fails silently and forever.

On the Mac, chromium comes from a playwright install kept outside this repo, so the harness
default (a Windows path) has to be overridden:

```
COUNTOFF_CHROMIUM_RESOLVER=~/.playwright-host/playwright-resolve.cjs node verify/floor-probe.cjs 5173
```

`verify/harness.cjs` is the shared module (`withBrowser`, `seedProject`, `readProject`,
`silentWav`, `phoneContext`/`desktopContext`, `hitPoint`, `tap`, `screenshotDir`,
`createChecklist`). `verify/fixtures.cjs` holds the shared seed project used by
the mobile/desktop pair. Write a new probe against the harness rather than re-deriving any of the
below.

## Gotchas the harness already owns

1. The app renders only a drop screen unless BOTH a project and an audio blob are in IndexedDB, so
   `seedProject` always writes both.
2. IndexedDB is db `countoff`, stores `project` / `audio` / `clips` / `takes`. The `project` and
   `audio` stores are keyed by the project's own `id`, **not** `current` (since commit `c2fd274`),
   and `localStorage['countoff.activeProjectId']` must name that project or boot finds nothing.
   `takes` is keyed by take id, not project id, and holds one video blob per take.
3. Seed order is clear -> reload -> seed -> reload. The app flushes its in-memory project on
   `pagehide`/`beforeunload`, so a seed written while the app is live gets overwritten by stale
   state on the next reload.
4. The store's save is debounced 400ms (`src/lib/store.ts`), so any assertion reading IndexedDB
   back must wait >= 500ms after a UI action; `readProject` already does.
5. Touch points need an `id`. Without `{ x, y, id: 1 }`, Chrome treats successive `touchMove`s as
   different fingers, never resolves the gesture into a scroll, and every swipe assertion reports
   `scrollTop` unchanged.
6. Hit-test before tapping: `elementFromPoint` must confirm the target owns the point, or a probe
   can report an app bug when it really tapped a `.block` or the sticky `.seg-head` instead of the
   empty cell it meant. `hitPoint`/`tap` already do this.
7. `document.querySelector('.scroll')` is the move rail, not the sheet, because the rail renders
   first. Use `.main .scroll`.
8. Chrome eats the click of the first tap inside a scroller it has just flung, at any delay. Only
   `mobile-probe.cjs` flings, and its `reset()` already settles the scroller (it zeroes `scrollTop`
   and waits 700ms) before every gesture that follows.
9. The dev server binds IPv6, so `127.0.0.1` refuses and `localhost` works.
10. A seeded project with `blocks: []` boots into the setup wizard, not the sheet
    (`landingView` in `src/lib/openProject.ts` routes on `blocks.length === 0` unless the
    project carries `setupDone: true`). `seedProject` waits for
    `.counts, .drop` and neither ever appears, so the seed times out 15 seconds later with no hint
    that the project shape is what did it. Give every fixture at least one block and the move it
    names, even when the probe has nothing to do with the sheet.
