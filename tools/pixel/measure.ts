// Real sizes from both sides, not from pixels: `uiautomator dump` bounds for the app, layout boxes
// and computed styles from Chrome for the website. Texts on both sides are matched by their
// content, so the report can say "this label sits 6 dp lower and is 4 dp taller on the web".

export interface Insets {
  width: number;
  height: number;
  top: number;
  bottom: number;
  density: number;
}

export interface Node {
  id: string;
  text: string;
  desc: string;
  cls: string;
  bounds: [number, number, number, number];
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface WebText extends Box {
  text: string;
  size: string;
  weight: string;
  line: string;
  spacing: string;
  color: string;
}

export interface WebPart extends Box {
  role: string;
  selector: string;
  style: Record<string, string>;
}

export interface WebProbe {
  texts: WebText[];
  parts: WebPart[];
  fonts: Record<string, string>;
}

/** Screen size, density and system bar heights in px; reading them needs no screen claim. */
export function readInsets(serial: string): Insets {
  const sh = (...a: string[]) => Bun.spawnSync(["adb", "-s", serial, "shell", ...a]).stdout.toString();
  const [width, height] = sh("wm", "size").match(/(\d+)x(\d+)/)!.slice(1).map(Number);
  const density = Number(sh("wm", "density").match(/(\d+)/)![1]) / 160;
  const win = sh("dumpsys", "window");
  const top = Number(win.match(/type=statusBars frame=\[0,0\]\[\d+,(\d+)\]/)?.[1] ?? 0);
  const navTop = Number(win.match(/type=navigationBars frame=\[0,(\d+)\]/)?.[1] ?? height);
  return { width, height, top, bottom: height - navTop, density };
}

export function parseNodes(xml: string): Node[] {
  const nodes: Node[] = [];
  for (const m of xml.matchAll(/<node ([^>]*?)\/?>/g)) {
    const attr = (k: string) => decode(m[1].match(new RegExp(` ${k}="([^"]*)"`))?.[1] ?? "");
    const b = attr("bounds").match(/\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/);
    if (!b) continue;
    nodes.push({ id: attr("resource-id"), text: attr("text"), desc: attr("content-desc"), cls: attr("class"), bounds: [+b[1], +b[2], +b[3], +b[4]] });
  }
  return nodes;
}

const decode = (s: string) =>
  s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

/** App bounds in dp, with y measured from the top of the content (below the status bar). */
export function dp(n: Node, ins: Insets): Box {
  const [x1, y1, x2, y2] = n.bounds;
  const r = (v: number) => Math.round((v / ins.density) * 10) / 10;
  return { x: r(x1), y: r(y1 - ins.top), w: r(x2 - x1), h: r(y2 - y1) };
}

/** What the page shows, read in Chrome. Runs in the page; must stay self-contained. */
export const WEB_PROBE = `(() => {
  const r1 = (v) => Math.round(v * 10) / 10;
  const box = (r) => ({ x: r1(r.left), y: r1(r.top), w: r1(r.width), h: r1(r.height) });
  const visible = (r) => r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
  const texts = [];
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let t = walk.nextNode(); t; t = walk.nextNode()) {
    const s = t.textContent.replace(/\\s+/g, " ").trim();
    const el = t.parentElement;
    if (!s || !el || el.closest("script,style,template,[hidden]")) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === "hidden" || cs.display === "none") continue;
    const range = document.createRange();
    range.selectNodeContents(t);
    const r = range.getBoundingClientRect();
    if (!visible(r)) continue;
    texts.push({ text: s, ...box(r), size: cs.fontSize, weight: cs.fontWeight, line: cs.lineHeight, spacing: cs.letterSpacing, color: cs.color });
  }
  for (const el of document.querySelectorAll("input,textarea,select")) {
    const r = el.getBoundingClientRect();
    const s = (el.value || el.placeholder || "").trim();
    if (s && visible(r)) { const cs = getComputedStyle(el); texts.push({ text: s, ...box(r), size: cs.fontSize, weight: cs.fontWeight, line: cs.lineHeight, spacing: cs.letterSpacing, color: cs.color }); }
  }
  const roles = {
    "top bar": ".top-bar", "title": ".top-title", "fab": ".fab", "nav bar": "nav.nav", "nav item": ".nav-item",
    "nav pill": ".nav-item.active .nav-pill", "nav label": ".nav-label", "tab row": ".tabs", "tab": ".tab", "active tab": ".tab.active",
    "list item": "main .list-item", "card": "main .card", "chip": "main .chip", "avatar": "main .avatar", "icon button": ".icon-btn",
    "button": "main .btn", "text field": "main input:not([type=hidden]):not([type=checkbox]):not([type=radio])", "section title": "main h2",
  };
  const keys = ["height", "padding-top", "padding-bottom", "padding-left", "padding-right", "border-radius", "font-family", "font-size", "font-weight", "line-height", "letter-spacing", "background-color", "color", "box-shadow"];
  const parts = [];
  for (const [role, sel] of Object.entries(roles)) {
    const el = [...document.querySelectorAll(sel)].find((e) => visible(e.getBoundingClientRect()));
    if (!el) continue;
    const cs = getComputedStyle(el);
    const style = {};
    for (const k of keys) style[k] = cs.getPropertyValue(k);
    parts.push({ role, selector: sel, ...box(el.getBoundingClientRect()), style });
  }
  return { texts, parts, fonts: {} };
})()`;

export interface Match {
  text: string;
  app: Box;
  web: WebText;
}

/** Pairs texts that appear on both sides, in reading order; the rest is what only one side shows. */
export function matchTexts(nodes: Node[], ins: Insets, web: WebText[]) {
  // \s also covers the no-break spaces in formatted money.
  const norm = (s: string) => s.replace(/\s+/g, " ").trim();
  const app = nodes
    .filter((n) => n.text.trim() && n.bounds[3] > n.bounds[1])
    .map((n) => ({ text: norm(n.text), box: dp(n, ins) }))
    .filter((n) => n.box.y + n.box.h > 0 && n.box.y < (ins.height - ins.top - ins.bottom) / ins.density);
  const left = [...web];
  const matches: Match[] = [];
  const appOnly: { text: string; box: Box }[] = [];
  for (const a of app) {
    const i = left.findIndex((w) => norm(w.text) === a.text);
    if (i < 0) appOnly.push(a);
    else matches.push({ text: a.text, app: a.box, web: left.splice(i, 1)[0] });
  }
  return { matches, appOnly, webOnly: left };
}
