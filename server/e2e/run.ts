// Runs each e2e file in a bun process of its own, one after the other, so one file's server or
// browser can't hold up the next. Exits non-zero when any file fails.
//
//   bun e2e/run.ts                 every file
//   bun e2e/run.ts settings admin  only the files whose name contains one of these

import { readdirSync } from "node:fs";
import { join } from "node:path";

const dir = import.meta.dir;
const wanted = process.argv.slice(2);
const files = readdirSync(dir)
  .filter((f) => f.endsWith(".e2e.ts") && (!wanted.length || wanted.some((w) => f.includes(w))))
  .sort();

const failed: string[] = [];
for (const f of files) {
  const p = Bun.spawnSync(["bun", "test", "--timeout", "600000", join(dir, f)], { cwd: join(dir, ".."), stdout: "inherit", stderr: "inherit" });
  if (p.exitCode !== 0) failed.push(f);
}
console.log(failed.length ? `\ne2e: ${failed.length} of ${files.length} files failed: ${failed.join(", ")}` : `\ne2e: all ${files.length} files passed`);
process.exit(failed.length ? 1 : 0);
