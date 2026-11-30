// Every text key the website asks for exists in English and Dutch. A missing key shows on the
// page as the key itself ("member.rename"), so this catches it before a person does.

import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { translator } from "../src/i18n";

const SRC = join(import.meta.dir, "../src");
const files = [...readdirSync(SRC).map((f) => join(SRC, f)), ...readdirSync(join(SRC, "web")).map((f) => join(SRC, "web", f))].filter((f) => /\.tsx?$/.test(f));

describe("texts", () => {
  test("every literal key in t(...) and plural(t, ...) has an English and a Dutch text", () => {
    const en = translator("en");
    const nl = translator("nl");
    const missing: string[] = [];
    for (const f of files) {
      const src = readFileSync(f, "utf8");
      for (const m of src.matchAll(/\b(?:t|tr\(c\)|plural\(t,)\s*\(?\s*"([a-z][\w-]*(?:\.[\w-]+)*)"/g)) {
        const key = m[1];
        // plural() asks for the key, and the key plus .one for one.
        const keys = m[0].startsWith("plural") ? [`${key}.one`, key] : [key];
        for (const k of keys) if (en(k) === k && nl(k) === k) missing.push(`${f.slice(SRC.length + 1)}: ${k}`);
      }
    }
    expect([...new Set(missing)]).toEqual([]);
  });
});
