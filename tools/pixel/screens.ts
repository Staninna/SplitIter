// The screens to compare: the website URL and the taps that reach the same screen in the app.
// App steps are test tags (resource IDs through testTagsAsResourceId), tapped after a fresh start
// on the home screen; `text:A|B` and `desc:A|B` tap a node by its English or Dutch text or content
// description, for icons the app gives no tag and for menu items (a dropdown menu is a popup of
// its own, where test tags do not show up as resource IDs). `scroll` then drags the content up
// by that many dp on both sides, without a fling, to compare collapsed top bars and folded FABs.
// `signedOut` screens are captured before either side signs in; `as: "bea"` screens after both
// sides signed in again as Bea, a normal user; `as: "cleo"` screens last, after both sides opened
// a pairing link for Cleo, a new account that has not finished setup. In a web URL, {bea},
// {group} and {beaLink} become Bea's account ID, the seeded group's ID and a pairing link for Bea;
// {alex} and {alexLink} the same for Alex; {alexDevice} and {beaDevice} the first device the seed
// paired for each (the one the app's first Revoke button names); {base} the server's address,
// URL-encoded.
//
// `join` screens are signed out too: both sides open a pairing link, Cleo's invite or one of Bea's
// device links, and show its join page without pairing.
//
// `webClick` lists CSS selectors the website clicks after loading, for states the page switches
// in place (a split mode) and has no address for. `webScroll` scrolls the
// website that far down before the shot, where the app had to drag the content to reach a button
// below the fold (app.ts drags 300 dp at a time) and the dialog it opened leaves the page scrolled.
//
// The website opens a dialog, sheet or menu through the URL (`dialog=`), which is also where its
// links lead, so each state has an address of its own.

import { CATEGORY, DIRECT, EMPTY, GROUP, PAY_REQUEST, PAY_WAITING, PHOTO_ENTRY } from "./seed";

export interface Screen {
  name: string;
  web: string;
  app: string[];
  scroll?: number;
  signedOut?: boolean;
  as?: "bea" | "cleo";
  join?: "cleo" | "bea";
  webClick?: string[];
  webScroll?: number;
}

const ledger = `ledger_${GROUP}`;
const L = `/l/${GROUP}`;
const menu = [ledger, "ledger_menu"];
const chris = [ledger, "tab_members", "member_menu_m-chris"];
// The rule row's own menu button; the top bar has a "More" button too.
const ruleMore = "rule_pixel-rule-cleaning>desc:More|Meer";

export const SCREENS: Screen[] = [
  { name: "welcome", web: "/login", app: [], signedOut: true },
  { name: "welcome-email", web: "/login?mode=email", app: ["welcome_mode_email"], signedOut: true },
  { name: "join", web: "", app: [], signedOut: true, join: "cleo" },
  { name: "join-device", web: "", app: [], signedOut: true, join: "bea" },

  { name: "home", web: "/", app: [] },
  { name: "home-scrolled", web: "/", app: [], scroll: 240 },

  { name: "entries", web: L, app: [ledger] },
  { name: "entries-scrolled", web: L, app: [ledger], scroll: 400 },
  { name: "ledger-menu", web: `${L}?dialog=menu`, app: menu },
  { name: "ledger-rename", web: `${L}?dialog=rename`, app: [...menu, "text:Rename|Naam wijzigen"] },
  { name: "ledger-categories", web: `${L}?dialog=categories`, app: [...menu, "text:Categories|Categorieën"] },
  { name: "ledger-archive", web: `${L}?dialog=archive`, app: [...menu, "text:Archive|Archiveren"] },
  { name: "ledger-delete", web: `${L}?dialog=delete`, app: [...menu, "text:Delete group|Groep verwijderen"] },
  { name: "category-edit", web: `${L}?dialog=category-edit&cat=${CATEGORY}`, app: [...menu, "text:Categories|Categorieën", "text:Ski gear"] },
  {
    name: "category-remove",
    web: `${L}?dialog=category-remove&cat=${CATEGORY}`,
    app: [...menu, "text:Categories|Categorieën", "text:Ski gear", "text:Remove category|Categorie verwijderen"],
  },
  { name: "balances", web: `${L}?tab=balances`, app: [ledger, "tab_balances"] },
  { name: "mark-paid", web: `${L}?tab=balances&dialog=paid`, app: [ledger, "tab_balances", "mark_paid"], webScroll: 300 },
  { name: "payment-qr", web: `${L}?tab=balances&dialog=qr`, app: [ledger, "tab_balances", "epc_qr"], webScroll: 300 },
  // Paying back: Alex asked Bea (his card has Received, Change link, Cancel request), Chris says
  // he paid Alex (Received, Not received), and the first suggestion (Dana pays Alex) can be asked.
  { name: "pay-ask", web: `${L}?tab=balances&dialog=ask&i=0`, app: [ledger, "tab_balances", "pay_ask"], webScroll: 600 },
  { name: "pay-got", web: `${L}?tab=balances&dialog=gotit&r=${PAY_REQUEST}`, app: [ledger, "tab_balances", "pay_got"] },
  { name: "pay-link", web: `${L}?tab=balances&dialog=link&r=${PAY_REQUEST}`, app: [ledger, "tab_balances", "pay_link"] },
  { name: "pay-cancel", web: `${L}?tab=balances&dialog=cancelreq&r=${PAY_REQUEST}`, app: [ledger, "tab_balances", "pay_cancel"] },
  { name: "pay-notreceived", web: `${L}?tab=balances&dialog=notreceived&e=${PAY_WAITING}`, app: [ledger, "tab_balances", "pay_notreceived"], webScroll: 270 },
  { name: "stats", web: `${L}?tab=stats`, app: [ledger, "tab_stats"] },
  { name: "stats-year", web: `${L}?tab=stats&from=2026-01-01`, app: [ledger, "tab_stats", "stats_range_year"] },
  { name: "stats-custom", web: `${L}?tab=stats&range=custom`, app: [ledger, "tab_stats", "stats_range_custom"] },
  { name: "recurring", web: `${L}?tab=recurring`, app: [ledger, "tab_recurring"] },
  { name: "rule-menu", web: `${L}?tab=recurring&dialog=rule&rule=pixel-rule-cleaning`, app: [ledger, "tab_recurring", ruleMore] },
  { name: "rule-stop", web: `${L}?tab=recurring&dialog=stop&rule=pixel-rule-cleaning`, app: [ledger, "tab_recurring", ruleMore, "text:Stop|Stoppen"] },
  { name: "members", web: `${L}?tab=members`, app: [ledger, "tab_members"] },
  { name: "add-member", web: `${L}?tab=members&dialog=add`, app: [ledger, "tab_members", "add_member"] },
  { name: "member-menu", web: `${L}?tab=members&dialog=member&m=m-chris`, app: chris },
  { name: "member-menu-self", web: `${L}?tab=members&dialog=member&m=m-alex`, app: [ledger, "tab_members", "member_menu_m-alex"] },
  { name: "activity", web: `${L}?tab=activity`, app: [ledger, "tab_activity"] },
  // The (i) hints: a dialog of one sentence each.
  { name: "hint-balances", web: `${L}?tab=balances&dialog=hint&h=balances`, app: [ledger, "tab_balances", "hint_balances"], webScroll: 600 },
  { name: "hint-waiting", web: `${L}?tab=balances&dialog=hint&h=waiting`, app: [ledger, "tab_balances", "hint_waiting"] },

  // A group with nothing in it yet: every tab says what it is for, with the next step. Its row is
  // last on home, half under the floating button, so the app taps its name at the left.
  { name: "empty-entries", web: `/l/${EMPTY}`, app: ["text:Book club"] },
  { name: "empty-balances", web: `/l/${EMPTY}?tab=balances`, app: ["text:Book club", "tab_balances"] },
  { name: "empty-stats", web: `/l/${EMPTY}?tab=stats`, app: ["text:Book club", "tab_stats"] },
  { name: "empty-recurring", web: `/l/${EMPTY}?tab=recurring`, app: ["text:Book club", "tab_recurring"] },

  { name: "editor", web: `${L}/add`, app: [ledger, "add_entry"] },
  { name: "editor-currency", web: `${L}/add?dialog=currency`, app: [ledger, "add_entry", "currency_pick"] },
  { name: "editor-category", web: `${L}/add?dialog=category`, app: [ledger, "add_entry", "text:New category|Nieuwe categorie"], webScroll: 596 },
  { name: "editor-income", web: `${L}/add?kind=income`, app: [ledger, "add_entry", "kind_income"] },
  { name: "editor-transfer", web: `${L}/add?kind=transfer`, app: [ledger, "add_entry", "kind_transfer"] },
  { name: "editor-payment", web: `${L}/add?kind=payment`, app: [ledger, "add_entry", "kind_payment"] },
  { name: "editor-shares", web: `${L}/add`, app: [ledger, "add_entry", "split_shares"], webClick: ["input[name=split_mode][value=shares]"], scroll: 400 },
  { name: "editor-exact", web: `${L}/add`, app: [ledger, "add_entry", "split_exact"], webClick: ["input[name=split_mode][value=exact]"], scroll: 400 },
  { name: "entry-edit", web: `${L}/e/${PHOTO_ENTRY}/edit`, app: [ledger, `entry_${PHOTO_ENTRY}`, "edit_entry"] },
  { name: "entry-edit-rate", web: `${L}/e/pixel-e-fondue/edit`, app: [ledger, "entry_pixel-e-fondue", "edit_entry"] },
  { name: "rule-editor", web: `${L}/rules/new`, app: [ledger, "tab_recurring", "new_rule"] },
  { name: "rule-edit", web: `${L}/rules/pixel-rule-cleaning/edit`, app: [ledger, "tab_recurring", "rule_pixel-rule-cleaning"] },
  { name: "entry", web: `${L}/e/${PHOTO_ENTRY}`, app: [ledger, `entry_${PHOTO_ENTRY}`] },
  { name: "entry-delete", web: `${L}/e/${PHOTO_ENTRY}?dialog=delete`, app: [ledger, `entry_${PHOTO_ENTRY}`, "delete_entry"] },
  { name: "entry-foreign", web: `${L}/e/pixel-e-fondue`, app: [ledger, "entry_pixel-e-fondue"] },
  { name: "entry-payment", web: `${L}/e/pixel-e-payment`, app: [ledger, "entry_pixel-e-payment"] },
  { name: "entry-transfer", web: `${L}/e/pixel-e-loan`, app: [ledger, "entry_pixel-e-loan"] },

  { name: "direct", web: `/l/${DIRECT}`, app: [`ledger_${DIRECT}`] },
  { name: "direct-balances", web: `/l/${DIRECT}?tab=balances`, app: [`ledger_${DIRECT}`, "tab_balances"] },
  { name: "direct-recurring", web: `/l/${DIRECT}?tab=recurring`, app: [`ledger_${DIRECT}`, "tab_recurring"] },
  { name: "direct-members", web: `/l/${DIRECT}?tab=members`, app: [`ledger_${DIRECT}`, "tab_members"] },
  { name: "direct-menu", web: `/l/${DIRECT}?dialog=menu`, app: [`ledger_${DIRECT}`, "ledger_menu"] },
  { name: "direct-delete-agree", web: `/l/${DIRECT}?dialog=delete-agree`, app: [`ledger_${DIRECT}`, "delete_agree"] },
  { name: "hint-delete", web: `/l/${DIRECT}?dialog=hint&h=delete`, app: [`ledger_${DIRECT}`, "hint_delete"] },

  { name: "new-ledger", web: "/new", app: ["new_ledger"] },
  { name: "new-ledger-direct", web: "/new?kind=direct", app: ["new_ledger", "ledger_kind_direct"] },
  { name: "new-ledger-currency", web: "/new?dialog=currency", app: ["new_ledger", "currency_pick"] },

  { name: "me", web: "/me", app: ["profile"] },
  { name: "me-name", web: "/me?dialog=name", app: ["profile", "profile_name"] },
  { name: "me-iban", web: "/me?dialog=iban", app: ["profile", "profile_iban"] },
  { name: "me-alias", web: "/me?dialog=alias", app: ["profile", "profile_alias"] },
  { name: "me-password", web: "/me?dialog=password", app: ["profile", "profile_password"] },
  { name: "me-colour", web: "/me?dialog=colour", app: ["profile", "accent_custom"], webScroll: 300 },
  { name: "me-signout", web: "/me?dialog=signout", app: ["profile", "text:Sign out|Uitloggen@2"], webScroll: 900 },
  { name: "me-device", web: "/me?dialog=device&d={alexDevice}", app: ["profile", "text:Laptop"], webScroll: 600 },
  { name: "me-revoke", web: "/me?dialog=revoke&d={alexDevice}", app: ["profile", "text:Sign out|Uitloggen"], webScroll: 600 },
  { name: "me-pair", web: "/me?link={alexLink}", app: ["profile", "pair_other"], webScroll: 900 },

  // The first-run tour, taken again from the profile.
  { name: "tour", web: "/tour?from=me", app: ["profile", "profile_tour"] },
  { name: "tour-2", web: "/tour?from=me&step=2", app: ["profile", "profile_tour", "tour_next"] },
  { name: "tour-3", web: "/tour?from=me&step=3", app: ["profile", "profile_tour", "tour_next", "tour_next"] },
  { name: "tour-4", web: "/tour?from=me&step=4", app: ["profile", "profile_tour", "tour_next", "tour_next", "tour_next"] },

  { name: "admin", web: "/admin", app: ["admin"] },
  { name: "admin-new", web: "/admin?dialog=new", app: ["admin", "admin_new"] },
  { name: "admin-group-new", web: "/admin?dialog=group", app: ["admin", "admin_group_new"] },
  { name: "admin-user", web: "/admin/u/{bea}", app: ["admin", "admin_user_Bea"] },
  { name: "admin-user-link", web: "/admin/u/{bea}?link={beaLink}&for=Bea", app: ["admin", "admin_user_Bea", "admin_pair_link"], webScroll: 300 },
  { name: "admin-user-reset", web: "/admin/u/{bea}?link={base}%2Freset%2Fpixel&kind=reset&for=Bea", app: ["admin", "admin_user_Bea", "admin_reset_link"], webScroll: 300 },
  { name: "admin-user-revoke", web: "/admin/u/{bea}?dialog=revoke&d={beaDevice}", app: ["admin", "admin_user_Bea", "text:Sign out|Uitloggen"], webScroll: 400 },
  { name: "admin-user-self", web: "/admin/u/{alex}", app: ["admin", "admin_user_Alex"] },
  { name: "admin-invited", web: "/admin/u/{cleo}", app: ["admin", "admin_user_Cleo"] },
  { name: "admin-invite", web: "/admin/u/{cleo}?dialog=invite", app: ["admin", "admin_user_Cleo", "admin_invite_show"] },
  { name: "admin-invite-send", web: "/admin/u/{cleo}?dialog=send", app: ["admin", "admin_user_Cleo", "admin_invite_send"] },
  { name: "admin-invite-cancel", web: "/admin/u/{cleo}?dialog=cancel", app: ["admin", "admin_user_Cleo", "admin_invite_cancel"] },
  { name: "admin-user-disable", web: "/admin/u/{bea}?dialog=disable", app: ["admin", "admin_user_Bea", "admin_toggle_disabled"] },
  { name: "admin-group", web: "/admin/g/{group}", app: ["admin", "admin_group_Friends"] },
  { name: "admin-group-delete", web: "/admin/g/{group}?dialog=delete", app: ["admin", "admin_group_Friends", "group_delete"] },

  { name: "home-user", web: "/", app: [], as: "bea" },
  { name: "me-user", web: "/me", app: ["profile"], as: "bea" },
  // Bea's side of Alex's request: the Tikkie to open, I paid and Alex's IBAN.
  { name: "pay-balances-user", web: `${L}?tab=balances`, app: [ledger, "tab_balances"], as: "bea" },
  { name: "pay-ipaid", web: `${L}?tab=balances&dialog=ipaid&r=${PAY_REQUEST}`, app: [ledger, "tab_balances", "pay_ipaid"], as: "bea" },

  { name: "setup", web: "/setup", app: [], as: "cleo" },
];
