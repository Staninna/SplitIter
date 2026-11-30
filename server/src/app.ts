// Builds the Hono app: API, website, static files, and the well-known files.

import { Hono } from "hono";
import { secureHeaders } from "hono/secure-headers";
import { api } from "./api";
import { type Config, type Env, identify, sameOrigin } from "./http";
import type { Store } from "./store";
import { accentCss, systemCss } from "./theme";
import { web } from "./web/routes";
import { join } from "node:path";

const STATIC = join(import.meta.dir, "..", "static");
const HTMX = join(import.meta.dir, "..", "node_modules", "htmx.org", "dist", "htmx.min.js");

export function buildApp(store: Store, config: Config) {
  const app = new Hono<Env>();

  app.use("*", async (c, next) => {
    c.set("store", store);
    c.set("config", config);
    await next();
  });

  app.use(
    "*",
    secureHeaders({
      contentSecurityPolicy: {
        defaultSrc: ["'self'"],
        imgSrc: ["'self'", "data:", "blob:"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        scriptSrc: ["'self'"],
        connectSrc: ["'self'"],
        workerSrc: ["'self'"],
        manifestSrc: ["'self'"],
        frameAncestors: ["'none'"],
        formAction: ["'self'"],
        baseUri: ["'self'"],
      },
      referrerPolicy: "same-origin",
      crossOriginEmbedderPolicy: false,
    }),
  );

  app.get("/healthz", (c) => c.json({ ok: true, seq: store.lastSeq() }));

  app.get("/.well-known/assetlinks.json", (c) =>
    c.json([
      {
        relation: ["delegate_permission/common.handle_all_urls"],
        target: {
          namespace: "android_app",
          package_name: "nl.staninna.splititer",
          sha256_cert_fingerprints: config.androidCertSha256,
        },
      },
    ]),
  );

  const file = (path: string, type: string, cache = "public, max-age=3600") =>
    new Response(Bun.file(path), { headers: { "content-type": type, "cache-control": cache } });

  app.get("/static/htmx.min.js", () => file(HTMX, "text/javascript; charset=utf-8", "public, max-age=604800"));
  app.get("/static/:name{[a-z0-9_.-]+}", async (c) => {
    const name = c.req.param("name");
    const f = Bun.file(join(STATIC, name));
    if (!(await f.exists())) return c.notFound();
    const type = name.endsWith(".css")
      ? "text/css; charset=utf-8"
      : name.endsWith(".js")
        ? "text/javascript; charset=utf-8"
        : name.endsWith(".svg")
          ? "image/svg+xml"
          : name.endsWith(".png")
            ? "image/png"
            : name.endsWith(".webmanifest")
              ? "application/manifest+json"
              : name.endsWith(".woff2")
                ? "font/woff2"
                : "application/octet-stream";
    return file(join(STATIC, name), type);
  });
  // The service worker must live at the root to control every page.
  app.get("/sw.js", () => file(join(STATIC, "sw.js"), "text/javascript; charset=utf-8", "no-cache"));
  app.get("/favicon.ico", () => file(join(STATIC, "icon.svg"), "image/svg+xml"));
  // A device's accent theme. The sheet depends only on the colour, so it caches for good.
  app.get("/theme/:file{[0-9a-f]{6}\\.css}", (c) =>
    c.body(accentCss(c.req.param("file").slice(0, 6)), 200, {
      "content-type": "text/css; charset=utf-8",
      "cache-control": "public, max-age=31536000, immutable",
    }),
  );
  // The signed-in account's system colours. Pages link it with a hash of the sheet, so it caches
  // for good; it is private because it belongs to one account.
  app.get("/theme/system.css", identify, (c) => {
    const u = c.get("user");
    const colour = u ? store.colour(u.id) : null;
    if (colour?.mode !== "system") return c.notFound();
    return c.body(systemCss(colour.light, colour.dark), 200, {
      "content-type": "text/css; charset=utf-8",
      "cache-control": "private, max-age=31536000, immutable",
    });
  });
  app.get("/theme/*", (c) => c.notFound());

  app.use("*", identify);
  app.use("*", sameOrigin);
  app.route("/api", api());
  // Website pages show the account as it is now. A stored copy (the browser cache, or the
  // back-forward cache on Back) would show an old language, colour or value, so none is kept.
  app.use("*", async (c, next) => {
    await next();
    if (c.res.headers.get("content-type")?.startsWith("text/html")) c.res.headers.set("cache-control", "no-store");
  });
  app.route("/", web());
  return app;
}
