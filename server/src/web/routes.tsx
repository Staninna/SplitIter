import { Hono } from "hono";
import type { Env } from "../http";

export function web() {
  const app = new Hono<Env>();
  app.get("/", (c) => c.text("SplitIter"));
  return app;
}
