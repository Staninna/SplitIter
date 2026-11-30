// The screens to compare: the website URL and the taps that reach the same screen in the app.
// App steps are test tags (resource IDs through testTagsAsResourceId), tapped after a fresh start
// on the home screen.

import { DIRECT, GROUP, PHOTO_ENTRY } from "./seed";

export interface Screen {
  name: string;
  web: string;
  app: string[];
}

export const SCREENS: Screen[] = [
  { name: "home", web: "/", app: [] },
  { name: "entries", web: `/l/${GROUP}`, app: [`ledger_${GROUP}`] },
  { name: "balances", web: `/l/${GROUP}?tab=balances`, app: [`ledger_${GROUP}`, "tab_balances"] },
  { name: "activity", web: `/l/${GROUP}?tab=activity`, app: [`ledger_${GROUP}`, "tab_activity"] },
  { name: "stats", web: `/l/${GROUP}?tab=stats`, app: [`ledger_${GROUP}`, "tab_stats"] },
  { name: "members", web: `/l/${GROUP}?tab=more`, app: [`ledger_${GROUP}`, "tab_members"] },
  { name: "editor", web: `/l/${GROUP}/add`, app: [`ledger_${GROUP}`, "add_entry"] },
  { name: "entry", web: `/l/${GROUP}/e/${PHOTO_ENTRY}`, app: [`ledger_${GROUP}`, `entry_${PHOTO_ENTRY}`] },
  { name: "direct", web: `/l/${DIRECT}`, app: [`ledger_${DIRECT}`] },
  { name: "me", web: "/me", app: ["profile"] },
  { name: "admin", web: "/admin", app: ["admin"] },
  { name: "new-ledger", web: "/new", app: ["new_ledger"] },
];
