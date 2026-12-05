# Lyrics window ("B")

The lyric page in its own native window, in place of RefinedNowPlayingNext (RNPN) inside NCM's
page. RNPN's page costs about half a core while it is open (NCM's Chromium redraws a React page with
a live backdrop blur and per-line filters). The same page drawn by WebKit with compositor-only
animations and a background blurred once costs a fraction of that. NCM's own window sits covered
behind it and stops drawing.

Config `mac.lyricsWindow` (default `'true'`). With `'false'`, RNPN and the `compat-rnp-*`
preludes load as before.

## Pieces

```
NCM page ── lyrics-bridge.js (prelude) ──Runtime.addBinding / Runtime.evaluate── injector (Node)
                                                                                     │ stdin/stdout, JSON lines
                                                                       BNCMLyrics (Swift, resources/lyrics/)
                                                                                     │ WKScriptMessageHandler / evaluateJavaScript
                                                                       web page (resources/lyrics/web/, bncm://app/)
```

- **Bridge** (`src/prelude/lyrics-bridge.js`): reads NCM's redux store and native events and runs
  commands in NCM's page. It holds no UI, and it posts nothing while the window is closed, except the
  request to open it.
- **Injector** (`src/lyrics-window.mjs`): adds the binding to NCM's main page and starts the host the
  first time the window is opened. It relays messages and stops the host when NCM goes away.
- **Host** (`native/lyrics-host/main.swift`, prebuilt universal binary `resources/lyrics/BNCMLyrics`):
  owns the window and its frame, serves the page and its assets from `bncm://app/`, downloads covers,
  renders the blurred background once per cover and size, and keeps the settings file.
- **Page** (`resources/lyrics/web/`): everything you see. It runs RNPN's layout, lyric parser, clock
  and animations itself. Besides the lyrics it has the 百科 / 相似推荐 / 评论 panels (`js/panels/`),
  the settings popover (`js/settings-ui.js`), the ··· menu (`js/menu.js`) and copy mode
  (`js/copy-mode.js`). Each loads its code and stylesheet the first time it is used.

## Messages

Every message is one JSON object.

### Bridge → page

| `t` | Fields | When |
|---|---|---|
| `open` | `frame`, `fullscreen`, `version` | The user asked for the lyric page (any entry point). The injector adds `version`. |
| `hello` | | The bridge booted, or was asked to say hello again. |
| `snapshot` | `track`, `playing`, `liked`, `mode`, `volume`, `roaming`, `frame`, `fullscreen`, `dislikeIcon` | Reply to `c:"snapshot"`. |
| `track` | `id`, `playId`, `title`, `alias`, `trans`, `artists[{id,name}]`, `album{id,name}`, `duration` (s), `quality` (NCM's number as a string), `qualityName`, `envSound`, `fileType`, `local`, `cloud`, `cloudSong`, `cover`, `threadId` | Track changed. |
| `state` | `playing` | Play state changed. |
| `progress` | `id`, `pos` (s), `wall` (`Date.now()`) | Every 250 ms while active, and at once on a jump. |
| `liked` / `mode` / `volume` / `roaming` | `v` (`roaming` also has `icon`, NCM's dislike SVG) | Changed. |
| `reply` | `rid`, `ok`, `data` or `error` | Answer to a page request (`fetch`, `rnpSettings`, …). |
| `fullscreen` | `v`, `frame` | NCM entered or left full screen (sent once its window has settled). The injector hands it to the host as `ncmFullscreen`, not to the page. |

### Page → bridge (`c`)

`hello`, `snapshot`, `drawn{v}` (sent on
`visibilitychange` while the window is shown: with `v` false the window is covered or the screen is
locked, so progress waits; back to true, a forced progress catches the page up; `active` resets it
to true), `toggle`, `prev`, `next`, `seek{sec}`, `volume{v}`, `mute`, `like`, `mode`, `playlist`, `dislike`,
`nav{hash}` (navigate NCM, used with `close`), `fetch{rid,url}` (GET from NCM's page with its
cookies; music.163.com and interface*.music.163.com only), `cloudLyric{rid,id}` (POST `/api/cloud/lyric/get`
through NCM's HTTP client with the logged-in user's `uid`, for unmatched cloud-disk songs), `rnpSettings{rid}` (RNPN's localStorage,
for a one-time migration), `ncmAction{rid,action,...}` (panel and menu actions handed to NCM),
`accentPixels{rid,url}` (the cover scaled to 32×32 by NCM's Chromium, for the accent colour).

From the injector only (the injector refuses them from the page): `active{v}` (the window is
showing, so send progress), `setFullscreen{v}` (NCM's `winhelper.setWindowFullScreen`),
`showNcm{frame,cocoa}` (move NCM's window to the frame and bring it to the front),
`minimizeNcm{frame,cocoa}` (move NCM's window to the frame without raising it, then minimize it),
`fallback` (the window cannot open: let NCM open its own page) and `detach` (the injector is
shutting down: inactive, and NCM's own page opens again from then on, nothing is opened now). An
`open` that gets neither `active{v:true}` nor `fallback` within 1.5 s means the injector is gone:
the bridge detaches and NCM's own page opens for that click; a later `active{v:true}` or the
injector's `hello` makes opens the window's again.

The injector answers an `open` with `fallback` when the host cannot start, or exits before its first
line within 5 s of starting or within 5 s of the open (Gatekeeper, a crash); after three such exits
in a row it starts no host until it restarts itself. When `active{v:true}` cannot reach NCM's page
the injector hides the window again.

`nav` takes only RNPN's old NCM 2 hashes (`#/m/artist/?id=1`; `album`, `playlist`,
`personal/?uid=`, `song`), which go through NCM's own link action (`song` opens its comments).
Actions with their own allow-list (`commentLink`) push NCM 3 paths with the `pushRoute` helper.

The injector takes bridge messages only from the default world of the top frame of an
`orpheus://orpheus/` page, and from the session whose bridge last said `hello`; it passes on only
the `t` values above, never a `host.` one.

### NCM actions (`ncmAction`)

Panels and the ··· menu need more of NCM than the bridge itself offers. Each `src/prelude/lyrics-actions-*.js`
adds handlers to `window.__bncmLyricsActions`; a handler gets the message and the bridge's helpers
(`getStore`, `dispatch`, `post`, `clickEl`, `nativeCall`, `navigate`, `pushRoute`, `readTrack`, `trackId`, `require`)
and its return value is the reply.

| File | Actions |
|---|---|
| `lyrics-actions-wiki.js` | `wikiGet` (the song wiki, signed inside NCM's page: its key never leaves it), `wikiCtx`, `wikiOpen`, `wikiPlay`, `wikiTrack` |
| `lyrics-actions-comment.js` | `commentLike`, `commentLogin`, `commentPublish` (NCM's reply dialog), `commentShare`, `commentLink` (user, @nickname, topic, hot comments only), `commentOpenUrl`, `commentAssets` (emoji as data URLs: the window cannot load `orpheus://`) |
| `lyrics-actions-menu.js` | `menuInfo` (play speed), `menuSpeed`, `menuLink` (artist, album), `menuRun` (favourite, download, share) |

### Page ↔ host (`h`)

Page to host:
- `ready`
- `close`: collapse to NCM.
- `minimize`
- `cover{url, dim, overlay, blur}`
- `saveSettings{data}`
- `copy{text}`
- `log{msg}`

Host to page (`t` starting with `host.`):
- `host.settings{data}`
- `host.cover{url, cover, bg}`: asset URLs under `bncm://app/cache/`. `host.cover{url, failed:true}`
  when the cover could not be downloaded. Either only for the latest `cover` request.
- `host.window{w, h, fullscreen, visible}`

### Injector ↔ host

Host stdin:
- `{to:"web", msg}`
- `{to:"host", op:"show", frame, fullscreen}`
- `{to:"host", op:"hide"}`
- `{to:"host", op:"ncmFullscreen", v, frame}`: NCM entered or left full screen; the window follows.

Host stdout:
- `{from:"web", msg}`: the injector sends `msg` to the bridge when it has `c`.
- `{from:"host", op:"closing", frame, cocoa}`: the injector runs `showNcm` and then sends `hide`.
- `{from:"host", op:"minimizing", frame, cocoa}`: the injector runs `minimizeNcm` with the frame.
- `{from:"host", op:"setFullscreen", v}`: the green button or ⌃⌘F; the injector has NCM do it.
- `{from:"host", op:"log", msg}`

`frame` is `{x, y, w, h}` in points with a top-left origin on the primary screen, which is what NCM's
`window.screenX`/`screenY`/`outerWidth`/`outerHeight` use; `cocoa` is the same frame with a
bottom-left origin, which `winhelper.setWindowPosition` takes.

When NCM's connection closes (NCM quit, or restarts itself) the injector sends the page
`{t:"state", playing:false}` and `hide`, then ends the host (a full-screen window's Space goes with
it); the next `hello` pre-warms a new one. When the injector shuts down it first sends the bridge
`detach` (300 ms at most), and turning `mac.lyricsWindow` off removes the binding from every page.

## Window behaviour

- **Opening.** The window opens exactly over NCM's window, so NCM is covered and stops drawing.
  The open request comes from every place NCM would open its own now-playing page: the bridge wraps
  `next` of NCM's vinyl-page subject (found by shape among the loaded modules) and turns `'opening'`
  into `{t:'open'}`. If the subject is not found it falls back to catching the cover click and the
  store. Shift-click opens NCM's own page.
- **Starting.** The injector starts the host, hidden, a few seconds after NCM's page is ready, so the
  first open does not wait for WebKit.
- **First click.** The web view and the drag strip take the first click while another app is
  active, so it reaches the page instead of only activating the window.
- **Collapsing.** The chevron, Esc, ⌘W and the red button all collapse. NCM's window is moved to the
  lyric window's frame and brought to the front, then the lyric window hides and the host activates
  NCM (otherwise this accessory app would stay active with no window). A `hide` that arrives after the
  window was opened again before that collapse finished (a late answer to its `closing`) is ignored,
  once and only within 6 s; any other `hide` still closes it.
- **The yellow button** (and a double-click on the top strip when the system's title-bar double-click
  is set to Minimize) collapses and minimizes NCM: NCM is moved to the lyric window's frame, without
  being raised, and minimized. Full screen disables it.
- **Full screen is NCM's**, as when the lyric page was inside NCM's window. The green button and ⌃⌘F
  put NCM into (or out of) full screen; the window covers the screen meanwhile and joins every Space,
  so it stays on top of NCM's while NCM animates. Once NCM reports full screen, the window is shown in
  the active Space (NCM's full-screen one) as a full-screen auxiliary window and pinned there. So a
  Dock click on NCM lands on the lyrics, the desktop does not get them, and a collapse shows NCM's
  full-screen window. Over a full screen the traffic lights and the drag strip are hidden; ⌃⌘F leaves.
  Two toggles before NCM answers ask for there and back. If NCM does not answer within 4 s, the window
  goes back to the frame it had before covering the screen. Leaving full screen, the frame NCM's page
  reports is stale (covered, its Chromium keeps the full-screen `screenX`/`outerWidth`), so the window
  starts from its frame before full screen and then takes NCM's main window bounds from the window
  server, polled every 0.15 s for up to 2.5 s until they are no longer screen-sized and stable. The
  yellow button does nothing while NCM is on its way in or out. AppKit's own full screen (still
  reachable from the green button's hover menu; tiling is disallowed) is left by ⌃⌘F, a collapse or
  `hide`.
- **NCM activated from the Dock or ⌘Tab while the lyric window is open.** The lyric window is
  ordered back above NCM.
- **Background.** The blurred background is rendered by the host once per cover, size and scheme,
  at a quarter size; blur 90 px makes the downscale invisible.
- **Only its own page.** The web view navigates only to `bncm://app/` (main frame and frames); a
  dropped link or file is refused, and a clicked web link opens in the default browser. The host
  takes script messages only from the main frame with origin `bncm://app`. If the page is ever lost
  (its process dies, or something else got committed) the host loads `bncm://app/index.html` again;
  a failed load is retried after 1 s, backing off to 30 s. Messages for the page queue while it is
  not ready, 500 at most.
- **Power.** The page animates only `transform` and `opacity`, and JS runs once per lyric line, not
  per frame. A hidden window draws nothing.

## Development

- **Rebuild the host** after changing `native/lyrics-host/`: run `scripts/build-lyrics-host.sh`. It needs the Command Line
  Tools and commits the result as `resources/lyrics/BNCMLyrics`, a universal binary for macOS 11 and later. Installs
  never compile it.
- **Run JS in the window's page**: `POST /api/internal/lyrics_eval` with the JS as the body. The value of the
  expression comes back; a promise is awaited.
- **Take a PNG of the page**: `POST /api/internal/lyrics_snapshot?path=/abs/file.png`. The file must be a `.png`
  in an existing directory under the temp directory (`os.tmpdir()` or `/tmp`, by real path; a symlink there that
  leads out is refused, as is one at the file itself).
  - Both routes need the API key (the port and key are in `run/state.json`) and `mac.lyricsTest: "true"`, read per
    request; without it they answer 404, since any plugin has the key.
- **`mac.lyricsTest: "true"`**: the window draws and animates even while it cannot be seen, for example with the
  screen locked, so snapshots still work. Leave it off otherwise: a covered or hidden window must stop drawing.
- **The page has no build step.** Edit the files under `resources/lyrics/web/` and open the window again; the host
  serves them fresh each time.
- **Lyric parser tests**: `test/lyrics-parse.test.mjs` compares `parse.js` with RNPN's own output (`window.currentLyrics`)
  on recorded API responses in `test/fixtures/lyrics/`.
