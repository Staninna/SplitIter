// Admin commands, run inside the container:
//   bun run cli create-admin <name> [--email <email>]   new admin account, prints its pairing link
//   bun run cli create-user <name> [--email <email>]    new account, prints its pairing link
//   bun run cli invite <name or email>                  new pairing link for an existing account
//   bun run cli set-email <name> <email>                sign-in email of an account
//   bun run cli reset-link <name or email>              single-use link to choose a new password
//   bun run cli users                                   list accounts
//   bun run cli backup                                  write a backup now
//   bun run cli deleted                                 list ledgers everyone agreed to delete
//   bun run cli restore-ledger <ledger id>              bring a deleted ledger back for its members

import { pairingUrl, resetUrl } from "./api";
import { today } from "./dates";
import { Store, type User } from "./store";

const args = process.argv.slice(2);
const cmd = args.shift();
const flag = (name: string) => {
  const i = args.indexOf(name);
  if (i < 0) return null;
  const v = args[i + 1] ?? null;
  args.splice(i, 2);
  return v;
};
const store = new Store(process.env.DATA_DIR ?? "./data");
const publicUrl = (process.env.PUBLIC_URL ?? `http://localhost:${process.env.PORT ?? 8787}`).replace(/\/$/, "");

function die(msg: string): never {
  console.error(msg);
  process.exit(2);
}

function find(key: string): User {
  const k = key.trim().toLowerCase();
  const u = store.userByEmail(k) ?? store.users().find((x) => x.name.toLowerCase() === k);
  if (!u) die(`no account named ${key}`);
  return u;
}

switch (cmd) {
  case "create-admin":
  case "create-user": {
    const email = flag("--email");
    const name = args.join(" ").trim();
    if (!name) die(`usage: bun run cli ${cmd} <name> [--email <email>]`);
    const u = store.createUser(name, cmd === "create-admin");
    if (email) store.setEmail(u.id, email);
    console.log(`Created ${u.admin ? "admin" : "user"} ${u.name}${email ? ` <${email}>` : ""}. Invite link (works until they have joined):`);
    console.log(pairingUrl(publicUrl, store.createInvite(u.id)));
    break;
  }
  case "invite":
    console.log(pairingUrl(publicUrl, store.createInvite(find(args.join(" ")).id)));
    break;
  case "set-email": {
    const email = args.pop();
    const u = find(args.join(" "));
    if (!email) die("usage: bun run cli set-email <name> <email>");
    store.setEmail(u.id, email);
    console.log(`email of ${u.name} is now ${email}`);
    break;
  }
  case "reset-link": {
    const u = find(args.join(" "));
    console.log(`Password reset link for ${u.name} (single use, 48 hours):`);
    console.log(resetUrl(publicUrl, store.createInvite(u.id, "reset")));
    break;
  }
  case "users":
    for (const u of store.users())
      console.log(`${u.name}${u.email ? ` <${u.email}>` : ""}${u.admin ? " (admin)" : ""}${u.disabled ? " (disabled)" : ""}  ${u.id}`);
    break;
  case "backup":
    console.log(store.backup(today()));
    break;
  case "deleted":
    for (const l of store.deletedLedgers()) {
      const names = l.members.filter((m) => m.user).map((m) => store.user(m.user!)?.name ?? m.name);
      console.log(`${l.kind === "group" ? l.name : "(direct)"} with ${names.join(", ")}, deleted ${l.updatedAt}  ${l.id}`);
    }
    break;
  case "restore-ledger": {
    const id = args[0];
    if (!id) die("usage: bun run cli restore-ledger <ledger id>   (see: bun run cli deleted)");
    if (!store.restoreLedger(id)) die(`no deleted ledger ${id}`);
    console.log(`restored ${id}; its members see it again`);
    break;
  }
  default:
    die("commands: create-admin, create-user, invite, set-email, reset-link, users, backup, deleted, restore-ledger");
}
store.db.close();
