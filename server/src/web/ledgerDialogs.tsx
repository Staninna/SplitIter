/** @jsxImportSource hono/jsx */
// The ledger's dialogs, sheets and menus, as the app's LedgerScreen and MembersAndRules.kt have
// them: the top bar's menu (rename, categories, archive, delete, export), a category's edit and
// remove dialogs, asking and agreeing to delete the ledger, marking a payment, the payment QR, a
// rule's menu and stopping it, adding a member, a member's menu, leaving, and deleting an entry.
// The ledger page draws the one its address names.

import { balances, type LedgerState, memberOfUser, settle } from "../domain";
import type { Locale, T } from "../i18n";
import { format } from "../money";
import { categoryList, memberName } from "../present";
import type { Store } from "../store";
import { closeHref, ConfirmDialog, Dialog, DialogActions, type MenuItem, Menu, openHref, Sheet, TextInputDialog } from "./dialogs";
import { Avatar, Badge, Icon, icons } from "./layout";
import { NobodyToPick } from "./routes";

/** A refused dialog form: the address of the page it was opened on, what was typed and why. */
export interface Typed {
  here: string;
  f: FormData;
  err: string;
}

export interface DialogCtx {
  t: T;
  locale: Locale;
  store: Store;
  state: LedgerState;
  /** The signed-in account. */
  user: string;
  /** The page's address, with its query. */
  here: string;
  query: (k: string) => string | undefined;
  typed?: Typed;
  /** The EPC QR code for a settlement, when its receiver has an IBAN and the ledger is in EUR. */
  qr: (i: number) => Promise<{ svg: string; iban: string } | null>;
}

/** An address as a path and query, without the origin. */
export const pathOf = (url: string) => {
  const u = new URL(url, "http://x");
  return u.pathname + u.search;
};

/** The dialog, sheet or menu the page's address asks for, or nothing. */
export async function LedgerDialog(x: DialogCtx) {
  const { t, locale, store, state, here, query } = x;
  const dialog = query("dialog");
  if (!dialog) return null;
  const close = closeHref(here, ["i", "m", "rule", "cat"]);
  const ro = state.archived;
  const id = state.id;
  const member = state.members.find((m) => m.id === query("m"));
  const mname = (mid: string) => memberName(store, state, mid);
  // Every form here leads back to the page it was opened on; a refused one shows what was typed.
  const back = { back: close, here: pathOf(here) };
  const BackFields = () => (
    <>
      <input type="hidden" name="back" value={back.back} />
      <input type="hidden" name="here" value={back.here} />
    </>
  );
  const was = (k: string, stored: string) => (x.typed ? String(x.typed.f.get(k) ?? "") : stored);
  const err = x.typed?.err;

  /** The ledger's categories in a sheet; the ledger's own ones open to change or remove. */
  const categoriesSheet = (under = false) => {
    // Under a dialog it only shows; what a refused dialog brought back is the dialog's own.
    const typed = (k: string) => (under ? "" : was(k, ""));
    const fieldErr = under ? undefined : err;
    return (
      <Sheet t={t} close={close} title={t("more.categories")} under={under}>
        <div class="sheet-chips">
          {categoryList(state, locale)
            .filter((cat) => !cat.removed)
            .map((cat) => {
              const inner = (
                <>
                  <Badge shape="cookie4Sided" tone="secondary" size={32}>
                    {cat.emoji}
                  </Badge>
                  <span>{cat.name}</span>
                </>
              );
              // The ledger's own ones open to change or remove, as in the app.
              return cat.builtin || ro ? (
                <span class="cat-chip">{inner}</span>
              ) : (
                <a class="cat-chip editable" href={openHref(close, "category-edit", { cat: cat.id })} data-category={cat.id}>
                  {inner}
                </a>
              );
            })}
        </div>
        {!ro && (
          <form method="post" action={`/l/${id}/categories`} class="sheet-form">
            {/* The sheet stays open after adding, as in the app, so the new one shows in it. */}
            <input type="hidden" name="back" value={back.here} />
            <input type="hidden" name="here" value={back.here} />
            <h3 class="sheet-subtitle">{t("form.category.new")}</h3>
            <div class="field-row">
              <label class="field emoji-field">
                <span>{t("category.emoji")}</span>
                <input name="emoji" maxlength={16} placeholder="🏷️" value={typed("emoji")} />
              </label>
              <label class={fieldErr ? "field grow invalid" : "field grow"}>
                <span>{t("new.name")}</span>
                <input name="name" required maxlength={40} value={typed("name")} />
                {fieldErr && <small class="supporting">{fieldErr}</small>}
              </label>
            </div>
            <button class="btn filled wide" type="submit">
              <Icon d={icons.add} size={18} />
              {t("add")}
            </button>
          </form>
        )}
      </Sheet>
    );
  };

  /** Change a category's name and emoji, or remove it (after asking). */
  const categoryDialog = (cat: { id: string; name: string; emoji: string }) => {
    const sheet = openHref(close, "categories");
    const fields = { back: sheet, here: pathOf(here) };
    if (dialog === "category-remove")
      return (
        <ConfirmDialog
          t={t}
          close={openHref(close, "category-edit", { cat: cat.id })}
          icon={icons.delete}
          destructive
          title={t("category.remove.title", { name: `${cat.emoji} ${cat.name}` })}
          text={t("category.remove.text")}
          confirm={t("category.remove.button")}
          action={`/l/${id}/categories/${cat.id}`}
          fields={{ action: "remove", ...fields }}
        />
      );
    return (
      <Dialog t={t} close={sheet} icon={icons.category} title={t("category.edit")} class="category-dialog">
        <form method="post" action={`/l/${id}/categories/${cat.id}`} id="dialog-form" class="dialog-fields" autocomplete="off">
          <input type="hidden" name="back" value={fields.back} />
          <input type="hidden" name="here" value={fields.here} />
          <div class="field-row">
            <label class="field emoji-field">
              <span>{t("category.emoji")}</span>
              <input name="emoji" maxlength={16} placeholder="🏷️" value={was("emoji", cat.emoji)} />
            </label>
            <label class={err ? "field grow invalid" : "field grow"}>
              <span>{t("new.name")}</span>
              <input name="name" required maxlength={40} value={was("name", cat.name)} autofocus />
              {err && <small class="supporting">{err}</small>}
            </label>
          </div>
          <a class="btn text danger category-remove" href={openHref(close, "category-remove", { cat: cat.id })}>
            <Icon d={icons.delete} size={18} />
            {t("category.remove")}
          </a>
        </form>
        <DialogActions t={t} close={sheet} confirm={t("save")} form="dialog-form" />
      </Dialog>
    );
  };

  switch (dialog) {
    case "menu": {
      const items: MenuItem[] = [];
      if (state.kind === "group" && !ro) items.push({ label: t("more.rename"), icon: icons.edit, href: openHref(close, "rename") });
      items.push({ label: t("more.categories"), icon: icons.category, href: openHref(close, "categories") });
      items.push(ro ? { label: t("more.unarchive"), icon: icons.unarchive, post: { action: `/l/${id}/unarchive`, fields: back } } : { label: t("more.archive"), icon: icons.inventory2, href: openHref(close, "archive") });
      items.push({ label: t("more.export.csv"), icon: icons.tableChart, href: `/api/ledgers/${id}/export.csv`, download: true });
      items.push({ label: t("more.export.json"), icon: icons.dataObject, href: `/api/ledgers/${id}/export.json`, download: true });
      // While a request is open its card on the page answers it.
      if (!state.deleteRequest) items.push({ label: t("more.delete"), icon: icons.delete, href: openHref(close, "delete"), destructive: true });
      return <Menu t={t} close={close} items={items} />;
    }
    case "rename":
      if (state.kind !== "group" || ro) return null;
      return (
        <TextInputDialog
          t={t}
          close={close}
          title={t("ledger.rename")}
          label={t("new.name")}
          name="name"
          value={was("name", state.name)}
          error={err}
          maxlength={100}
          action={`/l/${id}/rename`}
          fields={back}
        />
      );
    case "categories":
      return categoriesSheet();
    case "category-edit":
    case "category-remove": {
      const cat = state.categories.find((y) => y.id === query("cat") && !y.removed);
      if (!cat || ro) return null;
      // The sheet stays under its dialogs, as in the app.
      return (
        <>
          {categoriesSheet(true)}
          {categoryDialog(cat)}
        </>
      );
    }
    case "delete":
    case "delete-agree": {
      const r = state.deleteRequest;
      const asking = dialog === "delete";
      // Asking needs no open request; agreeing needs one this person still has to answer.
      if (asking ? !!r : !r || r.agreed.has(x.user)) return null;
      const bal = balances(state);
      const open = state.members.filter((m) => (bal.get(m.id) ?? 0) !== 0);
      return (
        <ConfirmDialog
          t={t}
          close={close}
          icon={icons.delete}
          destructive
          title={t(asking ? "delete.ask.title" : "delete.agree.title")}
          text={t(asking ? "delete.ask.text" : "delete.agree.text")}
          confirm={t(asking ? "delete.ask.button" : "delete.agree")}
          action={`/l/${id}/delete`}
          fields={{ action: asking ? "ask" : "agree", request: r?.id ?? "", ...back }}
        >
          {open.length > 0 && (
            <div class="delete-open" role="note">
              <p class="delete-open-title">{t("delete.open")}</p>
              <ul>
                {open.map((m) => {
                  const b = bal.get(m.id)!;
                  return <li>{t(b > 0 ? "delete.getsback" : "delete.owes", { name: mname(m.id), amount: format(Math.abs(b), state.currency, locale) })}</li>;
                })}
              </ul>
            </div>
          )}
        </ConfirmDialog>
      );
    }
    case "archive":
      if (ro) return null;
      return (
        <ConfirmDialog t={t} close={close} icon={icons.inventory2} title={t("archive.title")} text={t("archive.text")} confirm={t("more.archive")} action={`/l/${id}/archive`} fields={back} />
      );
    case "paid": {
      if (ro) return null;
      const list = settle(state);
      const s = list[Number(query("i") ?? 0)] ?? list[0];
      if (!s) return null;
      return (
        <ConfirmDialog
          t={t}
          close={close}
          icon={icons.handshake}
          title={t("settle.mark.title")}
          text={t("settle.mark.text", { from: mname(s.from), to: mname(s.to), amount: format(s.amount, state.currency, locale) })}
          confirm={t("settle.mark")}
          action={`/l/${id}/settle`}
          fields={{ from: s.from, to: s.to, amount: String(s.amount), ...back }}
        />
      );
    }
    case "qr": {
      const list = settle(state);
      // The asked one, or the first that can have a code, as the app's first QR button.
      let i = query("i") !== undefined ? Number(query("i")) : -1;
      if (i < 0) for (let k = 0; k < list.length && i < 0; k++) if (await x.qr(k)) i = k;
      const s = list[i];
      if (!s) return null;
      const code = await x.qr(i);
      return (
        <Dialog t={t} close={close} title={t("settle.qr")} class="qr-dialog">
          <div class="qr-body">
            {code ? <div class="qr-card" dangerouslySetInnerHTML={{ __html: code.svg }} /> : <p class="dialog-text">{t("settle.qr.none")}</p>}
            <span class="qr-amount">{format(s.amount, state.currency, locale)}</span>
            <p class="dialog-text centred">{t("settle.qr.explain", { name: mname(s.to), amount: format(s.amount, state.currency, locale) })}</p>
          </div>
          <div class="dialog-actions">
            <a class="btn filled" href={close}>
              {t("close")}
            </a>
          </div>
        </Dialog>
      );
    }
    case "rule":
    case "stop": {
      const r = state.rules.get(query("rule") ?? "");
      if (!r || r.stopped || ro) return null;
      if (dialog === "rule")
        return (
          <Menu
            t={t}
            close={close}
            anchor={`rule-menu-${r.id}`}
            items={[
              { label: t("edit"), icon: icons.edit, href: `/l/${id}/rules/${r.id}/edit` },
              { label: t("stop"), icon: icons.stopCircle, href: openHref(close, "stop", { rule: r.id }), destructive: true },
            ]}
          />
        );
      return (
        <ConfirmDialog
          t={t}
          close={close}
          icon={icons.stopCircle}
          destructive
          title={t("rule.stop.title", { name: r.template.title || t("kind.transfer") })}
          text={t("rule.stop.text")}
          confirm={t("stop")}
          action={`/l/${id}/rules/${r.id}/stop`}
          fields={back}
        />
      );
    }
    case "add": {
      if (state.kind !== "group" || ro) return null;
      const users = store.pickable(x.user);
      const inLedger = new Set(state.members.filter((m) => m.user && !m.left).map((m) => m.user));
      const addable = users.filter((y) => !inLedger.has(y.id));
      return (
        <Sheet t={t} close={close} title={t("member.add")}>
          {users.length === 0 && <NobodyToPick t={t} />}
          {addable.length > 0 && (
            <>
              <div class="person-buttons">
                {addable.map((y) => (
                  <form method="post" action={`/l/${id}/members`}>
                    <BackFields />
                    <input type="hidden" name="user" value={y.id} />
                    <button class="person-button" type="submit">
                      <Avatar name={y.name} id={y.id} size={56} />
                      <span>{y.name}</span>
                    </button>
                  </form>
                ))}
              </div>
            </>
          )}
          {users.length > 0 && addable.length === 0 && <p class="sheet-text">{t("member.add.none")}</p>}
          {err && <p class="sheet-text error">{err}</p>}
        </Sheet>
      );
    }
    case "member": {
      if (!member || ro) return null;
      const bal = balances(state).get(member.id) ?? 0;
      const self = member.id === memberOfUser(state, x.user)?.id;
      const items: MenuItem[] = [];
      if (state.kind === "group" && !member.left)
        items.push({
          label: t(self ? "more.leave" : "member.remove"),
          icon: self ? icons.logout : icons.personRemove,
          href: openHref(close, "leave", { m: member.id }),
          destructive: true,
          disabled: bal !== 0,
        });
      if (member.left) items.push({ label: t("more.rejoin"), icon: icons.undo, post: { action: `/l/${id}/members/${member.id}`, fields: { action: "rejoin", ...back } } });
      return <Menu t={t} close={close} items={items} anchor={`member-menu-${member.id}`} />;
    }
    case "leave": {
      if (!member || member.left || state.kind !== "group" || ro) return null;
      if ((balances(state).get(member.id) ?? 0) !== 0) return null;
      const self = member.id === memberOfUser(state, x.user)?.id;
      return (
        <ConfirmDialog
          t={t}
          close={close}
          icon={self ? icons.logout : icons.personRemove}
          destructive
          title={t(self ? "member.leave.title" : "member.remove.title", { name: mname(member.id) })}
          text={t("member.leave.text")}
          confirm={t(self ? "more.leave" : "member.remove")}
          action={`/l/${id}/members/${member.id}`}
          fields={{ action: "leave", ...back }}
        />
      );
    }
  }
  return null;
}

/** Deleting an entry asks first, as in the app. */
export function DeleteEntryDialog({ t, here, ledger, entry }: { t: T; here: string; ledger: string; entry: string }) {
  return (
    <ConfirmDialog
      t={t}
      close={closeHref(here)}
      icon={icons.delete}
      destructive
      title={t("entry.delete.title")}
      text={t("entry.delete.text")}
      confirm={t("delete")}
      action={`/l/${ledger}/e/${entry}/void`}
    />
  );
}
