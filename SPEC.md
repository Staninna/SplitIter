# SplitIter spec

SplitIter is a self-hosted tool for keeping track of who paid what among friends, partners,
housemates and travel buddies, and who owes whom. Think Splitser without the bank: no payment
integration, no sign-up, no tracking. Money moves outside the app; the app keeps the books.

It runs as one container on a home server at `https://splititer.stn.gg`, with a website and an
Android app on the same JSON API. Everything is FOSS under AGPL-3.0.

## Parts

| Part | Stack | Where |
|---|---|---|
| Server + website | Bun, Hono, `bun:sqlite`, server-rendered JSX + htmx | `server/` |
| Android app | Kotlin, Jetpack Compose, Material 3 Expressive, Room, OkHttp, WorkManager | `android/` |
| Design tokens | one seed colour, generated with material-color-utilities in `server/src/theme.ts` | `tools/gen-tokens.ts` writes `server/static/tokens.css` and `android/.../ui/theme/Tokens.kt` |
| Deploy | Docker image on GHCR, compose stack on the NAS, Cloudflare tunnel | `deploy/` |

Every dependency is FOSS and AGPL-compatible, its licence noted where it is declared.

## Accounts and login

- There is no sign-up. Admins create accounts.
- The first admin comes from `bun run cli create-admin <name>` inside the container. It prints an
  invite.
- A pairing link (`/invite/<token>`, random token, stored hashed) comes in two kinds, decided by
  the account it is for:
  - An **invite**, for an account that has not **joined** yet (no password). Creating an account
    gives one. It has no end date and works on any number of devices until the person has joined
    (finished setup, or set a password through a reset link). It also ends when an admin cancels
    it or makes a new one. An admin can open the same link and QR code again later, so the server
    keeps its token readable, in `invites.token`, while the invite is pending, and wipes it the
    moment the invite ends. Only admins read it. The trade-off: until the person joins, anyone who
    reads the database or an admin's account can use that link.
  - A **device link**, for one more device of someone who joined, made by that person ("Pair
    another device") or by an admin. Single use, valid for 1 day, never shown again.
- Opening either link shows a page first and pairs nothing: "<admin> invited you" (or "Sign in as
  <name>" for a device link), what SplitIter is, "Get the Android app" (`/android`, which sends the
  browser to the APK of the latest GitHub release) and "Use in browser". Only that button's POST
  uses the link, so chat link previews can't use it up. A new account goes on to setup.
- An account is `invited` (no password), `joined` (has a password) or `disabled`. The admin list
  shows that as a chip per person, the invited first, then the joined with when they were last
  seen, then the disabled. An invited person's page shows their invite again, with Send invite
  (the share sheet, or the browser's share or copy, with a ready-made message in the language the
  admin picks, their own to start with) and Cancel invite.
- Pairing creates a **device** with a long-lived random token (stored hashed). The website keeps it
  in an HttpOnly, Secure, SameSite=Lax cookie; Android sends it as `Authorization: Bearer`.
- An account has a password (argon2id) and at least one sign-in name: an email, an **alias**, or
  both. An alias is unique, case-insensitive and stored in lower case: 3 to 32 of `a-z 0-9 . _ -`,
  starting with a letter or digit, so it never holds an `@`. A sign-in name with an `@` is an email,
  one without is an alias. `POST /api/login` and the `/login` page take either in one field, plus
  the password. People change their alias and password on their profile; admins set the email.
- **Setup.** An account without a password must finish setup before anything else: choose a
  sign-in name (the admin's email counts, otherwise an email or an alias of their own) and a
  password. That holds for every device of the account, right after redeeming a pairing link and
  for accounts from before 0.5 the next time they open the app or the website. Accounts with a
  password never see it. The server enforces it: until then every API call answers 403
  `setup_required`, except `GET /api/me`, `GET /api/me/accent`, `POST /api/me/setup`,
  `POST /api/logout` and revoking the calling device. `POST /api/me/password` also passes while the
  account has a sign-in name, so apps from 0.4 finish setup on their profile. The website sends
  every page to `/setup`; the app shows a blocking setup screen. The error's `message`, in the
  account's language, says to update the app or use the website, for apps that show it as it comes.
- Admins never set passwords and there is no "forgot password" button. An admin makes a
  single-use **reset link** (`/reset/<token>`, valid 48 hours) and sends it outside SplitIter;
  opening it lets the person choose a new password and signs that device in.
- Users see, rename and revoke their own devices, and can make a pairing link for another device
  of their own. Admins can rename and disable accounts, set or clear an account's email and alias,
  revoke devices, make a new pairing or reset link and promote admins. An account with a password
  keeps an email or an alias: an admin can't clear both (422 `name_required`, with a message that
  says so).
- Admins see only the ledgers they are a member of.
- The pairing endpoints, and reading what a link is, are rate-limited per client IP
  (`CF-Connecting-IP`).
- State-changing web requests must carry a same-origin `Origin` header.

### Groups: who sees whom

- Admins keep **groups** of accounts: they create, rename and delete them and put people in or take
  them out. An account can be in any number of groups.
- Wherever an account can be picked (`GET /api/users`, the new-ledger page, adding a member), a
  non-admin sees only active accounts that share at least one group with them. Admins see
  everyone. An account in no group sees nobody, and the pickers say to ask an admin.
- People already in a ledger together stay there: the ledger, its balances, entries and the
  per-person totals work as before, also after a group changes. Hiding applies to picking new
  people only.
- The server enforces it. A `ledger.created` or `member.added` that names an account the author
  can't pick is refused with 403 `not_visible`, whichever client sends it. `member.rejoined` brings
  back someone who was a member already, so it is never refused for this.

## Ledgers

A **ledger** is either a **group** (any number of members, a name) or a **direct** ledger (exactly
two members, one-on-one lending; it shows the other person's name). Each ledger has one currency.

**Members** are accounts. Before 0.5 a member could also be a **guest** (a name only, no account),
renamed with `member.renamed` and linked to an account with `member.linked`. Nobody made any, so
0.5 refuses all three; old events of them still replay, and an old guest shows as one. A user sees
a ledger when they are a linked, non-left member, and the ledger is not deleted.

Members can leave a group only with a zero balance. They stay in the history.

### Deleting a ledger

Any member with an account can ask to delete a ledger, archived or not, also while balances are
open. Every member with an active account who has not left must agree; the asker agrees by asking.
One "keep it", or the asker cancelling, ends the request. It has no time limit, and only one is
open at a time. Members get a notification about the request, and the confirm dialogs show the open
balances as a warning.

When the last one agrees (or the last one still to answer leaves), the server appends
`ledger.deleted` itself, authored by `system`. A deleted ledger is hidden from everyone, in the
app, on the website and in the API: no list has it, opening it is 404, events to it are 404, and
per-person totals and stats leave it out. The archive is something else. The events stay in the
log; an admin brings a ledger back with `bun run cli restore-ledger <id>` (`bun run cli deleted`
lists them), which appends `ledger.restored`.

## The log is the truth

Every ledger is an **append-only event log**. Nothing is updated or deleted, SQLite triggers
refuse it. Balances, lists and stats are computed by replaying the log on the server. Clients
never do money math.

- Editing an entry appends `entry.revised` with the full new version. Lists show the latest
  version; the entry page shows every version and who made it.
- Deleting appends `entry.voided`; `entry.restored` undoes it.
- Each event has a client-made UUID. Posting the same event twice returns the first result, so the
  Android offline queue can retry freely. An event ID already used in another ledger is refused
  with 409.

### Entry kinds

| Kind | Meaning | Effect on balances |
|---|---|---|
| `expense` | payers paid, split among participants | payers `+paid`, participants `-share` |
| `income` | money came in (deposit back, sold item); "payers" are who received it | receivers `-received`, participants `+share` |
| `transfer` | one person gave another money, a loan | giver `+amount`, receiver `-amount` |
| `payment` | a settle-up payment, marked by hand | as `transfer` |

A positive balance means the group owes you. Transfers and payments have one payer and one
receiver. They use split mode `exact` with one part equal to the full amount. A transfer or payment
without a title gets a generated one in the reader's language (`title`; `raw_title` is the stored
one).

### Splits

- `equal`: participants split evenly.
- `shares`: positive integer weights ("Anna 2, Bob 1").
- `exact`: amounts per person, summing to the entry amount.
- Multiple payers: payer amounts sum to the entry amount.

All amounts are integers in the currency's minor units. One function, `allocate(total, weights)`,
splits any total by weights with the **largest remainder** method: everyone gets the floor of their
exact share, then the leftover units go to the largest fractional remainders, ties broken by member
order in the ledger. Payers and participants both go through it.

### Currencies

An entry in another currency carries a `rate`: ledger-currency units per one entry-currency unit, a
decimal string. The server converts the total once (`round(amount * rate)` in ledger minor units),
then allocates the converted total over payers and participants by their weights. The server
fetches the ECB daily reference rates and caches them, and the forms pre-fill
`GET /api/rates`. Users can always type their own rate.

### Settling

Groups never close. "Who pays whom" suggests the fewest payments with a greedy match: the largest
debtor pays the largest creditor until everyone is at zero. A suggestion shows the receiver's IBAN
with a copy button and an EPC (SEPA) QR code, when the receiver has an IBAN and the currency is
EUR. Its button depends on who reads it: the payer has "I paid", the receiver "Ask to pay back" and
"Received", anyone else "Mark as paid". Each appends a `payment` entry.

**Every repayment is confirmed.** A `payment` entry recorded by anyone but its receiver **waits**:
it counts in no balance, settle-up or per-person total until the receiver taps "Received"
(`settlement.confirmed`) or 7 days pass, when the server confirms it itself (no notification). One
the receiver records counts at once, and so does one whose receiver has no account. "Not received"
(`settlement.disputed`, with an optional message) undoes it: the entry is deleted for good (it
can't be restored) and the payer is told. Changing a payment's people, amount or currency waits
again; a new title, date or note leaves it as it was; the receiver's own change counts at once.
The server marks each new payment with `waiting` in its stored event; payments from before 0.5
have no mark and keep counting at once, so old logs replay as they did.

**Pay-back requests.** The person owed taps "Ask to pay back" on a suggestion where someone pays
them. The amount starts at what that person owes them now and can be lowered, not raised; the
request keeps its amount when balances move. Someone can have several open requests, each with its
own amount and link; when together they ask for more than the debt, the dialog and the asker's card
say so. A request has an optional **payment link**: any `https` address, added or replaced later (a
Tikkie lasts 14 days). Known sites get their name and a badge: Tikkie (`tikkie.me`), Rabobank
(`rabobank.nl`, `.com`), ING (`ing.nl`, `.com`), ABN AMRO (`abnamro.nl`, `.com`), bunq.me
(`bunq.me`), Revolut (`revolut.me`, `.com`) and iDEAL (`ideal.nl`, so `pay.ideal.nl` too), each a
host or a subdomain of one. Any other site gets "Unknown payment site, check before paying". The
payer's card shows the asker, the amount, the link with when it was added (and that it may have
expired after 14 days), the asker's IBAN to copy, "Pay" (opens the link itself, never through a
redirect) and "I paid", which records a repayment of the whole amount that waits as above. The
asker's card has "Received" (counts at once), "Add link" or "Change link" and "Cancel request". A
repayment that waits shows "Did you receive this from <payer>?" with Received and Not received to
its receiver, and "Waiting for <receiver> to confirm" to the payer. After Not received the request
is open again with "<receiver> didn't receive this yet" and the message. These cards lead the
balances tab under "Paying back", only for the two people in them. A request still open after 3 days
sends the payer one reminder (`payment.reminded`, from the server). The scheduler that adds
recurring entries every 15 minutes also sends the reminders and confirms after 7 days.

SplitIter never learns whether a link was paid: no consumer payment link reports back to a third
party, so there is no redirect proxy, provider API or bank feed.

### Per-person totals

The home screen shows, per person, "you owe Bob €12" or "Bob owes you €12" per currency: the sum of
the suggested settle payments between you and them across all your ledgers. It's for information
only; each ledger settles on its own. The server also adds them up per currency into your net
balance, which the Android home screen leads with as it comes.

### Categories

Built in, with an emoji, translated: `groceries 🛒`, `eating_out 🍽️`, `transport 🚆`, `stay 🏨`,
`activities 🎟️`, `household 🏠`, `bills 🧾`, `gifts 🎁`, `other 📦`. A group can add its own
(`category.added`), change their name and emoji (`category.updated`) and remove them
(`category.removed`). Built-in ones stay as they are. An entry's `category` is a built-in key or a
custom category ID. A removed category can't be picked for a new entry or moved to; entries that
have it keep it, also when revised, and keep showing its name and emoji, and so does a recurring
rule's template.

### What can be changed

Everything that isn't money can be changed after the fact, on the server, in the app and on the
website. Amounts, splits and currencies are money and change only through a new version of an entry.

| Data | How |
|---|---|
| Ledger name (groups) | `ledger.updated` |
| Archived or not | `ledger.archived`, `ledger.unarchived` |
| Deleted | `ledger.delete_requested` and the answers, see Deleting a ledger |
| Members | `member.added`, `member.left`, `member.rejoined`; a member's name is their account's |
| Categories of the ledger's own | `category.added`, `category.updated`, `category.removed` |
| An entry's title, date, category, note and photo | `entry.revised` (a new version) |
| Recurring rules | `rule.updated`, `rule.stopped` |
| A pay-back request's link, or the request itself | `payment.link_set`, `payment.cancelled` |
| Your name, IBAN, language, alias, password, colour | `PATCH /api/me`, `POST /api/me/password`, `PUT /api/me/accent` |
| Your devices' names | `PATCH /api/me/devices/{id}` |
| An account's name, email, alias, admin, disabled, groups | admin API |
| Group names (who sees whom) | admin API |

### Recurring rules

A rule holds an entry template and a schedule: every `interval` weeks, months or years from
`start`, optional `end`. Its mode is:

- `auto`: the server appends the entry on the due day (checked every 15 minutes and at start),
  authored by `system`. The entry ID is derived from rule ID and occurrence date, so it never
  doubles.
- `confirm`: the ledger shows "Rent is due, add it?". Confirming posts the entry with `rule` and
  `occurrence` set; skipping appends `rule.skipped`.

Rules can be updated and stopped (both are events). The app and the website make them on a form of
their own (recurring tab, "New repeating expense"), which starts on `confirm`; the entry form has no
repeat.

### Stats

Per ledger, over an optional date range, counting `expense` entries in ledger currency: total, per
category, per member (paid and share) and per month. The website draws them on the server in HTML
and CSS; Android draws them in Compose.

### Receipt photos

One photo per entry version. The client scales it to at most 1600 px on the long side, re-encodes as
JPEG at about 80 % quality (this drops EXIF and GPS) and uploads it with a client-made UUID before
posting the entry. The server accepts JPEG up to 2 MB and serves it only to members of the photo's
ledger.

## Event types

Envelope: `POST /api/ledgers/{ledgerId}/events` with `{"id": uuid, "type": string, "data": object}`.
The server validates each event against the replayed state, then appends it.

| Type | Data |
|---|---|
| `ledger.created` | `{kind: "group"\|"direct", name, currency, members: [{id, name, user}]}`; every member is an account (older logs may hold `user: null`, a guest); the author must be a member; direct ledgers have exactly 2 members and `name: ""` |
| `ledger.updated` | `{name}` (groups only) |
| `ledger.archived`, `ledger.unarchived` | `{}`; archived ledgers are read-only until unarchived |
| `member.added` | `{id, name, user}` (groups only; a user may appear once; 403 `not_visible` for an account the author can't pick, see Groups) |
| `member.renamed`, `member.linked` | refused since 0.5; replayed from older logs: `{id, name}` renamed a guest, `{id, user}` linked one to an account |
| `member.left` | `{id}` (balance must be zero) |
| `member.rejoined` | `{id}` |
| `category.added` | `{id, name, emoji}` |
| `category.updated` | `{id, name, emoji}`: a category of the ledger's own, not removed (404 otherwise) |
| `category.removed` | `{id}`: the same; it stays on entries that have it |
| `ledger.delete_requested` | `{id}`, a new request ID; 409 `exists` while one is open |
| `ledger.delete_confirmed` | `{id}` of the open request (404 otherwise); not by someone who agreed already |
| `ledger.delete_declined` | `{id}`; by anyone but the asker; ends the request |
| `ledger.delete_cancelled` | `{id}`; by the asker only (403); ends the request |
| `ledger.deleted` | `{request}`, the request everyone agreed to; appended by the server (`system`); refused from clients |
| `ledger.restored` | `{}`; appended by the admin CLI only |
| `entry.created`, `entry.revised` | `{id, ...Entry}`; `entry.created` may name `request`, an open pay-back request it pays: then it is a `payment` of the request's whole amount from its payer to its asker, and a revision keeps those. The server stores `waiting: true\|false` with every payment (see Settling) |
| `entry.voided`, `entry.restored` | `{id}` |
| `rule.created`, `rule.updated` | `{id, mode: "auto"\|"confirm", every: "week"\|"month"\|"year", interval, start, end\|null, template: Entry without date}` |
| `rule.stopped` | `{id}` |
| `rule.skipped` | `{id, occurrence}` |
| `payment.requested` | `{id, from, amount, link\|null}`: the author asks member `from` to pay them back; `amount` from 1 to what `from` owes the author in the settle-up (422 `too_much`, or `nothing_owed` when nothing); the server adds `to`, the author's member |
| `payment.link_set` | `{id, link}`: the asker adds or replaces the link of their open request (403 for anyone else); 422 `invalid_link` unless `https` |
| `payment.cancelled` | `{id}`: the asker ends their request, while it isn't paid |
| `payment.reminded` | `{id}`: the one reminder after 3 days; appended by the server only |
| `settlement.confirmed` | `{id}` of a waiting payment: "Received", by its receiver only (403); the server appends it after 7 days, also in an archived ledger |
| `settlement.disputed` | `{id, message\|null}` of a waiting payment, by its receiver only: "Not received", the payment is deleted and its request open again |

`Entry`:

```json
{
  "kind": "expense",
  "title": "Dinner",
  "date": "2026-11-28",
  "currency": "EUR",
  "amount": 4500,
  "rate": null,
  "payers": [{"member": "m1", "amount": 4500}],
  "split": {"mode": "equal", "parts": [{"member": "m1", "value": 1}, {"member": "m2", "value": 1}]},
  "category": "eating_out",
  "note": null,
  "photo": null,
  "rule": null,
  "occurrence": null
}
```

`rate` is required when `currency` differs from the ledger's. For `equal` the part values are 1.

Errors come back as HTTP 4xx with `{"error": "code", "message": "…"}`. A 4xx on a queued event
means the queue can't succeed by retrying: the app shows it as failed and lets the user drop it.

## JSON API

All under `/api`, all except pairing, login, reset and the theme palette need a device token, and
an account that has finished setup (see Setup).
Rate-limited endpoints (pair, login, reset, password change, self invite) answer 429
`rate_limited`. Text in responses follows the profile `locale`; when none is set, the server falls
back to `Accept-Language`, then English.

| Method and path | Returns |
|---|---|
| `GET /api/invite/{token}` | `{name, invited_by, joined}`: whose link it is, the name of the admin who sent it (null from the CLI or for a device link) and whether they joined, so it is a device link; 404 `invalid_invite`. No device token needed; uses nothing |
| `POST /api/pair` `{token, device_name}` | `{token, user}`; an invite stays usable until the person joins, a device link is spent; 400 `invalid_invite` |
| `POST /api/login` `{login, password, device_name}` | `{token, user}`; `login` is an email or an alias; apps up to 0.4 send it as `email`, which still works, with either; 401 `invalid_login` |
| `POST /api/reset` `{token, password, device_name}` | `{token, user}`; 400 `invalid_reset` |
| `GET /api/me` / `PATCH /api/me` `{name?, iban?, locale?, alias?, tour_seen?}` | `{id, name, email, alias, has_password, setup_required, tour_seen, iban, locale, admin}`; `setup_required` is true while the account has no password; `tour_seen` is false until the account finished or skipped the first-run tour on any device or the website (see First-run tour), and `tour_seen: true\|false` sets it; `alias` null or `""` removes it; 422 `invalid_alias`, 409 `alias_taken`, 422 `name_required` when that would leave no sign-in name |
| `POST /api/me/setup` `{email?, alias?, password}` | the user, set up; `email` counts only while the account has none; 422 `invalid_email`, `invalid_alias`, `name_required` or `invalid_password` (8 to 200 characters), 409 `email_taken`, `alias_taken` or `already_set_up`; nothing is saved on an error |
| `POST /api/logout` | `{ok}`; revokes the calling device |
| `POST /api/me/password` `{current?, new}` | the user; 403 `wrong_password` |
| `GET /api/me/devices`, `DELETE /api/me/devices/{id}` | own devices: `[{id, user_id, name, created_at, last_seen_at, revoked_at, accent, current}]`; `current` marks the calling device; `accent` is the account's seed (null for the default and for phone colours), kept for apps from 0.2 |
| `PATCH /api/me/devices/{id}` `{name}` | renames one of your own signed-in devices: the device as listed; 422 `invalid` unless 1 to 80 characters, 404 for anyone else's |
| `POST /api/me/invite` | `{url, expires_at}`: a device link for another own device, valid for 1 day |
| `GET /api/me/accent` | the account's colour, see below |
| `PUT /api/me/accent` `{accent: "rrggbb"\|null}` or `{mode: "system"}` | shows a seed and answers like `GET`; the default colour and null both mean the default theme; the stored phone colours stay; 422 `invalid` for anything else. `{mode: "system"}` shows the stored phone colours again, with no phone at hand (the website does this); 409 `no_phone_colours` when no phone sent any |
| `PUT /api/me/accent/system` `{light, dark, select?}` | phone colours: the role maps the calling phone read from its wallpaper, stored with this device as their source; answers like `GET`. `select: false` only stores them, and shows them only when the account has no colour of its own yet (no seed, no phone colours before); `select` left out or true shows them too, as apps from 0.4 expect. 422 `invalid` unless `light` and `dark` each hold every role name of `roles` in `theme.ts`, as `#rrggbb`, and nothing else |
| `GET /api/theme/{rrggbb}` | `{accent, light, dark}`, every colour role of `palette()` as `#rrggbb` per scheme, money colours included; no token needed, cached for a year (`immutable`) |
| `GET /api/users` | `[{id, name}]` the active accounts the caller can add to a ledger, the caller not included: those sharing a group with them, or everyone for an admin |
| `GET /api/ledgers` | `[{id, kind, name, currency, archived, balance, seq, members, updated_at}]` (balance is mine; `members` is the count of members who have not left; for direct ledgers `name` is the other person's name) |
| `GET /api/ledgers/{id}` | full state, see below; 404 for a deleted ledger |
| `POST /api/ledgers/{id}/events` | `{seq, duplicate}`; 201 when new, 200 for a duplicate, 409 `exists` when the event ID belongs to another ledger |
| `GET /api/ledgers/{id}/entries/{entryId}` | `{id, voided, versions: [...]}`; each version is the entry fields plus `version`, `by` (name), `at` and `converted`, with no `id` or `author` |
| `GET /api/ledgers/{id}/stats?from&to` | `{currency, total, by_category: [{category, name, emoji, amount}], by_member: [{member, name, paid, share}], by_month: [{month, amount}]}`; spending without a category has the key `"none"` |
| `GET /api/ledgers/{id}/export.csv`, `.../export.json` | current entries as CSV; raw event log as JSON |
| `GET /api/people` | `[{key, name, user, totals: [{currency, amount}]}]` (`user` is null for guests), positive means they owe me |
| `GET /api/people/totals` | `[{currency, amount}]`: the people totals added up per currency, largest amount first, zeros left out; positive means I get money back |
| `GET /api/changes?since={seq}` | `{seq, items: [{seq, ledger, ledger_name, type, author, title, amount, currency, name, confirm, text}]}`: others' events in my ledgers, for notifications. With nothing new, `seq` is the global last seq (at least `since`). Pay-back requests, reminders and Not received reach only the payer, and Received nobody. For a request `amount` is its amount and `name` the asker; for a payment `name` is the payer. `confirm` is the payment's entry ID while it waits for me to say Received or Not received, else null. `text` is the notification line in my language |
| `GET /api/rates?from&to&date` | `{rate, date, source}` or 404 |
| `PUT /api/photos/{uuid}?ledger={id}` (image/jpeg) | `{id}`; 201 when new, 200 when it already exists in that ledger; the ID must match `[A-Za-z0-9_-]{8,64}` (400 otherwise); 409 when taken by another ledger |
| `GET /api/photos/{uuid}` | the JPEG |
| `GET /api/push/key`, `POST /api/push/subscribe`, `POST /api/push/unsubscribe` | Web Push (website only) |
| `GET /api/stream` | SSE, `event: ledger`, `data: {ledger, seq}` |
| `GET /api/admin/users`, `POST /api/admin/users` `{name, email?, admin}` (409 `exists` or 422 for the email before any account is made), `POST /api/admin/users/{id}` `{name?, email?, alias?, admin?, disabled?}` (409 `alias_taken`, 422 `invalid_alias`), `POST /api/admin/users/{id}/invite` (`{invite_url, expires_at}`: a new invite, ending the old one, for someone who has not joined, `expires_at` null; a device link for someone who has), `DELETE /api/admin/users/{id}/invite` (cancels the pending invite; 404 when there is none), `POST /api/admin/users/{id}/reset`, `DELETE /api/admin/devices/{id}` | admin; user rows carry `status` (`invited`, `joined` or `disabled`), `last_seen_at` (the newest use of any of their devices, or null), `invite: {url, created_at, invited_by}` (the pending invite, or null), `devices` and `groups: [{id, name}]`; the list comes invited first, then joined, then disabled, by name inside each |
| `GET /api/admin/groups`, `POST /api/admin/groups` `{name}` (201), `POST /api/admin/groups/{id}` `{name}`, `DELETE /api/admin/groups/{id}`, `POST /api/admin/groups/{id}/users` `{user}`, `DELETE /api/admin/groups/{id}/users/{user}` | admin; a group is `{id, name, created_at, users: [{id, name}]}`; names have 1 to 60 characters (422 otherwise) |

The account's colour (`GET /api/me/accent`), the same on the website and every device:

```json
{"mode": "default" | "seed" | "system", "accent": "rrggbb" | null,
 "light": {"primary": "#…", "…": "#…"} | null, "dark": {…} | null,
 "device": {"id": "…", "name": "Pixel 9", "current": true} | null,
 "seed": "rrggbb" | null,
 "phone": {"id": "…", "name": "Pixel 9", "current": true, "primary": "#rrggbb"} | null}
```

`mode` is what shows. `light` and `dark` hold every role to render as-is, money colours included:
the seed's `palette()` for `seed`, the uploaded roles plus the default money colours for `system`,
null for `default`. `accent` is the seed in use, null otherwise. `device` is the phone whose colours
show in `system` mode; `current` says whether that is the caller. `seed` and `phone` are what the
account keeps whatever shows: its seed, and the phone colours with the phone that sent them and
their light primary, for a swatch; null when there are none.

Ledger state (`GET /api/ledgers/{id}`):

```json
{
  "id": "…", "kind": "group", "name": "Ski trip", "raw_name": "Ski trip", "currency": "EUR", "archived": false, "seq": 42,
  "me": "m1",
  "members": [{"id": "m1", "name": "Stan", "user": "u1", "guest": false, "left": false, "balance": 1250, "iban": "NL…"}],
  "entries": [{"id": "…", "version": 2, "...Entry": "…", "raw_title": "Dinner", "converted": 4500,
               "effects": [{"member": "m1", "amount": 2250}], "voided": false,
               "waiting": false, "waiting_since": null, "request": null, "not_received": null,
               "created_by": "Stan", "created_at": "…", "updated_by": "Anna", "updated_at": "…"}],
  "settle": [{"from": "m2", "to": "m1", "amount": 1250, "requested": 1000}],
  "requests": [{"id": "…", "from": "m2", "to": "m1", "amount": 1000, "at": "…", "status": "open",
                "link": "https://tikkie.me/pay/…", "link_at": "…", "link_site": {"key": "tikkie", "name": "Tikkie"},
                "payment": null, "not_received": {"at": "…", "message": "Not on my account"}}],
  "rules": [{"id": "…", "mode": "confirm", "every": "month", "interval": 1, "start": "…", "end": null,
             "template": {}, "stopped": false, "next": "2026-12-01"}],
  "due": [{"rule": "…", "occurrence": "2026-12-01", "title": "Rent", "amount": 120000, "currency": "EUR"}],
  "categories": [{"id": "groceries", "name": "Groceries", "emoji": "🛒", "builtin": true, "removed": false}],
  "delete_request": {"id": "…", "by": "m2", "at": "…", "agreed": ["m2"], "waiting": ["m1"]},
  "activity": [{"seq": 42, "at": "…", "author": "Anna", "type": "entry.revised", "text": "Anna changed Dinner"}]
}
```

An entry's `waiting` says a payment waits for its receiver since `waiting_since` (its `effects`
show what it will do once it counts); `request` is the pay-back request it pays; `not_received`
(`{at, message}`) marks a payment its receiver didn't get, deleted since. `settle[].requested` is
what open and waiting requests from `from` to `to` ask for together. `requests` holds the requests
still going, oldest first: `status` is `open`, or `waiting` while their payment (`payment`, an
entry ID) waits; `link_site` is null for an unknown site; `not_received` is the last Not received.
`name` is the display name (for direct ledgers, the other person) and `raw_name` the stored one.
`categories` includes removed ones (`removed: true`) so entries keep their name and emoji; pickers
leave them out. `delete_request` is the open request to delete the ledger, or null: who asked,
who agreed and who still has to answer, as member IDs.
`title` is generated for untitled transfers and payments, `raw_title` is the stored title.
Entries sort by date, newest first. `activity` holds the newest 200 events, `text` in the
requesting user's locale.

## Website

Server-rendered with Hono JSX, htmx for partial updates (`hx-boost` on the body), no client build.
It works as a mobile site first and copies the Android app screen by screen. It follows **Material 3
Expressive** with its own stylesheet on generated tokens: tonal colour roles (light and dark), the
Expressive shape scale (pill buttons, 28 px cards, shape change on press), emphasised type,
spring-like motion, top app bar and FAB.

Pages: sign-in (a pasted pairing link goes through `/pair` to its `/invite/<token>` page, or an
email or username and a password), pairing (the join page), password reset, setup (`/setup`, the
app's setup screen), home (net balance, per-person totals, ledgers), ledger, entry form,
repeating-entry form (new and edit), entry history, new ledger, profile (name, IBAN, email,
username, password, colour, language, notifications, devices, pair another device, server), admin
(accounts with their status, and groups), one account (`/admin/u/<id>`: the invite while they have
not joined, name, email, username, admin, disabled, groups, links, devices) and one group
(`/admin/g/<id>`: name, people, delete).

A ledger has the app's tabs: entries, balances (with settle up), stats (quick ranges and any date
range, applied as soon as a date is picked), recurring, members and activity. The top bar's menu
has the app's items: rename (groups only), categories, archive or unarchive, the two exports, and
delete (while no request to delete is open). An open request shows as a card on every tab: who
asked, how many agreed and who is still to answer, with Delete and Keep it, or Don't delete for
the asker. In the categories sheet the ledger's own categories open a dialog to change their name
and emoji or remove them.
A page that takes longer than 0.3 s shows a loading bar under the top bar. A tap that fails for
want of a connection or with a server error shows a snackbar with Try again, and an unknown address
or a server error opens a page of its own with "Back to your groups" or Try again.
"Add it" on a due card adds the entry right away, as in the app. Rows and cards name every person,
the reader too ("Chris paid Alex"), as the app does.

The app's dialogs, bottom sheets and menus are on the website too, each with an address of its
own: the page's address plus `dialog=` and what the dialog needs (`?tab=members&dialog=member&m=…`).
A link opens one, the scrim, Cancel and Escape lead back to the page under it, and its form posts
where the page's forms post, then returns to the page it was opened on. A row's menu opens at the
⋮ button that opened it, below it or above it when there is no room, as the app's do. Renaming a
ledger, adding a member or a category, changing or removing a category, asking or agreeing to
delete the ledger, marking a payment, stopping a rule, deleting an entry, leaving, and on the
profile the name, IBAN, password, a device's name and any colour all go through one, as in the
app. The entry form and the new-ledger page pick a currency in the app's searchable picker
(`dialog=currency`; a currency leads to the form with `currency=` set), and the entry form adds a
category in the app's dialog (`dialog=category`), which adds it to the ledger right away. Over a
form being filled in, the script opens these in place, so what was typed stays. The kind of entry
or ledger switches in place too and has an address of its own (`/l/<id>/add?kind=income`,
`/new?kind=direct`).

There is no navigation bar, as in the app. Home's top bar leads to the profile and, for admins, to
admin; other pages have a back arrow. Creating a ledger, an entry or an account is the FAB.
The entry forms (an entry, a recurring entry) show a close icon instead, as in the app.

A form the server refuses comes back with what was typed and the reason, in place of a redirect
that would drop it; the address bar keeps the form's page. As in the app, a dialog's confirm button
stays off while a field it needs is empty, and the Save next to an account's name or email or a
group's name stays off until the field differs from what the server has. Fields and swatches on
the profile and admin pages show what the server has after a save, a reload and Back; the browser
doesn't put back what was typed or picked before. The language buttons are a form of their
own and load a whole page. Open tabs refresh the whole page body when another person changes a
ledger in view, so titles and the FAB follow too; a page with a form being filled in waits.

The notifications switch shows this browser's push subscription. On every visit the page sends it
to the server again, which keeps them the same; when the server refuses it, the page turns it off.

**One colour for the account.** The colour belongs to the account, so the website and every device
show the same one. It is the default theme, a seed (a preset swatch or any colour, stored in
`users.accent` as six lower-case hex digits) or **phone colours**: the full light and dark role
maps a phone on Android 12 or newer read from its wallpaper (`users.system_colours`, JSON), and the
device that sent them (`users.system_device`). `users.colour_mode` (`seed` or `system`) says which
shows; the other stays stored, so either side can switch back. Before 0.5 storing one wiped the
other, so the migration sets `system` where phone colours were stored. Accounts from 0.2 took the
accent of their most recently seen device that had one; the old `devices.accent` column stays,
unused.

For a seed the server makes a tonal-spot scheme (light and dark) and serves it at
`GET /theme/<hex>.css`, which only accepts six lower-case hex digits and caches for a year
(`immutable`). For system colours it serves the stored roles at `GET /theme/system.css` to the
signed-in account (`private`, `immutable`); pages link it with `?v=` and a hash of the sheet, so a
new palette gets a new URL. Pages link either sheet after `tokens.css`, and the `theme-color` meta
follows its surface. Money colours stay the default greens in every state.

Under profile, the swatches start with **Phone colours**, on the stored primary, then the presets
and any colour. Picking one switches the account to it; picking Phone colours shows the stored
ones again. A line under the swatches names the phone they come from. Until a phone has sent some,
the Phone colours swatch is grey, can't be picked, and the line says to open the app on a phone
with Android 12 or newer, since a browser can't read a wallpaper.

Open tabs refresh over SSE; an open page of a ledger that was just deleted goes home. Web Push
(VAPID keys made on first start) notifies when no tab is open, also about a request to delete a
ledger and about the deletion. Pay-back requests, their reminder and Not received go to the payer
only, and open the balances tab. A payment waiting for you comes with Received and Not received,
which open those dialogs (`dialog=received` or `dialog=notreceived`, with `e=` the entry).

## Android app

- Application ID `nl.staninna.splititer`, name SplitIter, minSdk 26.
- Pairing: opening a `https://splititer.stn.gg/invite/…` link (App Links, verified through
  `/.well-known/assetlinks.json`) or pasting the link. The server URL comes from the link. An
  opened link shows the join page first, as on the website, from `GET /api/invite/{token}`; its
  button pairs, and a new account goes on to the setup screen.
- Caches every ledger state in Room. Events made offline go into a queue and upload in order when
  online; they show as "not synced yet" and don't count in balances until the server has them.
- A WorkManager job polls `/api/changes` about hourly and on connectivity, and posts
  notifications for other people's changes. Paying back gets a notification of its own, with the
  server's `text`, that opens the ledger's balances tab. A payment waiting for me (`confirm`) has
  Received, which queues `settlement.confirmed` without opening the app, and Not received, which
  opens the balances tab with that dialog.
- Screens mirror the website, admin tools included. The admin screen shows only for admins; it
  creates users, shows each one's status, edits name, email, username, admin and disabled, revokes
  devices, manages groups and each user's groups, shows, sends and cancels invites, and makes
  device and reset links that the admin hands on through the share sheet or the clipboard.
- The colour is the account's, as on the website. The app reads `GET /api/me/accent` on start and
  resume, sets a seed with `PUT /api/me/accent` and keeps the answer's role maps in Room, so it
  themes itself offline and needs no colour library. Phones below Android 12 render phone colours
  from the stored roles too.
- Phone colours (Android 12 and newer): on start, on resume and on a configuration change the app
  reads `dynamicLightColorScheme` and `dynamicDarkColorScheme` and, when they differ from what this
  phone sent last (or the account has none), sends every role with `PUT /api/me/accent/system` and
  `select: false`, whatever shows. Picking Phone colours in the app sends them with `select: true`,
  which makes this phone the source; below Android 12 it switches to the stored ones with
  `{mode: "system"}`. Picking a preset or any colour on any device switches away, and the phone
  colours stay stored. 0.2 kept a local "system colours" switch; when it was on, the first start
  uploads the palette to use it.
- Setup: while `setup_required` is true the app shows only a setup screen (sign-in name, password,
  sign out). It reads `GET /api/me` on start, and a 403 `setup_required` from any call brings the
  screen up too.
- Reset links (`/reset/…`) open in the app like pairing links: the person picks a new password and
  the phone signs in through `POST /api/reset`.
- Backup-ready for Seedvault: everything goes in except the photo cache.

## First-run tour

The first time an account reaches its home screen after setup, the app and the website show a
short tour of four screens: groups, adding an expense, balances and paying back. Skip and Get
started both end it, and either one sets `tour_seen` on the server, so a person sees it once, on
whichever device or browser comes first. Accounts from before 0.5 see it once too. The profile has
"How SplitIter works" to take it again, which ends back on the profile and changes nothing on the
server. Apps and servers from before 0.5 leave the flag out, and the app then shows no tour.

## Help for beginners

SplitIter is for friends who are not into bookkeeping, so every screen speaks for itself, the same
in the app and on the website:

- **Plain words.** People read "group" for a ledger, "expense" for an entry, "loan" for a transfer,
  "repayment" for a payment, "repeating expense" (Dutch "vaste last") for a recurring rule, "Who
  pays whom" and "even" ("quitte") for settling, "sign-in link" ("inloglink") for a pairing link,
  "sign out" for revoking a device and "block" for disabling an account. The admin's groups of
  accounts are **circles** ("kringen"), so they don't clash with the groups people share costs in.
  Dutch says inloggen and uitloggen. The API and the code keep their own names.
- **Empty states.** Every empty list says what it is for and offers the one next step: home without
  groups ("Start a group", in place of the floating button and the hero of zeros), a group without
  expenses ("Add expense", in place of the floating button), balances when everyone is even, stats
  for an empty period ("Show all time", or "Add expense" when all time is empty), repeating
  expenses ("New repeating expense") and activity. The admin's empty circles point at the buttons
  next to them.
- **Hints.** An (i) next to a few tricky parts explains it in one sentence in a dialog: the split
  modes (`split`), adding itself or asking first (`rule`), the balances (`balances`), deleting a
  group together (`delete`, on the request card) and a repayment that waits (`waiting`, on its
  card). The website opens one at `dialog=hint&h=<key>` on the page it belongs to.
- **Titles by kind.** The entry form's title follows the kind: "New expense", "New income", "New
  loan", "New repayment", and "Edit …" for each.

## Languages

English and Dutch, complete, on both clients. The user's locale setting wins, then the browser or
phone language; the profile calls following that "Automatic". Amounts always have a space between
the currency and the number, in both languages and on both clients: "€ 12.50", "CHF 96.00",
"€ 12,50".

## Operations

- Data lives in `/data`: `splititer.sqlite`, `photos/`, `backups/`.
- Nightly at 03:00 the server writes `VACUUM INTO backups/splititer-YYYY-MM-DD.sqlite` and keeps 14.
- `GET /healthz` for Uptime Kuma.
- The NAS builds the image from this repo: `deploy/deploy.sh` pulls `main` into
  `/srv/stacks/splititer/src`, rebuilds and restarts, and waits for the health check. CI runs the
  typecheck, tests, the website's end-to-end suite (`server/e2e/`, in Chrome) and a Docker build on
  every push that touches `server/`.
- Admin CLI in the container: `bun run cli create-admin|create-user <name> [--email e]`,
  `invite`, `set-email`, `reset-link`, `users`, `backup`, `deleted` (ledgers everyone agreed to
  delete) and `restore-ledger <id>`.
- Android releases: a push to `main` that touches `android/` releases a signed APK tagged
  `v<versionName>`; every release bumps `versionName` and `versionCode`.

## Not in scope

Bank integration, sign-up, password recovery by email, Splitser import, categories beyond the built-ins plus custom
ones per group, iOS app.
