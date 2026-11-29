# SplitIter

A self-hosted expense splitter: Bun server and website in `server/`, Android app in `android/`,
shared design tokens from `tools/gen-tokens.ts`. `SPEC.md` holds the product decisions and the API
contract; the server code wins where they drift, and drift gets fixed in `SPEC.md` in the same
change.

It follows the droid conventions (`/droid`) for commit identity, signing and backups, with one
branch, `main`, and Android tags `v<versionName>`. There is no upstream.

## Shared laptop rules

Several Android agents share this laptop, one emulator and one heavy-work queue. Every agent and
subagent working here follows these:

- **Heavy work goes through the queue:** `~/code/android-apps/heavy.sh run splititer -- <cmd>` for
  any Gradle compile, test, lint or assemble, `build-signed.sh`, `docker build`, and server test
  suites that run longer than a few seconds.
- **One shared emulator:** start it with `~/code/android-apps/emu.sh up`, keep it running, and claim
  the screen for anything that taps, types, records or runs UI tests:
  `heavy.sh run splititer -- emu.sh run splititer -- ./gradlew :app:connectedDebugAndroidTest`
  (heavy slot first, screen inside it). Installing an APK, `adb logcat` and reading files need no
  claim. Emulator only, never a physical phone.
- Memory on this laptop runs low. Keep one Gradle daemon and one dev server at most per agent.

## Rules

- Every dependency is FOSS and AGPL-compatible, its licence noted where it is declared
  (`package.json` comment block in `server/README.md`, `gradle/libs.versions.toml` comments).
- Money is integer minor units. The server does all money math, through `allocate()` with the
  largest remainder; clients display what the server computed.
- The event log is append-only. Changes are new events.
- Every user-visible text exists in English and Dutch: `server/src/i18n.ts`, and
  `values/strings.xml` plus `values-nl/strings.xml`.
- Generated files (`server/static/tokens.css`, `Tokens.kt`) change only through `tools/gen-tokens.ts`.
- Signing keys are hands-off: only the droid `signing-key.sh` and `build-signed.sh` touch them.
- `git config --local user.email` ends in `@users.noreply.github.com`. Commits are Conventional
  Commits with no AI attribution.

## Before committing

- Server: `cd server && bun test` passes and `bunx tsc --noEmit` is clean.
- Android: `./gradlew :app:lintDebug :app:testDebugUnitTest` passes (through `heavy.sh`); UI changes
  also pass `connectedDebugAndroidTest` on the shared emulator; a release push needs a minified
  `build-signed.sh` build first.
