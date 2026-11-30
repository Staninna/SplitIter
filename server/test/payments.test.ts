// Paying back: pay-back requests, repayments that wait for their receiver, "Not received", the
// 3-day reminder and the 7-day confirmation, and who hears about what.

import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  apply,
  audience,
  balances,
  type Context,
  DomainError,
  type LedgerState,
  paySite,
  requestStatus,
  type StoredEvent,
  validate,
} from "../src/domain";
import { buildApp } from "../src/app";
import { runPaymentJobs } from "../src/jobs";
import { requestsJson, requestedSum } from "../src/present";
import { format } from "../src/money";
import { Store } from "../src/store";

const eur = (n: number) => format(n, "EUR");

const ctx: Context = { userActive: (u) => ["u1", "u2", "u3"].includes(u), canPick: () => true, photoInLedger: () => true };

let seq = 0;
/** Validates and applies events in order, as `user` (u1 by default) or as the server. */
function run(events: { type: string; data: any; user?: string; system?: boolean }[], state: LedgerState | null = null) {
  for (const e of events) {
    const user = e.system ? "system" : (e.user ?? "u1");
    const data = validate(state, "L", { id: "e" + seq, type: e.type, data: e.data }, user, ctx, { system: e.system });
    state = apply(state, { seq: ++seq, id: "e" + seq, ledger: "L", user, at: "2026-11-01T10:00:00Z", type: e.type, data });
  }
  return state!;
}

const refused = (fn: () => unknown, code: string) => {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(DomainError);
    expect((e as DomainError).code).toBe(code);
    return;
  }
  throw new Error("expected " + code);
};

/** Anna (a, u1) paid 30.00 for three: Bob (b, u2) and Cleo (c, u3) each owe her 10.00. */
const trip = () =>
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
    {
      type: "entry.created",
      data: {
        id: "dinner",
        kind: "expense",
        title: "Dinner",
        date: "2026-11-01",
        currency: "EUR",
        amount: 3000,
        rate: null,
        payers: [{ member: "a", amount: 3000 }],
        split: { mode: "equal", parts: [{ member: "a" }, { member: "b" }, { member: "c" }] },
        category: null,
        note: null,
        photo: null,
      },
    },
  ]);

const payment = (id: string, from: string, to: string, amount: number, over: any = {}) => ({
  id,
  kind: "payment",
  title: "",
  date: "2026-11-02",
  currency: "EUR",
  amount,
  rate: null,
  payers: [{ member: from, amount }],
  split: { mode: "exact", parts: [{ member: to, value: amount }] },
  category: null,
  note: null,
  photo: null,
  ...over,
});

const bal = (s: LedgerState) => Object.fromEntries(balances(s));

describe("repayments", () => {
  test("the payer's waits and counts nowhere until the receiver says Received", () => {
    let s = run([{ type: "entry.created", data: payment("p1", "b", "a", 1000), user: "u2" }], trip());
    expect(s.entries.get("p1")!.waiting).toBe(true);
    expect(bal(s)).toEqual({ a: 2000, b: -1000, c: -1000 });
    // Only the receiver answers.
    refused(() => run([{ type: "settlement.confirmed", data: { id: "p1" }, user: "u2" }], s), "forbidden");
    refused(() => run([{ type: "settlement.confirmed", data: { id: "p1" }, user: "u3" }], s), "forbidden");
    s = run([{ type: "settlement.confirmed", data: { id: "p1" }, user: "u1" }], s);
    expect(s.entries.get("p1")!.waiting).toBe(false);
    expect(bal(s)).toEqual({ a: 1000, b: 0, c: -1000 });
    // Answered once.
    refused(() => run([{ type: "settlement.confirmed", data: { id: "p1" }, user: "u1" }], s), "invalid");
  });

  test("the receiver's counts at once, and so does one the server adds", () => {
    const s = run([{ type: "entry.created", data: payment("p1", "c", "a", 1000), user: "u1" }], trip());
    expect(s.entries.get("p1")!.waiting).toBe(false);
    expect(bal(s)).toEqual({ a: 1000, b: -1000, c: 0 });
    const t = run([{ type: "entry.created", data: payment("p2", "c", "a", 1000), system: true }], trip());
    expect(t.entries.get("p2")!.waiting).toBe(false);
  });

  test("someone else recording it waits for the receiver too", () => {
    const s = run([{ type: "entry.created", data: payment("p1", "b", "a", 1000), user: "u3" }], trip());
    expect(s.entries.get("p1")!.waiting).toBe(true);
  });

  test("a payment from before 0.5, without the mark, still counts at once", () => {
    // Stored as 0.4 stored it: no `waiting`, recorded by the payer.
    const old: StoredEvent = { seq: 99, id: "old", ledger: "L", user: "u2", at: "2026-10-01T10:00:00Z", type: "entry.created", data: payment("p0", "b", "a", 1000) };
    const s = apply(trip(), old);
    expect(s.entries.get("p0")!.waiting).toBe(false);
    expect(bal(s)).toEqual({ a: 1000, b: 0, c: -1000 });
  });

  test("Not received undoes it, and it can't be restored", () => {
    let s = run([{ type: "entry.created", data: payment("p1", "b", "a", 1000), user: "u2" }], trip());
    s = run([{ type: "settlement.disputed", data: { id: "p1", message: "  not on my account  " }, user: "u1" }], s);
    const e = s.entries.get("p1")!;
    expect(e).toMatchObject({ voided: true, waiting: false, notReceived: { by: "u1", message: "not on my account" } });
    expect(bal(s)).toEqual({ a: 2000, b: -1000, c: -1000 });
    refused(() => run([{ type: "entry.restored", data: { id: "p1" }, user: "u2" }], s), "invalid");
  });

  test("changing the money of a payment waits again; a new title doesn't", () => {
    let s = run([{ type: "entry.created", data: payment("p1", "b", "a", 1000), user: "u2" }], trip());
    s = run([{ type: "settlement.confirmed", data: { id: "p1" }, user: "u1" }], s);
    s = run([{ type: "entry.revised", data: payment("p1", "b", "a", 1000, { title: "Cash" }), user: "u2" }], s);
    expect(s.entries.get("p1")!.waiting).toBe(false);
    s = run([{ type: "entry.revised", data: payment("p1", "b", "a", 900), user: "u2" }], s);
    expect(s.entries.get("p1")!.waiting).toBe(true);
    expect(bal(s)).toEqual({ a: 2000, b: -1000, c: -1000 });
    // The receiver's own change counts at once.
    s = run([{ type: "entry.revised", data: payment("p1", "b", "a", 900), user: "u1" }], s);
    expect(s.entries.get("p1")!.waiting).toBe(false);
    expect(bal(s)).toEqual({ a: 1100, b: -100, c: -1000 });
  });
});

describe("pay-back requests", () => {
  test("ask for at most the debt, several at once, and only from someone who owes you", () => {
    let s = trip();
    refused(() => run([{ type: "payment.requested", data: { id: "r0", from: "b", amount: 1001 } }], s), "too_much");
    refused(() => run([{ type: "payment.requested", data: { id: "r0", from: "a", amount: 100 }, user: "u2" }], s), "nothing_owed");
    refused(() => run([{ type: "payment.requested", data: { id: "r0", from: "a", amount: 100 } }], s), "invalid");
    refused(() => run([{ type: "payment.requested", data: { id: "r0", from: "b", amount: 0 } }], s), "invalid");
    s = run(
      [
        { type: "payment.requested", data: { id: "r1", from: "b", amount: 1000 } },
        { type: "payment.requested", data: { id: "r2", from: "b", amount: 600, link: "https://tikkie.me/pay/abc" } },
      ],
      s,
    );
    expect(s.requests.get("r1")).toMatchObject({ from: "b", to: "a", by: "u1", amount: 1000, link: null, cancelled: false });
    expect(s.requests.get("r2")).toMatchObject({ link: "https://tikkie.me/pay/abc", linkAt: "2026-11-01T10:00:00Z" });
    // Together they ask for more than Bob owes: clients warn with this.
    expect(requestedSum(s, "b", "a")).toBe(1600);
    // A request keeps its amount when balances move, and doesn't count in them.
    expect(bal(s)).toEqual({ a: 2000, b: -1000, c: -1000 });
    refused(() => run([{ type: "payment.requested", data: { id: "r1", from: "c", amount: 1 } }], s), "exists");
  });

  test("the link: any https address, added or replaced later, only by the asker", () => {
    let s = run([{ type: "payment.requested", data: { id: "r1", from: "b", amount: 1000 } }], trip());
    for (const bad of ["http://tikkie.me/x", "tikkie.me/x", "https://", "javascript:alert(1)", "https://a b.nl"])
      refused(() => run([{ type: "payment.link_set", data: { id: "r1", link: bad } }], s), "invalid_link");
    refused(() => run([{ type: "payment.link_set", data: { id: "r1", link: "https://bunq.me/anna" }, user: "u2" }], s), "forbidden");
    s = run([{ type: "payment.link_set", data: { id: "r1", link: "https://example.org/pay" } }], s);
    expect(s.requests.get("r1")!.link).toBe("https://example.org/pay");
  });

  test("known payment sites by host", () => {
    expect(paySite("https://tikkie.me/pay/Tikkie/abc")).toEqual({ key: "tikkie", name: "Tikkie" });
    expect(paySite("https://betaalverzoek.rabobank.nl/betaalverzoek/?id=1")?.key).toBe("rabobank");
    expect(paySite("https://ideal.nl/betalen/abc")).toEqual({ key: "ideal", name: "iDEAL" });
    expect(paySite("https://pay.ideal.nl/transactions/abc")).toEqual({ key: "ideal", name: "iDEAL" });
    expect(paySite("https://ideal.nl.example.com/x")).toBeNull();
    expect(paySite("https://www.ing.nl/payreq/m/?trxid=1")?.key).toBe("ing");
    expect(paySite("https://www.abnamro.nl/x")?.key).toBe("abnamro");
    expect(paySite("https://bunq.me/anna/10")?.name).toBe("bunq.me");
    expect(paySite("https://revolut.me/anna")?.key).toBe("revolut");
    expect(paySite("https://tikkie.me.evil.example/pay")).toBeNull();
    expect(paySite("https://nottikkie.me/pay")).toBeNull();
    expect(paySite(null)).toBeNull();
  });

  test("paying it, Not received, paying again, and Received", () => {
    let s = run([{ type: "payment.requested", data: { id: "r1", from: "b", amount: 700 } }], trip());
    // The whole amount, from the person asked to the asker.
    refused(() => run([{ type: "entry.created", data: payment("p1", "b", "a", 600, { request: "r1" }), user: "u2" }], s), "invalid");
    refused(() => run([{ type: "entry.created", data: payment("p1", "c", "a", 700, { request: "r1" }), user: "u3" }], s), "invalid");
    s = run([{ type: "entry.created", data: payment("p1", "b", "a", 700, { request: "r1" }), user: "u2" }], s);
    expect(requestStatus(s, s.requests.get("r1")!)).toBe("waiting");
    refused(() => run([{ type: "entry.created", data: payment("p2", "b", "a", 700, { request: "r1" }), user: "u2" }], s), "exists");
    // Its people and amount stay.
    refused(() => run([{ type: "entry.revised", data: payment("p1", "b", "a", 500), user: "u2" }], s), "invalid");

    s = run([{ type: "settlement.disputed", data: { id: "p1", message: "nothing yet" }, user: "u1" }], s);
    expect(requestStatus(s, s.requests.get("r1")!)).toBe("open");
    expect(s.requests.get("r1")!.notReceived).toEqual({ at: "2026-11-01T10:00:00Z", message: "nothing yet" });
    expect(requestsJson(s)[0]).toMatchObject({ id: "r1", status: "open", payment: null, not_received: { message: "nothing yet" } });

    s = run([{ type: "entry.created", data: payment("p2", "b", "a", 700, { request: "r1" }), user: "u2" }], s);
    expect(s.requests.get("r1")!.notReceived).toBeNull();
    expect(requestsJson(s)[0]).toMatchObject({ status: "waiting", payment: "p2" });
    s = run([{ type: "settlement.confirmed", data: { id: "p2" }, user: "u1" }], s);
    expect(requestStatus(s, s.requests.get("r1")!)).toBe("paid");
    expect(requestsJson(s)).toEqual([]);
    expect(bal(s)).toEqual({ a: 1300, b: -300, c: -1000 });
    // Over: no more answers, links or cancelling.
    refused(() => run([{ type: "payment.cancelled", data: { id: "r1" } }], s), "invalid");
    refused(() => run([{ type: "payment.link_set", data: { id: "r1", link: "https://tikkie.me/x" } }], s), "invalid");
  });

  test("the asker records it as received at once, or cancels it", () => {
    let s = run(
      [
        { type: "payment.requested", data: { id: "r1", from: "b", amount: 1000 } },
        { type: "payment.requested", data: { id: "r2", from: "c", amount: 1000 } },
      ],
      trip(),
    );
    s = run([{ type: "entry.created", data: payment("p1", "b", "a", 1000, { request: "r1" }), user: "u1" }], s);
    expect(requestStatus(s, s.requests.get("r1")!)).toBe("paid");
    refused(() => run([{ type: "payment.cancelled", data: { id: "r2" }, user: "u3" }], s), "forbidden");
    s = run([{ type: "payment.cancelled", data: { id: "r2" } }], s);
    expect(requestStatus(s, s.requests.get("r2")!)).toBe("cancelled");
    refused(() => run([{ type: "entry.created", data: payment("p2", "c", "a", 1000, { request: "r2" }), user: "u3" }], s), "invalid");
  });

  test("reminders and confirmations come from the server only", () => {
    let s = run(
      [
        { type: "payment.requested", data: { id: "r1", from: "b", amount: 1000 } },
        { type: "entry.created", data: payment("p1", "c", "a", 1000), user: "u3" },
      ],
      trip(),
    );
    refused(() => run([{ type: "payment.reminded", data: { id: "r1" } }], s), "invalid");
    s = run([{ type: "payment.reminded", data: { id: "r1" }, system: true }], s);
    expect(s.requests.get("r1")!.reminded).toBe(true);
    refused(() => run([{ type: "payment.reminded", data: { id: "r1" }, system: true }], s), "invalid");
    // The server's Received also passes in an archived ledger.
    s = run([{ type: "ledger.archived", data: {} }], s);
    s = run([{ type: "settlement.confirmed", data: { id: "p1" }, system: true }], s);
    expect(bal(s).c).toBe(0);
  });

  test("who hears: the payer about requests and Not received, nobody about Received", () => {
    let s = run([{ type: "payment.requested", data: { id: "r1", from: "b", amount: 1000 } }], trip());
    const ev = (type: string, data: any, user = "u1"): StoredEvent => ({ seq: 1, id: "x", ledger: "L", user, at: "", type, data });
    expect(audience(s, ev("payment.requested", { id: "r1" }))).toEqual(["u2"]);
    expect(audience(s, ev("payment.reminded", { id: "r1" }, "system"))).toEqual(["u2"]);
    s = run([{ type: "entry.created", data: payment("p1", "b", "a", 1000, { request: "r1" }), user: "u2" }], s);
    expect(audience(s, ev("entry.created", { id: "p1" }, "u2"))).toBeNull();
    expect(audience(s, ev("settlement.disputed", { id: "p1" }))).toEqual(["u2"]);
    expect(audience(s, ev("settlement.confirmed", { id: "p1" }))).toEqual([]);
  });
});

describe("over the API, with the server's jobs", () => {
  const dir = mkdtempSync(join(tmpdir(), "splititer-pay-"));
  const store = new Store(dir);
  const app = buildApp(store, { dataDir: dir, publicUrl: "https://split.test", port: 0, androidCertSha256: [], vapidPublic: "k" });
  const call = async (method: string, path: string, token: string, body?: unknown) => {
    const res = await app.fetch(
      new Request("https://split.test" + path, {
        method,
        headers: { authorization: "Bearer " + token, ...(body ? { "content-type": "application/json" } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      }),
    );
    return { status: res.status, json: (await res.json().catch(() => null)) as any };
  };
  // Anna is an admin, so she may put anyone in a ledger.
  const account = async (name: string) => {
    const u = store.createUser(name, name === "Anna");
    await store.setPassword(u.id, "test-password");
    const r = store.redeemInvite(store.createInvite(u.id), "phone")!;
    return { id: u.id, token: r.token };
  };
  const post = (token: string, type: string, data: any) => call("POST", "/api/ledgers/pay/events", token, { id: crypto.randomUUID(), type, data });

  test("a request reaches the payer only; the 3-day reminder and the 7-day Received come once", async () => {
    const anna = await account("Anna");
    const bob = await account("Bob");
    const cleo = await account("Cleo");
    const members = [
      { id: "a", name: "Anna", user: anna.id },
      { id: "b", name: "Bob", user: bob.id },
      { id: "c", name: "Cleo", user: cleo.id },
    ];
    expect((await post(anna.token, "ledger.created", { kind: "group", name: "Trip", currency: "EUR", members })).status).toBe(201);
    const since = store.lastSeq();
    const dinner = { kind: "expense", title: "Dinner", date: "2026-11-01", currency: "EUR", amount: 3000, rate: null, payers: [{ member: "a", amount: 3000 }], split: { mode: "equal", parts: members.map((m) => ({ member: m.id, value: 1 })) }, category: null, note: null, photo: null };
    expect((await post(anna.token, "entry.created", { id: "dinner", ...dinner })).status).toBe(201);
    expect((await post(anna.token, "payment.requested", { id: "r1", from: "b", amount: 1000, link: "https://tikkie.me/pay/x" })).status).toBe(201);
    expect((await post(anna.token, "payment.requested", { id: "r2", from: "b", amount: 2000 })).json).toMatchObject({ error: "too_much" });

    const state = (await call("GET", "/api/ledgers/pay", bob.token)).json;
    expect(state.requests).toEqual([
      expect.objectContaining({ id: "r1", from: "b", to: "a", amount: 1000, status: "open", link_site: { key: "tikkie", name: "Tikkie" }, payment: null }),
    ]);
    expect(state.settle).toContainEqual({ from: "b", to: "a", amount: 1000, requested: 1000 });

    // Bob hears of the request; Cleo doesn't.
    const bobs = (await call("GET", `/api/changes?since=${since}`, bob.token)).json.items;
    expect(bobs.map((i: any) => i.type)).toEqual(["entry.created", "payment.requested"]);
    expect(bobs[1]).toMatchObject({ amount: 1000, currency: "EUR", name: "Anna", text: `Anna asks you to pay back ${eur(1000)}`, confirm: null });
    const cleos = (await call("GET", `/api/changes?since=${since}`, cleo.token)).json.items;
    expect(cleos.map((i: any) => i.type)).toEqual(["entry.created"]);

    // Cleo says she paid: Anna is asked to confirm.
    const pay = { kind: "payment", title: "", date: "2026-11-02", currency: "EUR", amount: 1000, rate: null, payers: [{ member: "c", amount: 1000 }], split: { mode: "exact", parts: [{ member: "a", value: 1000 }] }, category: null, note: null, photo: null };
    expect((await post(cleo.token, "entry.created", { id: "p1", ...pay })).status).toBe(201);
    const annas = (await call("GET", `/api/changes?since=${since}`, anna.token)).json.items;
    expect(annas.at(-1)).toMatchObject({ type: "entry.created", confirm: "p1", name: "Cleo", text: `Cleo says they paid you ${eur(1000)}. Did you get it?` });
    const ledger = (await call("GET", "/api/ledgers/pay", anna.token)).json;
    expect(ledger.entries.find((e: any) => e.id === "p1")).toMatchObject({ waiting: true, request: null, not_received: null });
    expect(ledger.members.find((m: any) => m.id === "c").balance).toBe(-1000);

    // Nothing is due yet.
    expect(runPaymentJobs(store)).toEqual({ reminded: 0, confirmed: 0 });
    const later = Date.now() + 8 * 86_400_000;
    expect(runPaymentJobs(store, later)).toEqual({ reminded: 1, confirmed: 1 });
    expect(runPaymentJobs(store, later)).toEqual({ reminded: 0, confirmed: 0 });
    const after = (await call("GET", "/api/ledgers/pay", anna.token)).json;
    expect(after.members.find((m: any) => m.id === "c").balance).toBe(0);
    expect(after.activity.map((a: any) => a.text).slice(0, 2)).toEqual([
      `SplitIter reminded Bob to pay back ${eur(1000)}`,
      `${eur(1000)} from Cleo to Anna counts now, after 7 days`,
    ]);
    // The reminder goes to Bob; the 7-day Received to nobody.
    const last = store.lastSeq() - 2;
    expect((await call("GET", `/api/changes?since=${last}`, bob.token)).json.items.map((i: any) => i.type)).toEqual(["payment.reminded"]);
    expect((await call("GET", `/api/changes?since=${last}`, cleo.token)).json.items).toEqual([]);
    expect((await call("GET", `/api/changes?since=${last}`, anna.token)).json.items).toEqual([]);
  });
});
