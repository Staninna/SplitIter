# SplitIter server

The JSON API and the website, on Bun. `SPEC.md` in the repo root describes both.

```sh
bun install
bun test
bunx tsc --noEmit
bun run e2e
```

## The website, end to end

`bun run e2e` drives the website in Chrome (`/usr/bin/google-chrome`, or `CHROME=...`) through
`playwright-core`. `e2e/run.ts` runs each file in `e2e/` in a bun process of its own; each starts
its own server from this folder on a free port, with a scratch data folder, the clock started at 28
Nov 2026 12:00 (`e2e/clock.ts`) and the pixel fixture (`tools/pixel/seed.ts`: Alex the admin, Bea,
the ski trip and a settled one-on-one), then walks the site as a 412 px wide phone. `smoke.e2e.ts`
also crawls every page at desktop width. On this laptop, run it through the heavy queue:

```sh
~/code/android-apps/heavy.sh run splititer -- bun run e2e
~/code/android-apps/heavy.sh run splititer -- bun e2e/run.ts settings admin    # some files
```

A browser action waits up to 150 s and a test up to 10 minutes, since a swapping laptop can stall
Chrome for a minute. While working on a test, `E2E_ACTION_MS=20000 E2E_TEST_MS=180000` makes a
failing one give up sooner.

Every test that changes something checks the page right after the change lands, again after a
reload, and the server's copy through the API or the database. A test also fails on any script
error, console error or failed request on its pages. Headless Chrome has no push service, so the
browser's push subscription is a stand-in (`FAKE_PUSH` in `e2e/harness.ts`); what the page sends to
the server is real.

## Dependencies and licences

Every dependency is FOSS and compatible with AGPL-3.0. `package.json` can't hold comments, so
the licences are listed here. Add a line when you add a dependency.

```jsonc
"dependencies": {
  "@material/material-color-utilities": "^0.3.0", // Apache-2.0, colour schemes for the theme and accents
  "hono": "^4.13.23",                              // MIT
  "htmx.org": "^2.0.11",                           // 0BSD
  "qrcode": "^1.5.4",                              // MIT
  "web-push": "^4.0.0"                             // MPL-2.0
},
"devDependencies": {
  "@types/bun": "^1.4.5",                          // MIT
  "@types/qrcode": "^1.5.6",                       // MIT
  "@types/web-push": "^3.6.4",                     // MIT
  "playwright-core": "^1.65.1",                    // Apache-2.0, drives Chrome for e2e/
  "typescript": "^7.0.2"                           // Apache-2.0
}
```

`tools/gen-tokens.ts` imports `src/theme.ts`, so run `bun install` here before generating tokens.

## Website against the app

`tools/pixel/` puts the mobile website next to the Android app, screen by screen, so the website
can be styled into a copy of the app. The app is the reference.

```sh
cd tools/pixel && bun install && cd ../..
~/code/android-apps/emu.sh up
(cd android && ~/code/android-apps/heavy.sh run splititer -- ./gradlew :app:assembleDebug)
bun tools/pixel/run.ts [--screen home,entries] [--dark] [--nl] [--web-only] [--out DIR]
```

It starts its own server from `server/` on a free port, with a scratch data folder and the clock
fixed at 28 Nov 2026 12:00, and seeds the same fixture every time (`tools/pixel/seed.ts`).
Inside one heavy slot and screen claim it installs this worktree's debug APK, pairs it through
`adb reverse` on localhost, walks the screens, and puts back the build that was installed before.
Chrome renders each page headless at the emulator's viewport (412 CSS px wide at 2.625) with
the emulator's own fonts. Every run writes the app, web, side-by-side and diff PNGs, the measured
sizes of both sides and `DIR/report.html` (default `$TMPDIR/splititer-pixel`), which shows every
mode run so far. `--web-only` reuses the app captures of the last run in that mode: change the
CSS, rerun, and watch the score.

```jsonc
// tools/pixel/package.json
"dependencies": {
  "pixelmatch": "^8.0.0",       // ISC
  "pngjs": "^7.0.0"             // MIT
},
"devDependencies": {
  "@types/bun": "^1.4.5",       // MIT
  "@types/pngjs": "^6.0.5",     // MIT
  "typescript": "^7.0.2"        // Apache-2.0
}
```
