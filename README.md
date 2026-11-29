# SplitIter

Keep track of who paid what and who owes whom, among friends, partners, housemates and travel
buddies. You host it yourself. There's no bank link, no sign-up and no tracking. Money moves
outside the app, and SplitIter keeps the books.

- **Groups and one-on-one ledgers.** Split equally, by shares or by exact amounts, with several
  payers if needed. Record income and loans too.
- **Any currency.** Each ledger has its own currency. An expense abroad gets the day's ECB rate
  pre-filled, and you can change it.
- **Settle up.** SplitIter suggests the fewest payments. When the person you pay has an IBAN on
  their profile, you get an EPC QR code for your banking app. Mark a payment as paid and the
  balance updates.
- **Nothing is lost.** Every change is a new event in an append-only log. An edit becomes a new
  version, and a delete can be undone.
- **Repeating entries** for rent and subscriptions. Each one either adds itself or asks first.
- Categories, stats, receipt photos, CSV and JSON export, and English and Dutch.
- A website (Material 3 Expressive, works on phones) and an Android app on the same API.

## Run it

```sh
git clone https://github.com/Staninna/SplitIter.git src
cp src/deploy/compose.yaml compose.yaml   # set PUBLIC_URL to your address
docker compose up -d --build
docker compose exec splititer bun run cli create-admin "Your name" --email you@example.org
```

The last command prints a pairing link. Open it to sign in, then set a password under **Me**.
From there, admins create accounts on the **Admin** page and send each person a pairing link.
Data lives in `./data`, and a nightly backup lands in `./data/backups` (the last 14 are kept).

Server: Bun, Hono and SQLite in `server/`. Android app: Kotlin and Compose in `android/`.
`SPEC.md` describes the behaviour and the API.

## Licence

AGPL-3.0. If you run a modified version for others, share its source.
