// Side by side: the mobile website against the Android app, screen by screen, on the shared
// emulator. The app is the reference.
//
//   bun tools/pixel/run.ts [--screen home[,entries]] [--dark] [--nl] [--web-only] [--out DIR]
//
// Starts a short-lived server from server/ on a free port with a scratch data folder and a fixed
// clock, seeds the fixture (seed.ts), captures the app inside a heavy slot and a screen claim,
// captures the website in headless Chrome at the emulator's viewport, then writes per screen the
// app, web, side-by-side and diff PNGs, the measurements, and DIR/report.html for every mode run
// so far. --web-only reuses the app captures of an earlier run of the same mode, for CSS work.

import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { crop, diff, read, sideBySide, write } from "./img";
import { readInsets } from "./measure";
import { report } from "./report";
import { SCREENS } from "./screens";
import { createAccounts, seed } from "./seed";
import { Chrome, phoneFonts, receiptJpeg } from "./web";

const HERE = import.meta.dir;
const ROOT = resolve(HERE, "../..");
const SERVER = join(ROOT, "server");
const CLOCK = join(HERE, "clock.ts");
const APK = join(ROOT, "android/app/build/outputs/apk/debug/app-debug.apk");
const SHARED = resolve(ROOT, "..");
const SERIAL = process.env.ANDROID_SERIAL ?? "emulator-5580";
const PKG = "nl.staninna.splititer.debug";
const NOW = "2026-11-28T11:00:00Z";
// A phone browser rounds 1080 px / 2.625 = 411.4 up to a 412 px layout width; the extra 1.5 device
// pixels are cut off the right edge so both captures are 1080 px wide.
const CSS_WIDTH = 412;

const { values: opt } = parseArgs({
  options: {
    screen: { type: "string", multiple: true },
    dark: { type: "boolean", default: false },
    nl: { type: "boolean", default: false },
    "web-only": { type: "boolean", default: false },
    out: { type: "string", default: process.env.PIXEL_OUT ?? join(tmpdir(), "splititer-pixel") },
  },
});

const OUT = resolve(opt.out!);
const locale = opt.nl ? "nl" : "en";
const mode = `${locale}-${opt.dark ? "dark" : "light"}`;
const DIR = join(OUT, mode);
const wanted = (opt.screen ?? []).flatMap((s) => s.split(",")).filter(Boolean);
const screens = wanted.length ? SCREENS.filter((s) => wanted.includes(s.name)) : SCREENS;
if (wanted.length && screens.length !== wanted.length) {
  console.error(`unknown screen; pick from: ${SCREENS.map((s) => s.name).join(", ")}`);
  process.exit(2);
}
mkdirSync(DIR, { recursive: true });

let server: ReturnType<typeof Bun.spawn> | null = null;
let chrome: Chrome | null = null;
const cleanUp = () => {
  chrome?.close();
  chrome = null;
  server?.kill();
  server = null;
};
for (const sig of ["SIGINT", "SIGTERM"] as const)
  process.on(sig, () => {
    cleanUp();
    process.exit(130);
  });

async function freePort(): Promise<number> {
  const s = Bun.serve({ port: 0, fetch: () => new Response() });
  const p = s.port!;
  s.stop(true);
  return p;
}

try {
  const insets = readInsets(SERIAL);
  const cssHeight = Math.floor((insets.height - insets.top - insets.bottom) / insets.density);

  // The server: its own data folder, port and clock. The emulator reaches it through
  // `adb reverse` on localhost, the one plain-HTTP host the debug build allows.
  const port = await freePort();
  const data = join(OUT, "server-data");
  rmSync(data, { recursive: true, force: true });
  mkdirSync(data, { recursive: true });
  const base = `http://localhost:${port}`;
  const env = { DATA_DIR: data, PORT: String(port), PUBLIC_URL: base, TZ: "Europe/Amsterdam", PIXEL_NOW: NOW };
  const links = createAccounts(SERVER, env, CLOCK);
  server = Bun.spawn(["bun", "--preload", CLOCK, "src/main.ts"], { cwd: SERVER, env: { ...process.env, ...env }, stdout: "ignore", stderr: "inherit" });
  for (let i = 0; ; i++) {
    if (await fetch(`${base}/healthz`).then((r) => r.ok, () => false)) break;
    if (i > 50) throw new Error("server did not start");
    await Bun.sleep(200);
  }
  console.log(`server pid ${server.pid} on ${base}, data in ${data}`);

  const profile = join(OUT, "chrome-profile");
  rmSync(profile, { recursive: true, force: true });
  chrome = await Chrome.launch(profile, phoneFonts(join(OUT, "fonts"), SERIAL), locale === "nl" ? "nl-NL" : "en-US");
  const fixture = await seed(base, links, locale, await receiptJpeg(chrome), { group: true, deleting: true, phoneColours: true, paying: true, empty: true });
  // The device the seed paired first for each account ("Laptop", "Pixel 8a"): the one the app's
  // first Revoke button names.
  const firstDevice = async (token: string) =>
    ((await (await fetch(`${base}/api/me/devices`, { headers: { authorization: `Bearer ${token}` } })).json()) as { id: string }[])[0]?.id ?? "";
  const devices = { alex: await firstDevice(fixture.alex.token), bea: await firstDevice(fixture.bea.token) };
  const fill = async (path: string) =>
    path
      .replaceAll("{bea}", fixture.bea.id)
      .replaceAll("{alex}", fixture.alex.id)
      .replaceAll("{cleo}", fixture.cleo.id)
      .replaceAll("{group}", fixture.group ?? "")
      .replaceAll("{alexDevice}", devices.alex)
      .replaceAll("{beaDevice}", devices.bea)
      .replaceAll("{base}", encodeURIComponent(base))
      .replace("{beaLink}", path.includes("{beaLink}") ? encodeURIComponent(await fixture.inviteBea()) : "")
      .replace("{alexLink}", path.includes("{alexLink}") ? encodeURIComponent(await fixture.invite()) : "");

  // The app, in one claim of the shared emulator.
  if (!opt["web-only"]) {
    if (!existsSync(APK)) throw new Error(`no debug APK at ${APK}; build it first (see server/README.md)`);
    const jobFile = join(DIR, "app-job.json");
    writeFileSync(
      jobFile,
      JSON.stringify({
        serial: SERIAL,
        pkg: PKG,
        apk: APK,
        invite: await fixture.invite(),
        inviteBea: await fixture.inviteBea(),
        inviteCleo: await fixture.inviteCleo(),
        port,
        dark: opt.dark,
        screens,
        out: DIR,
        insets,
      }),
    );
    const p = Bun.spawnSync(
      [join(SHARED, "heavy.sh"), "run", "splititer", "--", join(SHARED, "emu.sh"), "run", "splititer", "--", "bun", join(HERE, "app.ts"), jobFile],
      { stdout: "inherit", stderr: "inherit" },
    );
    if (p.exitCode !== 0) throw new Error(`app capture failed (${p.exitCode})`);
  }

  // The website: signed-out screens first, then signed in as the same person through the pairing page.
  await chrome.phone(CSS_WIDTH, cssHeight, insets.density, opt.dark, locale === "nl" ? "nl-NL,nl" : "en-US,en");
  const ordered = [
    ...screens.filter((s) => s.signedOut),
    ...screens.filter((s) => !s.signedOut && !s.as),
    ...screens.filter((s) => s.as === "bea"),
    ...screens.filter((s) => s.as === "cleo"),
  ];
  let signedInAs: string | null = null;

  const results: Record<string, { percent: number }> = {};
  for (const s of ordered) {
    const who = s.signedOut ? null : (s.as ?? "alex");
    if (who && who !== signedInAs) {
      await chrome.go(who === "bea" ? await fixture.inviteBea() : who === "cleo" ? await fixture.inviteCleo() : await fixture.invite());
      await chrome.click("form[action^='/invite/'] button");
      signedInAs = who;
    }
    // A join page is the link itself, opened signed out.
    if (s.join) await chrome.go(s.join === "cleo" ? await fixture.inviteCleo() : await fixture.inviteBea());
    else await chrome.go(base + (await fill(s.web)));
    for (const sel of s.webClick ?? []) await chrome.press(sel);
    if (s.scroll ?? s.webScroll) await chrome.scroll((s.scroll ?? s.webScroll)!);
    const shot = read(await chrome.shot());
    const web = crop(shot, 0, 0, Math.min(shot.width, insets.width), shot.height);
    writeFileSync(join(DIR, `${s.name}.web.png`), write(web));
    writeFileSync(join(DIR, `${s.name}.web.json`), JSON.stringify(await chrome.probe(), null, 1));
    const appFile = join(DIR, `${s.name}.app.png`);
    if (!existsSync(appFile)) {
      console.error(`no app capture for ${s.name}; run without --web-only first`);
      continue;
    }
    // Same size on both sides: the web viewport is a whole number of CSS px, so it can be a
    // device pixel shorter than the app's content area.
    const app = read(await Bun.file(appFile).bytes());
    const h = Math.min(app.height, web.height);
    const a = crop(app, 0, 0, app.width, h);
    const b = crop(web, 0, 0, web.width, h);
    const d = diff(a, b);
    writeFileSync(join(DIR, `${s.name}.side.png`), write(sideBySide(a, b)));
    writeFileSync(join(DIR, `${s.name}.diff.png`), write(d.image));
    results[s.name] = { percent: Math.round(d.percent * 100) / 100 };
    console.log(`${mode} ${s.name.padEnd(11)} ${d.percent.toFixed(2)} %`);
  }
  const resultsFile = join(DIR, "results.json");
  const before = existsSync(resultsFile) ? await Bun.file(resultsFile).json() : {};
  writeFileSync(resultsFile, JSON.stringify({ ...before, ...results }, null, 2));
  writeFileSync(join(DIR, "insets.json"), JSON.stringify(insets, null, 2));

  const modes = readdirSync(OUT).filter((m) => existsSync(join(OUT, m, "results.json")));
  await report(OUT, modes, SCREENS.map((s) => s.name));
  console.log(`report: ${join(OUT, "report.html")}`);
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 1;
} finally {
  cleanUp();
}
