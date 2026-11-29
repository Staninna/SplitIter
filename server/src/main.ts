// Starts the server. Configuration comes from the environment:
//   DATA_DIR               where the database, photos and backups live (default ./data)
//   PUBLIC_URL             the address people open, used in pairing links (default http://localhost:PORT)
//   PORT                   listen port (default 8787)
//   ANDROID_CERT_SHA256    comma-separated release certificate fingerprints, for Android App Links

import { buildApp } from "./app";
import { wireLive } from "./http";
import { startJobs } from "./jobs";
import { setupPush } from "./push";
import { Store } from "./store";

const port = Number(process.env.PORT ?? 8787);
const dataDir = process.env.DATA_DIR ?? "./data";
const publicUrl = (process.env.PUBLIC_URL ?? `http://localhost:${port}`).replace(/\/$/, "");
const androidCertSha256 = (process.env.ANDROID_CERT_SHA256 ?? "")
  .split(",")
  .map((s) => s.trim().toUpperCase())
  .filter(Boolean);

const store = new Store(dataDir);
// VAPID needs a mailto: or https: subject; a local http URL is not accepted.
const vapidPublic = setupPush(store, publicUrl.startsWith("https://") ? publicUrl : "mailto:admin@localhost");
wireLive(store);
startJobs(store);

const app = buildApp(store, { dataDir, publicUrl, port, androidCertSha256, vapidPublic });

const server = Bun.serve({ port, fetch: app.fetch, idleTimeout: 60, maxRequestBodySize: 4 * 1024 * 1024 });
console.log(`SplitIter listening on :${server.port}, public at ${publicUrl}, data in ${dataDir}`);
if (!store.users().length) {
  console.log("No accounts yet. Create the first admin with: bun run cli create-admin <name>");
}

const stop = () => {
  server.stop();
  store.db.close();
  process.exit(0);
};
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
