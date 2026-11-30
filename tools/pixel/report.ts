// DIR/report.html: scores per screen and mode, the images, and the measured differences.
// DIR/differences.md, when it exists, goes on top: the hand-written list for the fix round.

import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { dp, type Insets, matchTexts, parseNodes, type WebProbe } from "./measure";

const esc = (s: unknown) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const num = (v: number) => (Math.round(v * 10) / 10).toFixed(1);

function markdown(md: string): string {
  const out: string[] = [];
  let list = false;
  const inline = (s: string) => esc(s).replace(/`([^`]+)`/g, "<code>$1</code>").replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>");
  for (const line of md.split("\n")) {
    const li = line.match(/^\s*[-*] (.*)/) ?? line.match(/^\s*\d+\. (.*)/);
    if (!li && list) {
      out.push("</ul>");
      list = false;
    }
    if (li) {
      if (!list) out.push("<ul>");
      list = true;
      out.push(`<li>${inline(li[1])}</li>`);
    } else if (line.startsWith("### ")) out.push(`<h4>${inline(line.slice(4))}</h4>`);
    else if (line.startsWith("## ")) out.push(`<h3>${inline(line.slice(3))}</h3>`);
    else if (line.startsWith("# ")) out.push(`<h2>${inline(line.slice(2))}</h2>`);
    else if (line.trim()) out.push(`<p>${inline(line)}</p>`);
  }
  if (list) out.push("</ul>");
  return out.join("\n");
}

async function screen(out: string, mode: string, name: string, percent: number | undefined): Promise<string> {
  const dir = join(out, mode);
  const f = (ext: string) => join(dir, `${name}.${ext}`);
  if (percent === undefined || !existsSync(f("side.png"))) return `<section><h3>${esc(name)}</h3><p class="muted">not captured</p></section>`;
  const ins: Insets = await Bun.file(join(dir, "insets.json")).json();
  const probe: WebProbe = await Bun.file(f("web.json")).json();
  const nodes = existsSync(f("app.xml")) ? parseNodes(await Bun.file(f("app.xml")).text()) : [];
  const { matches, appOnly, webOnly } = matchTexts(nodes, ins, probe.texts);
  const rows = matches
    .map((m) => ({ ...m, dy: m.web.y - m.app.y, dh: m.web.h - m.app.h, dx: m.web.x - m.app.x }))
    .sort((a, b) => Math.abs(b.dy) + Math.abs(b.dh) - (Math.abs(a.dy) + Math.abs(a.dh)));
  const textRows = rows
    .slice(0, 25)
    .map(
      (m) =>
        `<tr><td>${esc(m.text.slice(0, 40))}</td><td>${num(m.app.x)}, ${num(m.app.y)}</td><td>${num(m.app.h)}</td><td>${num(m.web.x)}, ${num(m.web.y)}</td><td>${num(m.web.h)}</td>` +
        `<td class="${Math.abs(m.dy) > 4 ? "bad" : ""}">${num(m.dx)}, ${num(m.dy)}</td><td class="${Math.abs(m.dh) > 2 ? "bad" : ""}">${num(m.dh)}</td><td>${esc(m.web.size)} / ${esc(m.web.weight)} / ${esc(m.web.line)}</td></tr>`,
    )
    .join("");
  const parts = probe.parts
    .map((p) => `<tr><td>${esc(p.role)}</td><td>${num(p.x)}, ${num(p.y)}</td><td>${num(p.w)} x ${num(p.h)}</td><td class="small">${Object.entries(p.style).filter(([, v]) => v && v !== "none" && v !== "normal" && v !== "0px").map(([k, v]) => `${esc(k)}: ${esc(v)}`).join("; ")}</td></tr>`)
    .join("");
  const ids = nodes
    .filter((n) => n.id && !n.id.startsWith("android:"))
    .map((n) => {
      const b = dp(n, ins);
      return `<tr><td>${esc(n.id)}</td><td>${num(b.x)}, ${num(b.y)}</td><td>${num(b.w)} x ${num(b.h)}</td></tr>`;
    })
    .join("");
  const list = (xs: { text: string }[]) => xs.map((x) => `<code>${esc(x.text.slice(0, 50))}</code>`).join(" ") || "none";
  const fonts = Object.entries(probe.fonts).map(([k, v]) => `<code>${esc(k)}</code>: ${esc(v)}`).join("<br>");
  const img = (ext: string, alt: string) => `<a href="${mode}/${name}.${ext}"><img loading="lazy" src="${mode}/${name}.${ext}" alt="${alt}"></a>`;
  return `<section id="${mode}-${name}">
  <h3>${esc(name)} <span class="score">${percent.toFixed(2)} %</span></h3>
  <div class="shots">${img("side.png", "app left, web right")}${img("diff.png", "diff")}</div>
  <p class="muted">Left: app. Right: website. Diff: red pixels differ. Full size: <a href="${mode}/${name}.app.png">app</a>, <a href="${mode}/${name}.web.png">web</a>.</p>
  <details><summary>Measurements: ${matches.length} texts on both sides, ${appOnly.length} only in the app, ${webOnly.length} only on the web</summary>
    <h4>Texts on both sides, worst first (app in dp, web in CSS px, y from the content top)</h4>
    <table><tr><th>text</th><th>app x, y</th><th>app h</th><th>web x, y</th><th>web h</th><th>web minus app x, y</th><th>h diff</th><th>web size / weight / line</th></tr>${textRows}</table>
    <p><b>Only in the app:</b> ${list(appOnly)}</p>
    <p><b>Only on the web:</b> ${list(webOnly)}</p>
    <h4>Web parts (computed styles)</h4><table><tr><th>part</th><th>x, y</th><th>size</th><th>style</th></tr>${parts}</table>
    <h4>App nodes with a test tag (dp)</h4><table><tr><th>tag</th><th>x, y</th><th>size</th></tr>${ids}</table>
    <h4>Fonts Chrome drew with</h4><p>${fonts || "none"}</p>
  </details>
</section>`;
}

export async function report(out: string, modes: string[], names: string[]) {
  const results: Record<string, Record<string, { percent: number }>> = {};
  for (const m of modes) results[m] = await Bun.file(join(out, m, "results.json")).json();
  const head = `<tr><th>screen</th>${modes.map((m) => `<th>${esc(m)}</th>`).join("")}</tr>`;
  const body = names
    .map((n) => `<tr><td>${esc(n)}</td>${modes.map((m) => {
      const p = results[m][n]?.percent;
      return `<td>${p === undefined ? "" : `<a href="#${m}-${n}">${p.toFixed(2)} %</a>`}</td>`;
    }).join("")}</tr>`)
    .join("");
  const diffs = existsSync(join(out, "differences.md")) ? markdown(await Bun.file(join(out, "differences.md")).text()) : "";
  const sections: string[] = [];
  for (const m of modes) {
    sections.push(`<h2>${esc(m)}</h2>`);
    for (const n of names) sections.push(await screen(out, m, n, results[m][n]?.percent));
  }
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>SplitIter: website against app</title>
<style>
body{font:15px/1.5 system-ui,sans-serif;margin:0 auto;max-width:1200px;padding:24px;color:#1b1c1a;background:#fafaf7}
h1{margin:0 0 4px}h2{margin-top:40px;border-bottom:2px solid #ccc}h3{margin:28px 0 8px}
table{border-collapse:collapse;font-size:13px;margin:8px 0}td,th{border:1px solid #ddd;padding:3px 6px;text-align:left;vertical-align:top}
.score{font-weight:400;color:#8a3b12}.muted{color:#666}.small{font-size:12px}.bad{background:#fde3dc}
.shots{display:flex;gap:12px;align-items:flex-start;flex-wrap:wrap}.shots img{height:640px;border:1px solid #ccc}
code{font-size:12px;background:#eee;padding:0 3px;border-radius:3px}
</style></head><body>
<h1>SplitIter: website against app</h1>
<p class="muted">The app is the reference. Both sides show the same fixture on a 1080 x 2424 px, 420 dpi screen (a 412 CSS px wide viewport at device pixel ratio 2.625 on the web), status and navigation bar cut off. Mismatch is the share of pixels pixelmatch marks as different (threshold 0.1).</p>
<table>${head}${body}</table>
${diffs ? `<section class="diffs">${diffs}</section>` : ""}
${sections.join("\n")}
</body></html>`;
  writeFileSync(join(out, "report.html"), html);
}
