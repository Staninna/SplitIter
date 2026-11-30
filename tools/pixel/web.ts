// The website side: headless Chrome over the DevTools protocol, as a phone. Same CSS viewport and
// pixel ratio as the emulator, a mobile user agent, and the emulator's own Roboto and emoji fonts
// through a private fontconfig, so text renders with the font the app uses, not the laptop's.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Subprocess } from "bun";
import { type WebProbe, WEB_PROBE } from "./measure";

const CHROME = process.env.CHROME ?? "/usr/bin/google-chrome";
const UA = "Mozilla/5.0 (Linux; Android 16; Pixel 10) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Mobile Safari/537.36";

/** Copies the phone's fonts once and writes a fontconfig that only knows those. */
export function phoneFonts(dir: string, serial: string): string {
  mkdirSync(join(dir, "cache"), { recursive: true });
  // The symbol fonts are the phone's fallback for marks such as ✓.
  for (const f of ["Roboto-Regular.ttf", "NotoColorEmoji.ttf", "DroidSansMono.ttf", "NotoSansSymbols-Regular-Subsetted.ttf", "NotoSansSymbols-Regular-Subsetted2.ttf"]) {
    if (!Bun.file(join(dir, f)).size) Bun.spawnSync(["adb", "-s", serial, "pull", `/system/fonts/${f}`, join(dir, f)]);
  }
  const conf = join(dir, "fonts.conf");
  writeFileSync(
    conf,
    `<?xml version="1.0"?>
<!DOCTYPE fontconfig SYSTEM "fonts.dtd">
<fontconfig>
  <dir>${dir}</dir>
  <cachedir>${join(dir, "cache")}</cachedir>
  <alias><family>sans-serif</family><prefer><family>Roboto</family></prefer></alias>
  <alias><family>system-ui</family><prefer><family>Roboto</family></prefer></alias>
  <alias><family>monospace</family><prefer><family>Droid Sans Mono</family></prefer></alias>
  <alias><family>emoji</family><prefer><family>Noto Color Emoji</family></prefer></alias>
</fontconfig>
`,
  );
  return conf;
}

export class Chrome {
  private ws!: WebSocket;
  private seq = 0;
  private waiting = new Map<number, { ok: (v: any) => void; fail: (e: Error) => void }>();
  private events: ((method: string, params: any) => void)[] = [];
  private proc!: Subprocess;

  /** `lang` is Chrome's own language, which date inputs follow, as on a phone set to that language. */
  static async launch(profile: string, fontsConf: string, lang: string): Promise<Chrome> {
    const c = new Chrome();
    c.proc = Bun.spawn(
      [
        CHROME,
        "--headless=new",
        "--remote-debugging-port=0",
        `--user-data-dir=${profile}`,
        "--no-first-run",
        "--no-default-browser-check",
        "--hide-scrollbars",
        "--font-render-hinting=none",
        "--disable-lcd-text",
        "--force-color-profile=srgb",
        "--disable-features=Translate,MediaRouter",
        `--lang=${lang}`,
        "about:blank",
      ],
      { env: { ...process.env, FONTCONFIG_FILE: fontsConf }, stderr: "pipe", stdout: "ignore" },
    );
    const reader = (c.proc.stderr as ReadableStream<Uint8Array>).getReader();
    let text = "";
    while (!/DevTools listening on (ws:\/\/\S+)/.test(text)) {
      const { value, done } = await reader.read();
      if (done) throw new Error(`Chrome did not start: ${text}`);
      text += new TextDecoder().decode(value);
    }
    // Keep reading, so a chatty Chrome never blocks on a full pipe.
    void (async () => {
      while (!(await reader.read()).done);
    })();
    const port = new URL(text.match(/DevTools listening on (ws:\/\/\S+)/)![1]).port;
    const pages = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as any[];
    c.ws = new WebSocket(pages.find((p) => p.type === "page").webSocketDebuggerUrl);
    await new Promise((ok, fail) => {
      c.ws.onopen = ok;
      c.ws.onerror = fail;
    });
    c.ws.onmessage = (m) => {
      const msg = JSON.parse(String(m.data));
      if (msg.id && c.waiting.has(msg.id)) {
        const w = c.waiting.get(msg.id)!;
        c.waiting.delete(msg.id);
        msg.error ? w.fail(new Error(msg.error.message)) : w.ok(msg.result);
      } else if (msg.method) for (const f of c.events) f(msg.method, msg.params);
    };
    await c.send("Page.enable");
    await c.send("Runtime.enable");
    await c.send("DOM.enable");
    await c.send("CSS.enable");
    // Live updates are not needed for still captures, and open streams from earlier pages can
    // use up the six connections Chrome allows per host.
    await c.send("Network.enable");
    await c.send("Network.setBlockedURLs", { urls: ["*/api/stream*"] });
    return c;
  }

  send(method: string, params: object = {}): Promise<any> {
    const id = ++this.seq;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((ok, fail) => this.waiting.set(id, { ok, fail }));
  }

  private once(method: string, ms = 15000): Promise<any> {
    return new Promise((ok, fail) => {
      const t = setTimeout(() => fail(new Error(`no ${method} in ${ms} ms`)), ms);
      const f = (m: string, p: any) => {
        if (m !== method) return;
        clearTimeout(t);
        this.events = this.events.filter((x) => x !== f);
        ok(p);
      };
      this.events.push(f);
    });
  }

  async eval<T = any>(expression: string): Promise<T> {
    const r = await this.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? "evaluate failed");
    return r.result.value as T;
  }

  /** A phone: CSS viewport `width` by `height` at `dpr`, touch, mobile UA, light or dark. */
  async phone(width: number, height: number, dpr: number, dark: boolean, lang: string) {
    await this.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: dpr, mobile: true, screenWidth: width, screenHeight: height });
    await this.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    // A phone's page has focus; without this a headless page draws no focus ring or selection colour.
    await this.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await this.send("Emulation.setUserAgentOverride", { userAgent: UA, acceptLanguage: lang, platform: "Android" });
    await this.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: dark ? "dark" : "light" }, { name: "prefers-reduced-motion", value: "no-preference" }] });
  }

  async go(url: string) {
    const loaded = this.once("Page.loadEventFired");
    await this.send("Page.navigate", { url });
    await loaded;
    await this.eval("document.fonts.ready.then(() => true)");
    // The harness hides the text caret (it blinks), nothing else of the page changes.
    await this.eval(`(() => { const s = document.createElement("style"); s.textContent = "*{caret-color:transparent!important}"; document.head.append(s); return true; })()`);
    await new Promise((r) => setTimeout(r, 900));
  }

  /** Scrolls the page down by `px` CSS px, as a finger drag would, and lets transitions settle. */
  async scroll(px: number) {
    await this.eval(`(() => { window.scrollTo(0, ${px}); return true; })()`);
    await new Promise((r) => setTimeout(r, 900));
  }

  /** Clicks something that loads a new page, and waits for that page. */
  async click(selector: string) {
    const loaded = this.once("Page.loadEventFired");
    await this.eval(`document.querySelector(${JSON.stringify(selector)}).click(), true`);
    await loaded;
  }

  /** Clicks something that changes the page in place (a radio, a toggle), and lets it settle. */
  async press(selector: string) {
    await this.eval(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) throw new Error("no " + ${JSON.stringify(selector)}); el.click(); return true; })()`);
    await new Promise((r) => setTimeout(r, 500));
  }

  async shot(format: "png" | "jpeg" = "png"): Promise<Uint8Array> {
    const r = await this.send("Page.captureScreenshot", { format, quality: format === "jpeg" ? 80 : undefined, captureBeyondViewport: false });
    return Buffer.from(r.data, "base64");
  }

  /** Sizes, styles, texts, and the fonts Chrome really drew with. */
  async probe(): Promise<WebProbe> {
    const p = await this.eval<WebProbe>(WEB_PROBE);
    const { root } = await this.send("DOM.getDocument", { depth: 0 });
    for (const sel of [".top-title", "main .li-title", "main", ".nav-label", ".fab span"]) {
      const { nodeId } = await this.send("DOM.querySelector", { nodeId: root.nodeId, selector: sel });
      if (!nodeId) continue;
      const { fonts } = await this.send("CSS.getPlatformFontsForNode", { nodeId }).catch(() => ({ fonts: [] }));
      if (fonts.length) p.fonts[sel] = fonts.map((f: any) => `${f.familyName} (${f.glyphCount} glyphs)`).join(", ");
    }
    return p;
  }

  close() {
    this.ws?.close();
    this.proc?.kill();
  }
}

/** A plain receipt photo for the fixture, made by the same browser. */
export async function receiptJpeg(c: Chrome): Promise<Uint8Array> {
  await c.send("Emulation.setDeviceMetricsOverride", { width: 300, height: 400, deviceScaleFactor: 1, mobile: false });
  const html = `<body style="margin:0;background:#f4efe6;font:16px monospace;color:#333;padding:24px">
    <b>BERGHUT ZERMATT</b><br><br>4x Rösti ..... 88.00<br>4x Tee ........ 18.00<br>Wein .......... 26.50<br><br><b>TOTAL ....... 132.50</b></body>`;
  await c.go("data:text/html;charset=utf-8," + encodeURIComponent(html));
  return c.shot("jpeg");
}
