// The app side. run.ts starts this inside a heavy slot and a screen claim:
//   heavy.sh run splititer -- emu.sh run splititer -- bun tools/pixel/app.ts <job.json>
// It pairs the debug app with the comparison server, walks every screen with taps found in
// `uiautomator dump`, and saves a screenshot (status and navigation bar cut off) and the dump.
// Night mode, the port forward and the installed build go back to how they were, also on
// failure. The app data is cleared at the start and the end.

import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { changed, crop, read, write } from "./img";
import { type Insets, type Node, parseNodes } from "./measure";
import type { Screen } from "./screens";

export interface AppJob {
  serial: string;
  pkg: string;
  apk: string;
  invite: string;
  /** Bea's pairing link, for the screens of a normal user (`as: "bea"`). */
  inviteBea: string;
  /** Cleo's, for the screens of a new account that has not finished setup (`as: "cleo"`). */
  inviteCleo: string;
  port: number;
  dark: boolean;
  screens: Screen[];
  out: string;
  insets: Insets;
}

const job: AppJob = JSON.parse(await Bun.file(process.argv[2]).text());
const activity = `${job.pkg}/nl.staninna.splititer.MainActivity`;

function adb(...args: string[]): string {
  const p = Bun.spawnSync(["adb", "-s", job.serial, ...args]);
  if (p.exitCode !== 0) throw new Error(`adb ${args.join(" ")}: ${p.stderr.toString()}`);
  return p.stdout.toString();
}

function screencap(): Uint8Array {
  const p = Bun.spawnSync(["adb", "-s", job.serial, "exec-out", "screencap", "-p"]);
  if (p.exitCode !== 0) throw new Error("screencap failed");
  return p.stdout;
}

/** For clean-up: every step runs even when an earlier one fails. */
function tryAdb(...args: string[]) {
  const p = Bun.spawnSync(["adb", "-s", job.serial, ...args]);
  if (p.exitCode !== 0) console.error(`adb ${args.join(" ")} failed: ${p.stderr.toString().trim()}`);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** `pm clear` now and then answers "Failed" right after an install; it works on a retry. */
async function clearData() {
  for (let i = 0; ; i++) {
    adb("shell", "am", "force-stop", job.pkg);
    const p = Bun.spawnSync(["adb", "-s", job.serial, "shell", "pm", "clear", job.pkg]);
    if (p.exitCode === 0 && p.stdout.toString().includes("Success")) return;
    if (i === 3) throw new Error(`pm clear failed: ${p.stdout}${p.stderr}`);
    await sleep(2000);
  }
}

function dump(): string {
  for (let i = 0; i < 4; i++) {
    const p = Bun.spawnSync(["adb", "-s", job.serial, "shell", "uiautomator", "dump", "/sdcard/pixel-ui.xml"]);
    if (p.exitCode === 0 && p.stdout.toString().includes("dumped")) return adb("exec-out", "cat", "/sdcard/pixel-ui.xml");
  }
  throw new Error("uiautomator dump failed");
}

/**
 * A step names a node: a test tag, or `text:Rename|Hernoemen` for a node showing one of those
 * texts, or `desc:More|Meer` for one of those content descriptions (English first, then Dutch),
 * for the menu items and icons the app gives no tag. See find() for `outer>inner` and `@2`.
 */
function matches(step: string): (n: Node) => boolean {
  if (step.startsWith("text:")) {
    const want = step.slice(5).split("|");
    return (n) => want.includes(n.text);
  }
  if (step.startsWith("desc:")) {
    const want = step.slice(5).split("|");
    return (n) => want.includes(n.desc);
  }
  return (n) => n.id === step;
}

/**
 * The node a step names. `outer>inner` picks the `inner` node that lies inside the `outer` one,
 * for an untagged button in a tagged row: `rule_pixel-rule-cleaning>desc:More|Meer`. A step that
 * ends in `@2` takes the second node it names, top to bottom, where two buttons say the same.
 */
function find(nodes: Node[], step: string): Node | undefined {
  const nth = step.match(/^(.*)@(\d+)$/);
  if (nth) return nodes.filter(matches(nth[1]))[Number(nth[2]) - 1];
  const cut = step.indexOf(">");
  if (cut < 0) return nodes.find(matches(step));
  const outer = nodes.find(matches(step.slice(0, cut)));
  if (!outer) return undefined;
  const [a1, b1, a2, b2] = outer.bounds;
  const inside = (n: Node) => n.bounds[0] >= a1 && n.bounds[1] >= b1 && n.bounds[2] <= a2 && n.bounds[3] <= b2;
  return nodes.find((n) => n !== outer && matches(step.slice(cut + 1))(n) && inside(n));
}

async function waitFor(id: string, ms = 20000): Promise<Node> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const n = find(parseNodes(dump()), id);
    if (n) return n;
    await sleep(500);
  }
  throw new Error(`no ${id} on screen after ${ms / 1000} s`);
}

/** The floating buttons' tags: a row under one is tapped at its left. */
const FABS = ["add_entry", "new_ledger", "admin_new"];

/**
 * Taps a step's node. A tab past the edge of the tab row swipes the row; any other node that is
 * still missing after two looks drags the content up, for rows below the fold.
 */
async function tap(id: string, insets: Insets) {
  for (let i = 0; i < 8; i++) {
    const nodes = parseNodes(dump());
    const n = find(nodes, id);
    const [x1, y1, x2, y2] = n?.bounds ?? [0, 0, 0, 0];
    // Whole and above the navigation bar: a node half under it takes the tap as Back or Home.
    if (n && x2 - x1 > 0 && y2 - y1 > 0 && x1 >= 0 && x2 <= insets.width && y2 <= insets.height - insets.bottom) {
      // A row half under the floating button takes the tap at its left, clear of the button.
      const [cx, cy] = [(x1 + x2) >> 1, (y1 + y2) >> 1];
      const fab = nodes.find((x) => FABS.includes(x.id) && x.bounds[0] <= cx && cx <= x.bounds[2] && x.bounds[1] <= cy && cy <= x.bounds[3]);
      adb("shell", "input", "tap", String(fab && id !== fab.id ? x1 + ((x2 - x1) >> 3) : cx), String(cy));
      return;
    }
    const row = nodes.find((x) => x.id.startsWith("tab_"));
    if (id.startsWith("tab_") && row) {
      const y = (row.bounds[1] + row.bounds[3]) >> 1;
      adb("shell", "input", "swipe", String(insets.width - 100), String(y), "100", String(y), "300");
    } else if (i >= 2) {
      await drag(300, insets);
    }
    await sleep(800);
  }
  throw new Error(`could not tap ${id}`);
}

/** Captures until two shots in a row match, so ripples and loading are done. */
async function settled(): Promise<Uint8Array> {
  await sleep(700);
  let last = screencap();
  for (let i = 0; i < 12; i++) {
    await sleep(400);
    const now = screencap();
    if (changed(read(last), read(now)) < 40) return now;
    last = now;
  }
  return last;
}

/**
 * Drags the content up by `dist` dp without a fling: separate `input motionevent` calls are far
 * enough apart that the velocity tracker sees the finger stop before it lifts. Compose starts
 * scrolling after the 8 dp touch slop, so the finger travels that much further.
 */
async function drag(dist: number, ins: Insets) {
  const x = ins.width >> 1;
  const y0 = Math.round(ins.height * 0.75);
  const y1 = Math.round(y0 - (dist + 8) * ins.density);
  const steps = 6;
  const moves = Array.from({ length: steps }, (_, i) => `input motionevent MOVE ${x} ${Math.round(y0 + ((y1 - y0) * (i + 1)) / steps)}`);
  adb("shell", [`input motionevent DOWN ${x} ${y0}`, ...moves, `sleep 0.4`, `input motionevent MOVE ${x} ${y1}`, `sleep 0.2`, `input motionevent UP ${x} ${y1}`].join(" && "));
}

async function capture(s: Screen, ins: Insets) {
  const shot = read(await settled());
  writeFileSync(join(job.out, `${s.name}.app.png`), write(crop(shot, 0, ins.top, shot.width, shot.height - ins.top - ins.bottom)));
  writeFileSync(join(job.out, `${s.name}.app.xml`), dump());
  console.log(`app: ${s.name}`);
}

async function home() {
  adb("shell", "am", "force-stop", job.pkg);
  adb("shell", "am", "start", "-W", "-n", activity);
  await waitFor("new_ledger");
}

const nightBefore = adb("shell", "cmd", "uimode", "night").includes("yes") ? "yes" : "no";
// The build that was installed before, put back afterwards for whoever installed it.
const before = join(job.out, "installed-before.apk");
const installedPath = Bun.spawnSync(["adb", "-s", job.serial, "shell", "pm", "path", job.pkg]).stdout.toString().match(/package:(\S+)/)?.[1];
const hadBuild = !!installedPath && Bun.spawnSync(["adb", "-s", job.serial, "pull", installedPath, before]).exitCode === 0;
try {
  adb("reverse", `tcp:${job.port}`, `tcp:${job.port}`);
  adb("shell", "cmd", "uimode", "night", job.dark ? "yes" : "no");
  const ins = job.insets;

  // This worktree's build, installed inside the claim: other branches install their own build of
  // the same debug app between claims. -d allows their newer versionCode to be replaced.
  adb("install", "-r", "-d", job.apk);
  // A fresh install state: the welcome screen first, then paired with the comparison server
  // through the invite link.
  await clearData();
  for (const s of job.screens.filter((x) => x.signedOut)) {
    rmSync(join(job.out, `${s.name}.app.png`), { force: true });
    try {
      adb("shell", "am", "force-stop", job.pkg);
      if (s.join) {
        // The link opened from a chat: the join page, nothing paired yet.
        adb("shell", "am", "start", "-W", "-a", "android.intent.action.VIEW", "-d", s.join === "cleo" ? job.inviteCleo : job.inviteBea, "-n", activity);
        await waitFor("join_screen");
      } else {
        adb("shell", "am", "start", "-W", "-n", activity);
        await waitFor("pair_link");
      }
      for (const step of s.app) {
        await tap(step, ins);
        await sleep(500);
      }
      await capture(s, ins);
    } catch (e) {
      console.error(`app: ${s.name} failed: ${(e as Error).message}`);
    }
  }
  // Bea (a normal user) first, then Alex (the admin) on a fresh install state. Bea goes first
  // because Alex's admin screens make her a new pairing link, which ends the one in the job.
  // Cleo last: her account opens on the setup screen, not on home.
  const groups = [
    { invite: job.inviteBea, ready: "new_ledger", screens: job.screens.filter((x) => !x.signedOut && x.as === "bea") },
    { invite: job.invite, ready: "new_ledger", screens: job.screens.filter((x) => !x.signedOut && !x.as) },
    { invite: job.inviteCleo, ready: "setup_screen", screens: job.screens.filter((x) => !x.signedOut && x.as === "cleo") },
  ].filter((g) => g.screens.length);
  for (const [gi, g] of groups.entries()) {
    if (gi > 0) await clearData();
    adb("shell", "am", "force-stop", job.pkg);
    adb("shell", "pm", "grant", job.pkg, "android.permission.POST_NOTIFICATIONS");
    adb("shell", "am", "start", "-W", "-a", "android.intent.action.VIEW", "-d", g.invite, "-n", activity);
    // An opened link shows the join page first; its button pairs.
    await tap((await waitFor("join_button")).id, ins);
    await waitFor(g.ready);
    await sleep(1500);

    for (const s of g.screens) {
      // A screen that fails must not leave an older capture to compare against.
      rmSync(join(job.out, `${s.name}.app.png`), { force: true });
      try {
        if (g.ready === "new_ledger") await home();
        for (const step of s.app) {
          await tap(step, ins);
          await sleep(500);
        }
        if (s.scroll) {
          await settled();
          await drag(s.scroll, ins);
        }
        await capture(s, ins);
      } catch (e) {
        console.error(`app: ${s.name} failed: ${(e as Error).message}`);
      }
    }
  }
} finally {
  tryAdb("shell", "cmd", "uimode", "night", nightBefore);
  tryAdb("reverse", "--remove", `tcp:${job.port}`);
  tryAdb("shell", "am", "force-stop", job.pkg);
  tryAdb("shell", "pm", "clear", job.pkg);
  if (hadBuild) tryAdb("install", "-r", "-d", before);
}
