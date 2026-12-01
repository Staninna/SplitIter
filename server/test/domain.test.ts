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
          { id: "c", name: "Cleo", user: "u3" },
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
    expect(plain(1205, "EUR", "nl")).toBe("12,05");
    expect(parseAmount(plain(123456, "EUR", "nl"), "EUR")).toBe(123456);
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
    expect(bad(expense(), "u4")).toBe("forbidden");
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

describe("guests are gone", () => {
  const code = (fn: () => unknown) => {
    try {
      fn();
      return null;
    } catch (e) {
      return (e as DomainError).code;
    }
  };

  test("nothing makes, renames or links a guest any more", () => {
    const created = (members: any[]) => () => validate(null, "L", { id: "z", type: "ledger.created", data: { kind: "group", name: "T", currency: "EUR", members } }, "u1", ctx);
    expect(code(created([{ id: "a", name: "A", user: "u1" }, { id: "g", name: "Guest", user: null }]))).toBe("invalid");
    const s = group();
    expect(code(() => validate(s, "L", { id: "z", type: "member.added", data: { id: "g", name: "Guest", user: null } }, "u1", ctx))).toBe("invalid");
    expect(code(() => validate(s, "L", { id: "z", type: "member.renamed", data: { id: "c", name: "C" } }, "u1", ctx))).toBe("invalid");
    expect(code(() => validate(s, "L", { id: "z", type: "member.linked", data: { id: "c", user: "u3" } }, "u1", ctx))).toBe("invalid");
  });

  test("old guest events still replay", () => {
    // As stored before guests went: a guest made, renamed, given an expense, then linked.
    const at = "2026-01-01T10:00:00Z";
    const evs: StoredEvent[] = [
      { seq: 1, id: "o1", ledger: "O", user: "u1", at, type: "ledger.created", data: { kind: "group", name: "Old", currency: "EUR", members: [{ id: "a", name: "Anna", user: "u1" }, { id: "g", name: "Gus", user: null }] } },
      { seq: 2, id: "o2", ledger: "O", user: "u1", at, type: "member.added", data: { id: "h", name: "Hal", user: null } },
      { seq: 3, id: "o3", ledger: "O", user: "u1", at, type: "member.renamed", data: { id: "g", name: "Guus" } },
      { seq: 4, id: "o4", ledger: "O", user: "u1", at, type: "entry.created", data: { ...expense({ id: "x" }), split: { mode: "equal", parts: [{ member: "a", value: 1 }, { member: "g", value: 1 }] } } },
      { seq: 5, id: "o5", ledger: "O", user: "u1", at, type: "member.linked", data: { id: "g", user: "u2" } },
    ];
    let s: LedgerState | null = null;
    for (const e of evs) s = apply(s, e);
    expect(s!.members.map((m) => [m.id, m.name, m.user])).toEqual([
      ["a", "Anna", "u1"],
      ["g", "Guus", "u2"],
      ["h", "Hal", null],
    ]);
    expect(balances(s!).get("g")).toBe(-500);
  });
});

describe("categories", () => {
  const added = () => run([{ type: "category.added", data: { id: "k1", name: "Ski", emoji: "⛷️" } }], group());

  test("the ledger's own ones change name and emoji, built-in ones don't", () => {
    const s = run([{ type: "category.updated", data: { id: "k1", name: "Skiing", emoji: "🎿" } }], added());
    expect(s.categories).toEqual([{ id: "k1", name: "Skiing", emoji: "🎿", removed: false }]);
    expect(() => validate(s, "L", { id: "z", type: "category.updated", data: { id: "groceries", name: "Food", emoji: "🍞" } }, "u1", ctx)).toThrow();
    expect(() => validate(s, "L", { id: "z", type: "category.updated", data: { id: "k1", name: "", emoji: "🎿" } }, "u1", ctx)).toThrow();
  });

  test("a removed one stays on its entries, can't be picked anew, and goes once", () => {
    let s = run([{ type: "entry.created", data: expense({ id: "old", category: "k1" }) }], added());
    s = run([{ type: "category.removed", data: { id: "k1" } }], s);
    expect(s.categories[0].removed).toBe(true);
    expect(() => validate(s, "L", { id: "z", type: "entry.created", data: expense({ id: "new", category: "k1" }) }, "u1", ctx)).toThrow("no such category");
    // Editing the old entry keeps its category.
    s = run([{ type: "entry.revised", data: expense({ id: "old", category: "k1", title: "Lift" }) }], s);
    expect(s.entries.get("old")!.versions[1].category).toBe("k1");
    // Another entry can't move to it.
    s = run([{ type: "entry.created", data: expense({ id: "other", category: "groceries" }) }], s);
    expect(() => validate(s, "L", { id: "z", type: "entry.revised", data: expense({ id: "other", category: "k1" }) }, "u1", ctx)).toThrow();
    expect(() => validate(s, "L", { id: "z", type: "category.removed", data: { id: "k1" } }, "u1", ctx)).toThrow();
    expect(() => validate(s, "L", { id: "z", type: "category.updated", data: { id: "k1", name: "Ski", emoji: "⛷️" } }, "u1", ctx)).toThrow();
  });

  test("a rule whose category went keeps adding entries with it", () => {
    let s = run(
      [{ type: "rule.created", data: { id: "r", mode: "auto", every: "month", interval: 1, start: "2026-11-01", end: null, template: { ...expense({ category: "k1" }), id: undefined, date: undefined } } }],
      added(),
    );
    s = run([{ type: "category.removed", data: { id: "k1" } }], s);
    s = run([{ type: "entry.created", data: expense({ id: "auto", category: "k1", rule: "r", occurrence: "2026-12-01" }) }], s);
    expect(s.entries.get("auto")!.versions[0].category).toBe("k1");
  });
});

describe("deleting a ledger", () => {
  const code = (fn: () => unknown) => {
    try {
      fn();
      return null;
    } catch (e) {
      return (e as DomainError).code;
    }
  };
  const ev = (s: LedgerState, type: string, data: any, user: string) => () => validate(s, "L", { id: "z", type, data }, user, ctx);

  test("everyone with an account agrees; the asker counts", () => {
    let s = run([{ type: "ledger.delete_requested", data: { id: "q" }, user: "u1" }], group());
    expect([...s.deleteRequest!.agreed]).toEqual(["u1"]);
    expect(code(ev(s, "ledger.delete_requested", { id: "q2" }, "u2"))).toBe("exists");
    expect(code(ev(s, "ledger.delete_confirmed", { id: "q" }, "u1"))).toBe("invalid");
    expect(code(ev(s, "ledger.delete_confirmed", { id: "other" }, "u2"))).toBe("not_found");
    // Only the server deletes, and only once everyone agreed.
    expect(code(ev(s, "ledger.deleted", {}, "u1"))).toBe("invalid");
    expect(code(() => validate(s, "L", { id: "z", type: "ledger.deleted", data: {} }, "system", ctx, { system: true }))).toBe("invalid");
    s = run([{ type: "ledger.delete_confirmed", data: { id: "q" }, user: "u2" }, { type: "ledger.delete_confirmed", data: { id: "q" }, user: "u3" }], s);
    expect(validate(s, "L", { id: "z", type: "ledger.deleted", data: {} }, "system", ctx, { system: true })).toEqual({ request: "q" });
  });

  test("one 'keep it' or the asker cancelling ends it", () => {
    const asked = run([{ type: "ledger.delete_requested", data: { id: "q" }, user: "u1" }], group());
    expect(code(ev(asked, "ledger.delete_declined", { id: "q" }, "u1"))).toBe("invalid");
    expect(code(ev(asked, "ledger.delete_cancelled", { id: "q" }, "u2"))).toBe("forbidden");
    expect(code(ev(group(), "ledger.delete_declined", { id: "q" }, "u2"))).toBe("not_found");
    const kept = run([{ type: "ledger.delete_requested", data: { id: "k" }, user: "u1" }, { type: "ledger.delete_declined", data: { id: "k" }, user: "u3" }], group());
    expect(kept.deleteRequest).toBeNull();
    const cancelled = run([{ type: "ledger.delete_requested", data: { id: "c" }, user: "u2" }, { type: "ledger.delete_cancelled", data: { id: "c" }, user: "u2" }], group());
    expect(cancelled.deleteRequest).toBeNull();
  });

  test("works on an archived ledger, and a deleted one takes nothing more", () => {
    let s = run([{ type: "ledger.archived", data: {} }, { type: "ledger.delete_requested", data: { id: "q" } }], group());
    for (const u of ["u2", "u3"]) s = run([{ type: "ledger.delete_confirmed", data: { id: "q" }, user: u }], s);
    s = apply(s, { seq: 999, id: "d", ledger: "L", user: "system", at: "2026-11-02T10:00:00Z", type: "ledger.deleted", data: { request: "q" } });
    expect(s.deleted).toBe(true);
    expect(code(ev(s, "entry.created", expense({ id: "late" }), "u1"))).toBe("not_found");
    expect(code(() => validate(s, "L", { id: "z", type: "ledger.restored", data: {} }, "system", ctx, { system: true }))).toBeNull();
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
