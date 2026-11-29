// Admin commands, run inside the container:
//   bun run cli create-admin <name>   new admin account, prints its pairing link
//   bun run cli create-user <name>    new account, prints its pairing link
//   bun run cli invite <name>         new pairing link for an existing account
//   bun run cli users                 list accounts
//   bun run cli backup                write a backup now

import { pairingUrl } from "./api";
import { today } from "./dates";
import { Store } from "./store";

const [cmd, ...rest] = process.argv.slice(2);
const name = rest.join(" ").trim();
const store = new Store(process.env.DATA_DIR ?? "./data");
const publicUrl = (process.env.PUBLIC_URL ?? `http://localhost:${process.env.PORT ?? 8787}`).replace(/\/$/, "");

function need() {
  if (!name) {
    console.error(`usage: bun run cli ${cmd} <name>`);
    process.exit(2);
  }
}

switch (cmd) {
  case "create-admin":
  case "create-user": {
    need();
    const u = store.createUser(name, cmd === "create-admin");
    console.log(`Created ${u.admin ? "admin" : "user"} ${u.name}. Pairing link (single use, 7 days):`);
    console.log(pairingUrl(publicUrl, store.createInvite(u.id)));
    break;
  }
  case "invite": {
    need();
    const u = store.users().find((x) => x.name.toLowerCase() === name.toLowerCase());
    if (!u) {
      console.error(`no account named ${name}`);
      process.exit(1);
    }
    console.log(pairingUrl(publicUrl, store.createInvite(u.id)));
    break;
  }
  case "users":
    for (const u of store.users()) console.log(`${u.name}${u.admin ? " (admin)" : ""}${u.disabled ? " (disabled)" : ""}  ${u.id}`);
    break;
  case "backup":
    console.log(store.backup(today()));
    break;
  default:
    console.error("commands: create-admin <name>, create-user <name>, invite <name>, users, backup");
    process.exit(2);
}
store.db.close();
