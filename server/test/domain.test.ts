import { describe, expect, test } from "bun:test";
import { allocate, convert, format, parseAmount, plain } from "../src/money";
import { occurrence, occurrencesBetween } from "../src/dates";
import {
  apply,
  balances,
  type Context,
  DomainError,
  dueOccurrences,
  effects,
  type LedgerState,
  settle,
  type StoredEvent,
  validate,
} from "../src/domain";

const ctx: Context = { userActive: (u) => ["u1", "u2", "u3"].includes(u), canPick: () => true, photoInLedger: () => true };

let seq = 0;
function run(events: { type: string; data: any; user?: string }[], state: LedgerState | null = null) {
  for (const e of events) {
    const user = e.user ?? "u1";
    const data = validate(state, "L", { id: "e" + seq, type: e.type, data: e.data }, user, ctx);
    const ev: StoredEvent = { seq: ++seq, id: "e" + seq, ledger: "L", user, at: "2026-11-01T10:00:00Z", type: e.type, data };
    state = apply(state, ev);
  }
  return state!;
}

const group = () =>
  run([
    {
      type: "ledger.created",
      data: {
        kind: "group",
        name: "Trip",
        currency: "EUR",
        members: [
          { id: "a", name: "Anna", user: "u1" },
          { id: "b", name: "Bob", user: "u2" },
          { id: "c", name: "Cleo", user: null },
        ],
      },
    },
  ]);

const expense = (over: any = {}) => ({
  id: "x" + Math.random().toString(36).slice(2, 8),
  kind: "expense",
  title: "Dinner",
  date: "2026-11-02",
  currency: "EUR",
  amount: 1000,
  rate: null,
  payers: [{ member: "a", amount: 1000 }],
  split: { mode: "equal", parts: [{ member: "a" }, { member: "b" }, { member: "c" }] },
  category: "eating_out",
  note: null,
  photo: null,
  ...over,
});

describe("allocate", () => {
  test("sums to total with largest remainder, ties by order", () => {
    expect(allocate(1000, [1, 1, 1])).toEqual([334, 333, 333]);
    expect(allocate(1001, [1, 1, 1])).toEqual([334, 334, 333]);
    expect(allocate(100, [2, 1])).toEqual([67, 33]);
    expect(allocate(7, [0, 1, 1])).toEqual([0, 4, 3]);
  });
  test("big numbers stay exact", () => {
    const r = allocate(99_999_999_999, [999_999, 1, 3]);
    expect(r.reduce((a, b) => a + b, 0)).toBe(99_999_999_999);
  });
});

describe("money", () => {
  test("convert across minor-unit digits", () => {
    expect(convert(10000, "USD", "EUR", "0.9")).toBe(9000);
    expect(convert(1000, "JPY", "EUR", "0.0062")).toBe(620);
    expect(convert(1000, "EUR", "JPY", "161.2")).toBe(1612);
  });
  test("parseAmount", () => {
    expect(parseAmount("12,50", "EUR")).toBe(1250);
    expect(parseAmount("12.5", "EUR")).toBe(1250);
    expect(parseAmount("1.234,56", "EUR")).toBe(123456);
    expect(parseAmount("1,234.56", "EUR")).toBe(123456);
    expect(parseAmount("1.234", "EUR")).toBe(123400);
    expect(parseAmount("€ 7", "EUR")).toBe(700);
    expect(parseAmount("1500", "JPY")).toBe(1500);
    expect(parseAmount("abc", "EUR")).toBeNull();
    expect(parseAmount("1.234", "JPY")).toBe(1234);
  });
  test("format and plain", () => {
    expect(format(123456, "EUR", "nl")).toContain("1.234,56");
    expect(plain(1205, "EUR")).toBe("12.05");
    expect(plain(-5, "EUR")).toBe("-0.05");
  });
});

describe("ledger", () => {
  test("equal split and balances", () => {
    const s = run([{ type: "entry.created", data: expense({ id: "x1" }) }], group());
    const b = balances(s);
    expect(b.get("a")).toBe(1000 - 334);
    expect(b.get("b")).toBe(-333);
    expect(b.get("c")).toBe(-333);
    expect([...b.values()].reduce((x, y) => x + y, 0)).toBe(0);
  });

  test("shares, exact, multiple payers, income", () => {
    let s = group();
    s = run(
      [
        {
          type: "entry.created",
          data: expense({
            id: "x1",
            amount: 300,
            payers: [{ member: "a", amount: 200 }, { member: "b", amount: 100 }],
            split: { mode: "shares", parts: [{ member: "a", value: 2 }, { member: "c", value: 1 }] },
          }),
        },
        {
          type: "entry.created",
          data: expense({ id: "x2", amount: 500, payers: [{ member: "a", amount: 500 }], split: { mode: "exact", parts: [{ member: "b", value: 500 }] } }),
        },
        {
          type: "entry.created",
          data: expense({ id: "x3", kind: "income", amount: 300, payers: [{ member: "c", amount: 300 }] }),
        },
      ],
      s,
    );
    const b = balances(s);
    // x1: a +200-200=0, b +100, c -100. x2: a +500, b -500. x3: c -300, everyone +100.
    expect(b.get("a")).toBe(600);
    expect(b.get("b")).toBe(-300);
    expect(b.get("c")).toBe(-300);
  });

  test("foreign currency converts once, then allocates", () => {
    const s = run(
      [{ type: "entry.created", data: expense({ id: "x1", currency: "USD", amount: 1000, rate: "0.9" }) }],
      group(),
    );
    const e = effects(s, s.entries.get("x1")!.versions[0]);
    expect(e.get("a")).toBe(900 - 300);
    expect(e.get("b")).toBe(-300);
  });

  test("revise, void and restore are new versions", () => {
    let s = run([{ type: "entry.created", data: expense({ id: "x1" }) }], group());
    s = run([{ type: "entry.revised", data: expense({ id: "x1", amount: 900, payers: [{ member: "a", amount: 900 }] }) }], s);
    expect(s.entries.get("x1")!.versions.length).toBe(2);
    expect(balances(s).get("b")).toBe(-300);
    s = run([{ type: "entry.voided", data: { id: "x1" } }], s);
    expect(balances(s).get("b")).toBe(0);
    s = run([{ type: "entry.restored", data: { id: "x1" } }], s);
    expect(balances(s).get("b")).toBe(-300);
  });

  test("settle gives fewest payments and zeroes everyone", () => {
    let s = run(
      [
        { type: "entry.created", data: expense({ id: "x1", amount: 9000, payers: [{ member: "a", amount: 9000 }] }) },
        { type: "entry.created", data: expense({ id: "x2", amount: 3000, payers: [{ member: "b", amount: 3000 }] }) },
      ],
      group(),
    );
    const t = settle(s);
    // a +6000, b -1000, c -4000
    expect(t).toEqual([
      { from: "c", to: "a", amount: 4000 },
      { from: "b", to: "a", amount: 1000 },
    ]);
    for (const [i, p] of t.entries()) {
      s = run(
        [
          {
            type: "entry.created",
            data: expense({
              id: "p" + i,
              kind: "payment",
              title: "",
              amount: p.amount,
              payers: [{ member: p.from, amount: p.amount }],
              split: { mode: "exact", parts: [{ member: p.to, value: p.amount }] },
              category: null,
            }),
          },
        ],
        s,
      );
    }
    expect([...balances(s).values()].every((v) => v === 0)).toBe(true);
    expect(settle(s)).toEqual([]);
  });

  test("validation rejects bad entries and outsiders", () => {
    const s = group();
    const bad = (data: any, user = "u1") => {
      try {
        validate(s, "L", { id: "z", type: "entry.created", data }, user, ctx);
        return null;
      } catch (e) {
        return (e as DomainError).code;
      }
    };
    expect(bad(expense({ payers: [{ member: "a", amount: 999 }] }))).toBe("invalid");
    expect(bad(expense({ split: { mode: "exact", parts: [{ member: "a", value: 1 }] } }))).toBe("invalid");
    expect(bad(expense({ currency: "USD" }))).toBe("invalid");
    expect(bad(expense({ member: "zz", payers: [{ member: "zz", amount: 1000 }] }))).toBe("invalid");
    expect(bad(expense(), "u3")).toBe("forbidden");
    expect(bad(expense({ kind: "transfer", split: { mode: "exact", parts: [{ member: "b", value: 1000 }] } }))).toBeNull();
  });

  test("leaving needs a zero balance", () => {
    const s = run([{ type: "entry.created", data: expense({ id: "x1" }) }], group());
    expect(() => validate(s, "L", { id: "q", type: "member.left", data: { id: "b" } }, "u1", ctx)).toThrow();
  });

  test("direct ledgers have two members", () => {
    expect(() =>
      run([
        {
          type: "ledger.created",
          data: { kind: "direct", name: "", currency: "EUR", members: [{ id: "a", name: "A", user: "u1" }] },
        },
      ]),
    ).toThrow();
  });
});

describe("recurring", () => {
  test("monthly clamps to month end", () => {
    expect(occurrence("2026-01-31", "month", 1, 1)).toBe("2026-02-28");
    expect(occurrence("2026-01-31", "month", 1, 2)).toBe("2026-03-31");
    expect(occurrence("2026-11-29", "week", 2, 1)).toBe("2026-12-13");
    expect(occurrencesBetween("2026-01-01", "month", 1, null, "2026-03-01", "2026-05-15")).toEqual([
      "2026-03-01",
      "2026-04-01",
      "2026-05-01",
    ]);
  });
  test("due list starts at the rule's creation and skips handled dates", () => {
    let s = run(
      [
        {
          type: "rule.created",
          data: {
            id: "r1",
            mode: "confirm",
            every: "month",
            interval: 1,
            start: "2026-10-01",
            end: null,
            template: { ...expense(), id: undefined, date: undefined },
          },
        },
      ],
      group(),
    );
    const r = s.rules.get("r1")!;
    // Created 2026-11-01, so October is not due.
    expect(dueOccurrences(r, "2026-12-05")).toEqual(["2026-11-01", "2026-12-01"]);
    s = run([{ type: "rule.skipped", data: { id: "r1", occurrence: "2026-11-01" } }], s);
    s = run([{ type: "entry.created", data: expense({ id: "x9", rule: "r1", occurrence: "2026-12-01" }) }], s);
    expect(dueOccurrences(s.rules.get("r1")!, "2026-12-05")).toEqual([]);
  });
});
