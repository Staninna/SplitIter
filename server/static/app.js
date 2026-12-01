// SplitIter website behaviour: copy buttons, the entry form, photos, live updates, notifications.
// Everything works without this file; it makes the forms friendlier and pages live.
"use strict";

document.documentElement.classList.add("js");

(() => {
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

  // A short message at the bottom. With an action it stays until the action is used or the next
  // page opens, as a Material snackbar with a button does.
  function snack(text, action) {
    const s = $("#snackbar");
    if (!s) return;
    s.textContent = text;
    s.classList.toggle("has-action", !!action);
    if (action) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "snack-action";
      b.textContent = action.label;
      b.addEventListener("click", () => {
        s.classList.remove("show");
        action.run();
      });
      s.append(b);
    }
    s.classList.add("show");
    clearTimeout(snack.t);
    if (!action) snack.t = setTimeout(() => s.classList.remove("show"), 2500);
  }

  // A tap that could not reach the server, or that the server failed on, says so with Try again,
  // instead of doing nothing. Try again sends the same link or form once more. A refresh in the
  // background stays quiet: the next one tries again by itself.
  function failed(e, key) {
    const elt = e.detail.elt;
    // The button that sent a form goes again too: its name and value are part of what it sent.
    const by = e.detail.requestConfig?.triggeringEvent?.submitter;
    const retry = elt?.matches?.("form") ? () => elt.requestSubmit(by?.form === elt ? by : undefined) : elt?.matches?.("a[href]") ? () => elt.click() : null;
    const s = $("#snackbar");
    if (!retry || !s) return;
    snack(s.dataset[key], { label: s.dataset.retry, run: retry });
  }
  document.addEventListener("htmx:sendError", (e) => failed(e, "offline"));
  document.addEventListener("htmx:responseError", (e) => {
    if (e.detail.xhr.status >= 500) failed(e, "failed");
  });

  // A tapped link or sent form that takes a moment (a slow connection): a bar runs along the top
  // of the screen until the page arrives, as the app shows it is loading. A quick one shows none.
  let loading = 0;
  document.addEventListener("htmx:beforeRequest", (e) => {
    if (!e.detail.elt?.matches?.("a[href], form")) return;
    clearTimeout(loading);
    loading = setTimeout(() => document.documentElement.classList.add("loading"), 300);
  });
  document.addEventListener("htmx:afterRequest", () => {
    clearTimeout(loading);
    document.documentElement.classList.remove("loading");
  });

  // ---- money parsing, same rules as the server -------------------------------------------------
  function parseAmount(input, digits) {
    let s = String(input).trim().replace(/[\s€$£¥]/g, "");
    if (!s) return null;
    const lc = s.lastIndexOf(",");
    const ld = s.lastIndexOf(".");
    let dec = null;
    if (lc >= 0 && ld >= 0) dec = lc > ld ? "," : ".";
    else if (lc >= 0 || ld >= 0) {
      const sep = lc >= 0 ? "," : ".";
      const count = s.split(sep).length - 1;
      dec = count === 1 && s.length - s.lastIndexOf(sep) - 1 !== 3 ? sep : null;
    }
    let ip = s;
    let frac = "";
    if (dec) {
      const i = s.lastIndexOf(dec);
      ip = s.slice(0, i);
      frac = s.slice(i + 1);
    }
    ip = ip.replace(/[.,]/g, "");
    if (!/^\d*$/.test(ip) || !/^\d*$/.test(frac) || (!ip && !frac) || frac.length > digits) return null;
    return Number(ip || "0") * 10 ** digits + Number((frac + "0".repeat(digits)).slice(0, digits) || "0");
  }

  // ---- dialogs: Escape closes one, as Back does in the app ----------------------------------------
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") $(".dialog-layer .scrim")?.click();
  });

  // An open dialog, sheet or menu keeps the keyboard: Tab goes round its own controls and never to
  // the page under the scrim, as a dialog window does in the app.
  document.addEventListener("keydown", (e) => {
    const layer = e.key === "Tab" && $(".dialog-layer");
    if (!layer) return;
    const stops = $$("a[href],button,input:not([type=hidden]),select,textarea", layer).filter(
      (el) => !el.disabled && el.tabIndex >= 0 && el.checkVisibility() && !(el.type === "radio" && !el.checked && $$(`input[type=radio][name="${el.name}"]`, layer).some((r) => r.checked)),
    );
    const at = document.activeElement;
    // A menu with nothing to pick (every item off) keeps focus where it is.
    if (!stops.length) return e.preventDefault();
    const edge = e.shiftKey ? stops[0] : stops[stops.length - 1];
    if (layer.contains(at) && at !== edge) return;
    e.preventDefault();
    (e.shiftKey ? stops[stops.length - 1] : stops[0]).focus();
  });

  // A ledger tab reached with the keyboard scrolls fully into view, focus ring and all; a tap
  // leaves the row where it is, as in the app.
  document.addEventListener("focusin", (e) => {
    const tab = e.target.closest?.(".tabs .tab");
    if (tab?.matches(":focus-visible")) tab.scrollIntoView({ block: "nearest", inline: "nearest" });
  });

  // ---- copy buttons ------------------------------------------------------------------------------
  document.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-copy]");
    if (!b) return;
    e.preventDefault();
    try {
      await navigator.clipboard.writeText(b.dataset.copy);
    } catch {
      const i = document.createElement("textarea");
      i.value = b.dataset.copy;
      document.body.append(i);
      i.select();
      document.execCommand("copy");
      i.remove();
    }
    snack(b.dataset.copied);
  });

  // ---- share buttons: the system share sheet where there is one, else hidden ------------------------
  document.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-share]");
    if (!b) return;
    e.preventDefault();
    await navigator.share({ title: b.dataset.title, url: b.dataset.share }).catch(() => {});
  });

  // ---- send a message (an invite): the share sheet, or a copy where the browser has none -----------
  document.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-send]");
    if (!b) return;
    e.preventDefault();
    if (navigator.share) {
      await navigator.share({ text: b.dataset.send }).catch(() => {});
      return;
    }
    await navigator.clipboard.writeText(b.dataset.send).catch(() => {});
    snack(b.dataset.copied);
  });

  // ---- entry form ----------------------------------------------------------------------------------
  function initEntryForm(form) {
    if (!form || form.dataset.ready) return;
    form.dataset.ready = "1";
    const ledger = form.dataset.ledger;
    const ledgerCur = form.dataset.ledgerCurrency;
    const locale = form.dataset.locale === "nl" ? "nl-NL" : "en-IE";
    const cur = () => form.elements.currency.value;
    const digitsOf = (c) => new Intl.NumberFormat("en", { style: "currency", currency: c }).resolvedOptions().maximumFractionDigits;
    // Always a no-break space between the currency and the number, as the server writes amounts.
    const NUM = ["integer", "group", "decimal", "fraction", "minusSign", "plusSign"];
    const fmt = (minor, c) => {
      const parts = new Intl.NumberFormat(locale, { style: "currency", currency: c }).formatToParts(minor / 10 ** digitsOf(c));
      return parts
        .map((p, i) => {
          const n = parts[i + 1];
          const touch = n && ((p.type === "currency" && NUM.includes(n.type)) || (NUM.includes(p.type) && p.type !== "minusSign" && n.type === "currency"));
          return touch ? p.value + "\u00a0" : p.value;
        })
        .join("");
    };

    // Rate: shown when the entry currency differs; pre-filled from the ECB, still editable.
    const rateField = $(".rate-field", form);
    const rateInput = form.elements.rate;
    let rateAuto = !rateInput.value;
    rateInput.addEventListener("input", () => (rateAuto = false));
    async function updateRate() {
      const c = cur();
      const foreign = c !== ledgerCur;
      rateField.hidden = !foreign;
      for (const el of $$("[data-template]", rateField)) el.textContent = el.dataset.template.replace("{from}", c);
      if (!foreign || !rateAuto) return;
      try {
        const r = await fetch(`/l/${ledger}/rate?from=${c}&date=${form.elements.date.value}`, { headers: { accept: "application/json" } });
        rateInput.value = r.ok ? (await r.json()).rate : "";
        rateInput.dispatchEvent(new Event("input", { bubbles: true }));
        rateAuto = true;
      } catch {}
    }
    form.elements.currency.addEventListener("change", updateRate);
    form.elements.date.addEventListener("change", () => cur() !== ledgerCur && rateAuto && updateRate());
    if (cur() !== ledgerCur && !rateInput.value) updateRate();

    // What is still to divide, as the app says it under the payers and under exact amounts.
    function leftLine(el, amount, given, c) {
      if (!el) return;
      const rest = amount - given;
      el.hidden = rest === 0;
      el.textContent = (rest > 0 ? form.dataset.left : form.dataset.over).replace("{amount}", fmt(Math.abs(rest), c));
    }
    function update() {
      const c = cur();
      const d = digitsOf(c);
      const amount = parseAmount(form.elements.amount.value, d) || 0;
      // Two or more payers: a field for each of them.
      const payers = $$('input[name="payer"]', form).filter((i) => i.checked).map((i) => i.value);
      let paid = 0;
      for (const f of $$(".payer-multi [data-payer]", form)) {
        f.hidden = !payers.includes(f.dataset.payer);
        if (!f.hidden) paid += parseAmount($("input", f).value || "0", d) || 0;
      }
      leftLine($(".payer-left", form), amount, payers.length > 1 ? paid : amount, c);
      let split = 0;
      for (const row of $$(".split-rows .member-row", form))
        if ($("input[type=checkbox]", row).checked) split += parseAmount($(".split-exact", row).value || "0", d) || 0;
      leftLine($(".split-left", form), amount, split, c);
    }
    form.addEventListener("input", update);
    form.addEventListener("change", update);
    update();

    // A chosen category chip lets go when tapped again, as in the app.
    let was = null;
    form.addEventListener("pointerdown", (e) => {
      const chip = e.target.closest(".category-chips label");
      was = chip && $("input", chip).checked ? $("input", chip) : null;
    });
    form.addEventListener("click", (e) => {
      const input = e.target.closest('input[name="category"]');
      if (input && input === was) {
        input.checked = false;
        was = null;
      }
    });

    // Photo: scaled to 1600 px and re-encoded as JPEG (which drops EXIF and GPS), then uploaded.
    const photoField = form.elements.photo;
    const photoRow = $(".photo-row", form);
    const photoButtons = $(".photo-buttons", form);
    const showPhoto = (src) => {
      $(".photo-preview", form).innerHTML = "";
      if (src) {
        const img = document.createElement("img");
        img.src = src;
        $(".photo-preview", form).append(img);
      }
      if (photoRow) photoRow.hidden = !src;
      if (photoButtons) photoButtons.hidden = !!src;
    };
    for (const photoInput of $$(".photo-input", form))
      photoInput.addEventListener("change", async () => {
        const file = photoInput.files?.[0];
        if (!file) return;
        const save = form.querySelector("button[type=submit]");
        save.disabled = true;
        try {
          const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
          const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
          const canvas = document.createElement("canvas");
          canvas.width = Math.round(bmp.width * scale);
          canvas.height = Math.round(bmp.height * scale);
          canvas.getContext("2d").drawImage(bmp, 0, 0, canvas.width, canvas.height);
          const blob = await new Promise((r) => canvas.toBlob(r, "image/jpeg", 0.8));
          const id = crypto.randomUUID();
          const res = await fetch(`/api/photos/${id}?ledger=${ledger}`, { method: "PUT", body: blob, headers: { "content-type": "image/jpeg" } });
          if (!res.ok) throw new Error(String(res.status));
          photoField.value = id;
          showPhoto(URL.createObjectURL(blob));
        } catch {
          snack(form.dataset.photoFailed);
        } finally {
          save.disabled = false;
          photoInput.value = "";
        }
      });
    $(".photo-remove", form)?.addEventListener("click", () => {
      photoField.value = "";
      showPhoto(null);
    });
  }

  // ---- dialogs over a form being filled in -----------------------------------------------------------
  // The entry form and the new-ledger page open their dialogs (the currency picker, a new category)
  // in place, so nothing typed is lost: the dialog's page is fetched and its dialog shown here, and
  // the address follows. Without script they are links and forms like any other dialog.
  const formPage = () => $("#entry-form, #new-form");

  function closeDialog(layer, to) {
    const href = to ?? $(".scrim", layer)?.getAttribute("href");
    layer.remove();
    if (href) history.replaceState(history.state, "", href);
  }

  async function openDialog(href) {
    const res = await fetch(href).catch(() => null);
    if (!res?.ok) return (location.href = href);
    const doc = new DOMParser().parseFromString(await res.text(), "text/html");
    const layer = doc.querySelector(".dialog-layer");
    if (!layer) return;
    $(".dialog-layer")?.remove();
    document.body.append(document.importNode(layer, true));
    history.replaceState(history.state, "", href);
    focusDialog();
  }

  /** Sets the form's currency to `code`, as the app's picker does. */
  function pickCurrency(form, code) {
    form.elements.currency.value = code;
    const pill = $(".currency-pill", form);
    if (pill) {
      $(".currency-code", pill).textContent = code;
      pill.href = pill.href.replace(/([?&]currency=)[A-Z]{3}/, `$1${code}`);
    }
    form.elements.currency.dispatchEvent(new Event("change", { bubbles: true }));
  }

  // Capturing, so a boosted link never sees these clicks.
  document.addEventListener(
    "click",
    (e) => {
      const form = formPage();
      const a = e.target.closest("a[href]");
      if (!form || !a || e.defaultPrevented || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const layer = a.closest(".dialog-layer");
      const opens = !layer && form.contains(a) && new URL(a.href).searchParams.has("dialog");
      if (!opens && !layer) return;
      e.preventDefault();
      e.stopPropagation();
      if (opens) return openDialog(a.getAttribute("href"));
      if (a.dataset.pick) pickCurrency(form, a.dataset.pick);
      closeDialog(layer, a.dataset.pick ? a.getAttribute("href") : null);
    },
    true,
  );

  // A new category posts as the dialog's form says; the form here then takes the page's new chips.
  document.addEventListener(
    "submit",
    async (e) => {
      const form = formPage();
      const dialogForm = e.target.closest(".dialog-layer form");
      if (!form || !dialogForm || dialogForm.method !== "post") return;
      e.preventDefault();
      e.stopPropagation();
      const layer = dialogForm.closest(".dialog-layer");
      const res = await fetch(dialogForm.action, { method: "POST", body: new FormData(dialogForm) }).catch(() => null);
      const chips = res?.ok && new DOMParser().parseFromString(await res.text(), "text/html").querySelector(".category-chips");
      const here = $(".category-chips", form);
      if (chips && here) {
        const chosen = $('input[name="category"]:checked', here)?.value;
        here.replaceWith(document.importNode(chips, true));
        const again = chosen && $(`.category-chips input[value="${CSS.escape(chosen)}"]`, form);
        if (again) again.checked = true;
      }
      closeDialog(layer);
    },
    true,
  );

  // Pick currency's search filters the list as you type.
  document.addEventListener("input", (e) => {
    if (!e.target.matches(".currency-search input[name=q]")) return;
    const q = e.target.value.trim().toLowerCase();
    for (const o of $$(".currency-option")) o.hidden = !!q && !o.dataset.search.includes(q);
  });
  document.addEventListener("submit", (e) => {
    if (e.target.matches(".currency-search")) e.preventDefault();
  });

  // Asking to pay back: the warning shows while the open requests and this one ask for more than
  // the debt, as the app's dialog does as you type. The server takes the request either way.
  document.addEventListener("input", (e) => {
    const input = e.target.closest("input[data-pay-amount]");
    if (!input) return;
    const over = $("[data-pay-over]");
    if (!over) return;
    const amount = parseAmount(input.value, Number(input.dataset.digits));
    over.hidden = !(amount !== null && Number(input.dataset.requested) + amount > Number(input.dataset.owed));
  });

  // The new-ledger page's kind switches in place; the address names it, as a link to it would.
  document.addEventListener("change", (e) => {
    if (!e.target.matches('#new-form input[name="kind"]')) return;
    const u = new URL(location.href);
    u.searchParams.set("kind", e.target.value);
    history.replaceState(history.state, "", u.pathname + u.search);
    const pill = $("#new-form .currency-pill");
    if (pill) {
      const p = new URL(pill.href);
      p.searchParams.set("kind", e.target.value);
      pill.href = p.pathname + p.search;
    }
  });

  // The entry form's title follows its kind, as the app's does: "New expense", "New loan".
  document.addEventListener("change", (e) => {
    if (!e.target.matches('#entry-form input[name="kind"]')) return;
    const title = JSON.parse(e.target.form.dataset.titles || "{}")[e.target.value];
    const h = $(".top-title");
    if (!title || !h) return;
    document.title = document.title.replace(h.textContent, title);
    h.textContent = title;
  });

  // The app's DateField writes the picked date as it writes dates elsewhere: "Nov 28, 2026".
  document.addEventListener("change", (e) => {
    const input = e.target.closest("label.date-field > input");
    if (!input) return;
    const label = input.parentElement;
    const lang = document.documentElement.lang === "nl" ? "nl-NL" : "en-US";
    const v = input.value;
    label.classList.toggle("empty", !v);
    $(".date-text", label).textContent = v
      ? new Date(v + "T12:00:00").toLocaleDateString(lang, { day: "numeric", month: "short", year: "numeric" })
      : "";
  });

  // ---- notifications (Web Push) --------------------------------------------------------------------
  async function initPush() {
    const card = $("#push-card");
    if (!card || card.dataset.ready) return;
    card.dataset.ready = "1";
    const btn = $("#push-toggle");
    const status = $("#push-status");
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
      status.textContent = card.dataset.unsupported;
      return;
    }
    const reg = await navigator.serviceWorker.register("/sw.js");
    const send = async (sub) => {
      const r = await fetch("/api/push/subscribe", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(sub) });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).message || r.status);
    };
    const render = async () => {
      let sub = await reg.pushManager.getSubscription();
      // The server is what sends notifications, so it must have the subscription this browser
      // holds; it drops one the push service refused. Send it again, or show it as off.
      if (sub) {
        const r = await fetch("/api/push/subscribe", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(sub) }).catch(() => null);
        // Offline (no answer) keeps it as it is; a refusal turns it off here too.
        if (r && !r.ok) {
          await sub.unsubscribe().catch(() => {});
          sub = null;
        }
      }
      btn.hidden = false;
      if (Notification.permission === "denied") {
        btn.hidden = true;
        status.textContent = card.dataset.blocked;
      } else {
        card.dataset.state = sub ? "on" : "off";
        btn.textContent = sub ? card.dataset.off : card.dataset.on;
        status.textContent = sub ? card.dataset.enabled : card.dataset.help;
      }
    };
    btn.addEventListener("click", async () => {
      btn.disabled = true;
      try {
        const sub = await reg.pushManager.getSubscription();
        if (sub) {
          await fetch("/api/push/unsubscribe", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ endpoint: sub.endpoint }) });
          await sub.unsubscribe();
        } else {
          const perm = await Notification.requestPermission();
          if (perm === "granted") {
            const { key } = await (await fetch("/api/push/key")).json();
            const raw = Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/")), (ch) => ch.charCodeAt(0));
            const s = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw });
            try {
              await send(s);
            } catch (err) {
              await s.unsubscribe().catch(() => {});
              throw err;
            }
          }
        }
      } catch {
        snack(card.dataset.failed);
      }
      btn.disabled = false;
      render();
    });
    render();
  }

  // ---- accent colour on Me: preview the choice live by swapping the accent stylesheet -------------
  function previewAccent(hex) {
    let link = $("#accent-css");
    if (!/^[0-9a-f]{6}$/.test(hex)) {
      link?.remove();
      return;
    }
    if (!link) {
      link = document.createElement("link");
      link.rel = "stylesheet";
      link.id = "accent-css";
      $("#tokens-css").after(link);
    }
    link.href = `/theme/${hex}.css`;
  }

  function initAccent() {
    const form = $(".accent-form");
    if (form && !form.dataset.ready) {
      form.dataset.ready = "1";
      // A pick saves right away, as in the app; the save button is only for pages without script.
      form.addEventListener("change", () => {
        previewAccent(($('input[name="accent"]:checked', form)?.value ?? "").toLowerCase());
        form.requestSubmit();
      });
    }
    // Any colour: hue, saturation and brightness sliders and the hex field follow each other.
    const pick = $(".colour-pick");
    if (!pick || pick.dataset.ready) return;
    pick.dataset.ready = "1";
    const hexInput = pick.elements.custom;
    const slider = (k) => $(`[data-hsv="${k}"]`, pick);
    const preview = $(".colour-dialog .colour-preview");
    const show = (hex) => preview?.style.setProperty("--pick", "#" + hex);
    const toHex = (h, s, v) => {
      const f = (n) => {
        const k = (n + h / 60) % 6;
        return Math.round(255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1))));
      };
      return [f(5), f(3), f(1)].map((x) => x.toString(16).padStart(2, "0")).join("");
    };
    // How far along its track a slider is, for the track's two colours (CSS --p).
    const fill = (el) => el.style.setProperty("--p", (el.value / el.max).toFixed(4));
    const fromSliders = () => {
      const hex = toHex(+slider("h").value, +slider("s").value / 100, +slider("v").value / 100);
      hexInput.value = hex;
      show(hex);
    };
    // Six digits typed: the sliders move to that colour, as the app's do.
    const toHsv = (hex) => {
      const n = parseInt(hex, 16);
      const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((x) => x / 255);
      const max = Math.max(r, g, b);
      const d = max - Math.min(r, g, b);
      let h = 0;
      if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
      return { h: Math.round((h * 60 + 360) % 360), s: Math.round(max ? (d / max) * 100 : 0), v: Math.round(max * 100) };
    };
    for (const k of ["h", "s", "v"])
      slider(k)?.addEventListener("input", (e) => {
        fill(e.target);
        fromSliders();
      });
    hexInput.addEventListener("input", () => {
      const hex = hexInput.value.replace("#", "").toLowerCase();
      if (!/^[0-9a-f]{6}$/.test(hex)) return;
      show(hex);
      const hsv = toHsv(hex);
      for (const k of ["h", "s", "v"]) {
        const el = slider(k);
        if (!el) continue;
        el.value = hsv[k];
        fill(el);
      }
    });
  }

  // ---- live updates over SSE -------------------------------------------------------------------------
  let source = null;
  function initLive() {
    if (source || document.body.dataset.signedIn !== "1" || !("EventSource" in window)) return;
    source = new EventSource("/api/stream");
    source.addEventListener("ledger", (e) => {
      const { ledger, deleted } = JSON.parse(e.data);
      const main = $("#main");
      if (!main) return;
      const here = main.dataset.ledger;
      const onHome = location.pathname === "/";
      if (here !== ledger && !onHome) return;
      // This page's own request is on its way (often the change this event is about): what it
      // leads to is newer than a reload of the address it left.
      if ($(".htmx-request")) return;
      // A ledger everyone agreed to delete is gone: its page goes home.
      if (deleted && here === ledger) return location.assign("/");
      // Leave pages with a form or a dialog being filled in alone.
      if ($("#entry-form") || $(".dialog-layer") || document.activeElement?.matches("input, textarea, select")) return;
      // The whole page, as a boosted link swaps it: the top bar's title, the FAB and the tab title
      // change with the ledger too.
      if (!window.htmx) return;
      refreshing = true;
      htmx.ajax("GET", location.pathname + location.search, { target: "body", swap: "innerHTML" }).finally(() => (refreshing = false));
    });
  }
  // A ledger deleted between the event and the reload: the page goes home all the same.
  let refreshing = false;
  document.addEventListener("htmx:responseError", (e) => {
    if (refreshing && e.detail.xhr.status === 404 && $("#main")?.dataset.ledger) location.assign("/");
  });

  // ---- the page's head follows the account -----------------------------------------------------------
  // A boosted link or a live refresh swaps the body only, and the head holds what the account
  // chose too: the language (html lang) and the colour (the accent sheet, the theme-color bar).
  // Take them from the page the server sent, so a change made elsewhere shows on the next page.
  function syncHead(doc) {
    const lang = doc.documentElement.getAttribute("lang");
    if (lang) document.documentElement.setAttribute("lang", lang);
    const next = doc.getElementById("accent-css");
    let link = $("#accent-css");
    if (!next) link?.remove();
    else {
      if (!link) {
        link = document.createElement("link");
        link.rel = "stylesheet";
        link.id = "accent-css";
        $("#tokens-css").after(link);
      }
      if (link.getAttribute("href") !== next.getAttribute("href")) link.setAttribute("href", next.getAttribute("href"));
    }
    for (const m of doc.querySelectorAll('meta[name="theme-color"]')) {
      const here = $(`meta[name="theme-color"][media="${m.getAttribute("media")}"]`);
      if (here) here.setAttribute("content", m.getAttribute("content"));
    }
  }
  document.addEventListener("htmx:beforeSwap", (e) => {
    const d = e.detail;
    if (!d.boosted && d.target !== document.body) return;
    const html = d.serverResponse;
    if (typeof html !== "string" || !/<html[\s>]/i.test(html)) return;
    syncHead(new DOMParser().parseFromString(html, "text/html"));
  });

  // Back and forward show what the server has now: htmx keeps no page copies (htmx-config in the
  // head), and a page the browser kept in its back-forward cache loads again.
  addEventListener("pageshow", (e) => {
    if (e.persisted) location.reload();
  });

  // ---- the app's scroll behaviours: the home bar folds its large title, the FAB folds to its icon --
  let lastY = scrollY;
  function onScroll() {
    const y = scrollY;
    const bar = $(".top-bar.large");
    const big = $(".top-big");
    if (bar && big) {
      // How far the large title has folded away, 0 to 1, as the app's collapsedFraction.
      const f = Math.min(1, Math.max(0, y / Math.max(1, big.offsetHeight)));
      document.documentElement.style.setProperty("--fold", f.toFixed(3));
      bar.classList.toggle("collapsed", f >= 1);
    }
    const fab = $(".fab");
    if (fab) {
      if (y > lastY + 2) fab.classList.add("folded");
      else if (y < lastY - 2) fab.classList.remove("folded");
    }
    lastY = y;
  }
  addEventListener("scroll", onScroll, { passive: true });

  // A receipt photo at one image pixel per screen pixel, as the app draws it, until it fills the width.
  function sizePhotos() {
    for (const img of $$(".photo img")) {
      const fit = () => {
        img.style.width = Math.min(img.parentElement.clientWidth, img.naturalWidth / devicePixelRatio) + "px";
      };
      if (img.complete) fit();
      else img.addEventListener("load", fit, { once: true });
    }
  }

  // Texts that shrink to fit their box instead of losing their end, with a large font too, as the
  // app's auto-sized texts: big amounts down to 20 px on a hero and 12 px on a person card, and a
  // segmented button's label down to 10 px ("Terugbetaling"), after a second line for two words.
  const FITS = [
    [".hero-amount, .stats-total .stat-amount", 20],
    [".person-amount", 12],
    [".seg > span", 10],
  ];
  function fitTexts() {
    for (const [sel, min] of FITS)
      for (const el of $$(sel)) {
        el.style.fontSize = "";
        let size = parseFloat(getComputedStyle(el).fontSize);
        const over = () => el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight;
        while (size > min && over()) el.style.fontSize = `${(size = Math.max(min, size - 1))}px`;
      }
  }

  // The chosen ledger tab fully in view, with part of its neighbour so the row shows there is
  // more, without moving the page. Where the app's row stops: 80 px from the left edge, 48 px from
  // the right one (its 64 dp margin, counted inside the row's 16 dp padding).
  function showTab() {
    const row = $(".tabs");
    const tab = row && $(".tab.active", row);
    if (!tab) return;
    // .tabs is sticky, so it is the tab's offset parent.
    const left = tab.offsetLeft;
    const right = left + tab.offsetWidth;
    if (left - 80 < row.scrollLeft) row.scrollLeft = left - 80;
    else if (right + 48 > row.scrollLeft + row.clientWidth) row.scrollLeft = right + 48 - row.clientWidth;
  }

  // A row's overflow menu opens at its ⋮ button, as the app's DropdownMenu: its end lines up with
  // the button's, it hangs below the button, or above it when it would run past the bottom.
  function placeMenu() {
    const menu = $(".dropdown[data-anchor]");
    const button = menu && document.getElementById(menu.dataset.anchor);
    if (!button) return;
    button.scrollIntoView({ block: "nearest" });
    // The button's 40 px face inside its 48 px touch target.
    const r = button.getBoundingClientRect();
    const top = r.top + 4;
    const bottom = r.bottom - 4;
    const below = bottom + menu.offsetHeight <= innerHeight;
    menu.style.right = `${document.documentElement.clientWidth - r.right + 4}px`;
    menu.style.top = `${below ? bottom : top - menu.offsetHeight}px`;
    menu.style.transformOrigin = below ? "top right" : "bottom right";
    menu.classList.add("placed");
  }

  // A dialog's field has focus with its text selected, so typing replaces it, as in the app.
  function focusDialog() {
    const field = $(".dialog [autofocus]");
    if (!field || document.activeElement === field) return;
    field.focus();
    field.select?.();
  }

  // Forms that apply as soon as a field changes, as the app's pickers do.
  function initAutoSubmit() {
    for (const form of $$("form[data-autosubmit]")) {
      if (form.dataset.ready) continue;
      form.dataset.ready = "1";
      form.addEventListener("change", () => form.requestSubmit());
    }
  }

  // A list row of three lines or more puts its leading and trailing parts at the top, as the app's
  // ListItem does; one or two lines keep them centred. CSS can't count lines, so this marks them.
  function markThreeLine() {
    for (const row of $$(".list-item.seg-row")) {
      const main = $(".li-main", row);
      if (main) row.classList.toggle("three", main.offsetHeight > 50);
    }
  }
  addEventListener("resize", markThreeLine);
  addEventListener("resize", fitTexts);

  // A field with its own Save button (an admin's name and email fields): Save stays off until the
  // field differs from what the server has, as in the app.
  function initChanged() {
    for (const form of $$("form[data-changed]")) {
      const input = $("input:not([type=hidden])", form);
      const button = $("button[type=submit]", form);
      if (!input || !button) continue;
      const sync = () => {
        const v = input.value.trim();
        button.disabled = v === form.dataset.changed || (input.required && !v);
      };
      if (!form.dataset.ready) {
        form.dataset.ready = "1";
        input.addEventListener("input", sync);
      }
      sync();
    }
  }

  // Outlined fields drop their label inside while empty; CSS sees that through :placeholder-shown.
  function initFields() {
    for (const el of $$("label.field > input, label.field > textarea")) if (!el.placeholder) el.placeholder = " ";
  }

  function init() {
    initFields();
    initEntryForm($("#entry-form"));
    initPush();
    initAccent();
    initAutoSubmit();
    initChanged();
    showTab();
    placeMenu();
    focusDialog();
    sizePhotos();
    markThreeLine();
    fitTexts();
    document.fonts?.ready.then(fitTexts);
    lastY = scrollY;
    onScroll();
    initLive();
    // Share buttons only where the browser has a share sheet; the link has Copy next to it.
    if (!navigator.share) for (const b of $$("[data-share]")) b.hidden = true;
    if (document.body.dataset.signedIn === "1" && "serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
  }

  document.addEventListener("DOMContentLoaded", init);
  document.addEventListener("htmx:load", init);
})();
