// Preloaded into the comparison server (bun --preload): every clock read returns PIXEL_NOW, so
// event times, "today" in forms, due rules and relative times come out the same on every run.
// Timers still run on the real clock.

const fixed = Date.parse(process.env.PIXEL_NOW ?? "2026-11-28T11:00:00Z");
const Real = Date;

class FixedDate extends Real {
  constructor(...args: any[]) {
    if (args.length === 0) super(fixed);
    else super(...(args as [any]));
  }
  static now() {
    return fixed;
  }
}

globalThis.Date = FixedDate as DateConstructor;
