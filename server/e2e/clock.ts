// Preloaded into the e2e server (bun --preload): the clock starts at E2E_NOW and runs from there,
// so "today", the due rule and the seeded dates line up on every run, while event times still
// move forward and rate-limit windows still pass.

const start = Date.parse(process.env.E2E_NOW ?? "2026-11-28T11:00:00Z");
const Real = Date;
const realStart = Real.now();
const now = () => start + (Real.now() - realStart);

class RunningDate extends Real {
  constructor(...args: any[]) {
    if (args.length === 0) super(now());
    else super(...(args as [any]));
  }
  static now() {
    return now();
  }
}

globalThis.Date = RunningDate as DateConstructor;
