// SplitIter website behaviour: copy buttons, the entry form, photos, live updates, notifications.
// Everything works without this file; it makes the forms friendlier and pages live.
"use strict";

document.documentElement.classList.add("js");

(() => {
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

  function snack(text) {
    const s = $("#snackbar");
    if (!s) return;
    s.textContent = text;
    s.classList.add("show");
    clearTimeout(snack.t);
    snack.t = setTimeout(() => s.classList.remove("show"), 2500);
  }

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

  function allocate(total, weights) {
    const sum = weights.reduce((a, b) => a + b, 0);
    if (sum <= 0) return weights.map(() => 0);
    const out = weights.map((w) => Math.floor((total * w) / sum));
    let left = total - out.reduce((a, b) => a + b, 0);
    const rem = weights.map((w, i) => ({ i, r: (total * w) % sum })).sort((a, b) => b.r - a.r || a.i - b.i);
    for (let k = 0; left > 0; k++, left--) out[rem[k % rem.length].i]++;
    return out;
  }

  // ---- buttons that ask first, as the app's confirm dialogs ----------------------------------------
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-confirm]");
    if (b && !confirm(b.dataset.confirm)) e.preventDefault();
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
    snack(b.dataset.copied || "Copied");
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
    const fmt = (minor, c) =>
      new Intl.NumberFormat(locale, { style: "currency", currency: c }).format(minor / 10 ** digitsOf(c));

    // Rate: shown when the entry currency differs; pre-filled from the ECB, still editable.
    const rateField = $(".rate-field", form);
    const rateInput = form.elements.rate;
    const rateNote = $(".rate-note", form);
    const rateLabel = $(".rate-label", form);
    let rateAuto = !rateInput.value;
    rateInput.addEventListener("input", () => (rateAuto = false));
    async function updateRate() {
      const c = cur();
      const foreign = c !== ledgerCur;
      rateField.hidden = !foreign;
      rateInput.required = foreign;
      if (rateLabel) rateLabel.textContent = rateLabel.dataset.template.replace("{from}", c);
      if (!foreign || !rateAuto) return;
      try {
        const r = await fetch(`/l/${ledger}/rate?from=${c}&date=${form.elements.date.value}`, { headers: { accept: "application/json" } });
        if (r.ok) {
          const j = await r.json();
          rateInput.value = j.rate;
          rateNote.textContent = form.dataset.rateEcb.replace("{date}", j.date);
        } else {
          rateInput.value = "";
          rateNote.textContent = form.dataset.rateNone;
        }
      } catch {}
      preview();
    }
    form.elements.currency.addEventListener("change", updateRate);
    form.elements.date.addEventListener("change", () => cur() !== ledgerCur && rateAuto && updateRate());
    if (cur() !== ledgerCur && !rateInput.value) updateRate();

    // Split preview: what each person's share is, and what is left for exact amounts.
    function preview() {
      const c = cur();
      const d = digitsOf(c);
      const amount = parseAmount(form.elements.amount.value, d) || 0;
      const mode = form.elements.split_mode?.value || "equal";
      const rows = $$(".split-rows .member-row", form);
      const weights = rows.map((row) => {
        const on = $("input[type=checkbox]", row).checked;
        if (!on) return 0;
        if (mode === "shares") return Math.max(0, parseInt($(".split-shares", row).value || "0", 10) || 0);
        if (mode === "exact") return parseAmount($(".split-exact", row).value || "0", d) || 0;
        return 1;
      });
      const shares = mode === "exact" ? weights : allocate(amount, weights);
      rows.forEach((row, i) => {
        const out = $(".split-preview", row);
        out.textContent = mode !== "exact" && weights[i] > 0 && amount > 0 ? fmt(shares[i], c) : "";
      });
      const left = $(".split-left", form);
      if (left) {
        const rest = amount - weights.reduce((a, b) => a + b, 0);
        left.textContent = form.dataset.left.replace("{amount}", fmt(rest, c));
        left.classList.toggle("neg", rest !== 0);
      }
    }
    form.addEventListener("input", preview);
    form.addEventListener("change", preview);
    preview();

    // A new category.
    const cat = form.elements.category;
    const newCat = $(".new-category", form);
    if (cat && newCat) {
      const sync = () => (newCat.hidden = cat.value !== "__new");
      cat.addEventListener("change", sync);
      sync();
    }

    // Photo: scaled to 1600 px and re-encoded as JPEG (which drops EXIF and GPS), then uploaded.
    const photoInput = $(".photo-input", form);
    const photoField = form.elements.photo;
    const photoPreview = $(".photo-preview", form);
    const photoRemove = $(".photo-remove", form);
    photoInput?.addEventListener("change", async () => {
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
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).message || res.status);
        photoField.value = id;
        photoPreview.innerHTML = "";
        const img = document.createElement("img");
        img.src = URL.createObjectURL(blob);
        photoPreview.append(img);
        photoRemove.hidden = false;
      } catch (err) {
        snack(String(err.message || err));
      } finally {
        save.disabled = false;
        photoInput.value = "";
      }
    });
    photoRemove?.addEventListener("click", () => {
      photoField.value = "";
      photoPreview.innerHTML = "";
      photoRemove.hidden = true;
    });

    // Multiple payers: start with the full amount on the first payer.
    form.elements.multi?.addEventListener("change", () => {
      if (!form.elements.multi.checked) return;
      const inputs = $$(".payer-multi input", form);
      if (inputs.every((i) => !i.value)) {
        const chosen = form.elements.payer?.value;
        const target = inputs.find((i) => i.name === `pay_${chosen}`) || inputs[0];
        if (target) target.value = form.elements.amount.value;
      }
    });
  }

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
    const render = async () => {
      const sub = await reg.pushManager.getSubscription();
      btn.hidden = false;
      if (Notification.permission === "denied") {
        btn.hidden = true;
        status.textContent = card.dataset.blocked;
      } else {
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
            await fetch("/api/push/subscribe", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(s) });
          }
        }
      } catch (err) {
        snack(String(err.message || err));
      }
      btn.disabled = false;
      render();
    });
    render();
  }

  // ---- accent colour on Me: preview the choice live by swapping the accent stylesheet -------------
  function initAccent() {
    const form = $(".accent-form");
    if (!form || form.dataset.ready) return;
    form.dataset.ready = "1";
    const custom = form.elements.custom;
    const customRadio = $('input[name="accent"][value="custom"]', form);
    let timer = 0;
    const apply = () => {
      const pick = $('input[name="accent"]:checked', form)?.value ?? "";
      // A preset wins over an earlier move of the picker (the server reads a moved picker as a pick).
      if (pick !== "custom") form.elements.custom_was.value = custom.value;
      const hex = (pick === "custom" ? custom.value : pick).replace("#", "").toLowerCase();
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
    };
    // A pick saves right away, as in the app; the save button is only for pages without script.
    form.addEventListener("change", () => {
      apply();
      form.requestSubmit();
    });
    custom.addEventListener("input", () => {
      customRadio.checked = true;
      clearTimeout(timer);
      timer = setTimeout(apply, 120);
    });
  }

  // ---- live updates over SSE -------------------------------------------------------------------------
  let source = null;
  function initLive() {
    if (source || document.body.dataset.signedIn !== "1" || !("EventSource" in window)) return;
    source = new EventSource("/api/stream");
    source.addEventListener("ledger", (e) => {
      const { ledger } = JSON.parse(e.data);
      const main = $("#main");
      if (!main) return;
      const here = main.dataset.ledger;
      const onHome = location.pathname === "/";
      if (here !== ledger && !onHome) return;
      // Leave pages with a form being filled in alone.
      if ($("#entry-form") || document.activeElement?.matches("input, textarea, select")) return;
      // The whole page, as a boosted link swaps it: the top bar's title, the FAB and the tab title
      // change with the ledger too.
      if (window.htmx) htmx.ajax("GET", location.pathname + location.search, { target: "body", swap: "innerHTML" });
    });
  }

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

  // The chosen ledger tab in view when it is out of sight, without moving the page. A tab that
  // shows in part stays as it is, as in the app, where it was tapped there.
  function showTab() {
    const row = $(".tabs");
    const tab = row && $(".tab.active", row);
    if (!tab) return;
    // .tabs is sticky, so it is the tab's offset parent.
    const left = tab.offsetLeft;
    if (left >= row.scrollLeft + row.clientWidth) row.scrollLeft = left + tab.offsetWidth + 16 - row.clientWidth;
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
    showTab();
    sizePhotos();
    lastY = scrollY;
    onScroll();
    initLive();
    if (document.body.dataset.signedIn === "1" && "serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
  }

  document.addEventListener("DOMContentLoaded", init);
  document.addEventListener("htmx:load", init);
})();
