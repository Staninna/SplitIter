// The screens to compare: the website URL and the taps that reach the same screen in the app.
// App steps are test tags (resource IDs through testTagsAsResourceId), tapped after a fresh start
// on the home screen. `scroll` then drags the content up by that many dp on both sides, without a
// fling, to compare collapsed top bars and folded FABs. `signedOut` screens are captured before
// either side signs in.

import { DIRECT, GROUP, PHOTO_ENTRY } from "./seed";

export interface Screen {
  name: string;
  web: string;
  app: string[];
  scroll?: number;
  signedOut?: boolean;
}

const ledger = `ledger_${GROUP}`;

export const SCREENS: Screen[] = [
  { name: "welcome", web: "/login", app: [], signedOut: true },
  { name: "home", web: "/", app: [] },
  { name: "home-scrolled", web: "/", app: [], scroll: 240 },
  { name: "entries", web: `/l/${GROUP}`, app: [ledger] },
  { name: "entries-scrolled", web: `/l/${GROUP}`, app: [ledger], scroll: 400 },
  { name: "balances", web: `/l/${GROUP}?tab=balances`, app: [ledger, "tab_balances"] },
  { name: "stats", web: `/l/${GROUP}?tab=stats`, app: [ledger, "tab_stats"] },
  { name: "recurring", web: `/l/${GROUP}?tab=recurring`, app: [ledger, "tab_recurring"] },
  { name: "members", web: `/l/${GROUP}?tab=members`, app: [ledger, "tab_members"] },
  { name: "activity", web: `/l/${GROUP}?tab=activity`, app: [ledger, "tab_activity"] },
  { name: "editor", web: `/l/${GROUP}/add`, app: [ledger, "add_entry"] },
  { name: "entry", web: `/l/${GROUP}/e/${PHOTO_ENTRY}`, app: [ledger, `entry_${PHOTO_ENTRY}`] },
  { name: "direct", web: `/l/${DIRECT}`, app: [`ledger_${DIRECT}`] },
  { name: "direct-balances", web: `/l/${DIRECT}?tab=balances`, app: [`ledger_${DIRECT}`, "tab_balances"] },
  { name: "me", web: "/me", app: ["profile"] },
  { name: "admin", web: "/admin", app: ["admin"] },
  { name: "new-ledger", web: "/new", app: ["new_ledger"] },
];
