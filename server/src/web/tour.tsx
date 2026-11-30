/** @jsxImportSource hono/jsx */
// The first-run tour, a copy of the app's TourScreen: four screens on groups, adding an expense,
// balances and paying back. Each screen has an address (/tour?step=2); Next is a link, Skip and
// Get started post. The first time, they set the account's tour_seen and lead home; a replay from
// the profile (from=me) changes nothing and leads back there.

import { Icon, icons, Page } from "./layout";
import { base, tr, type WebCtx } from "./routes";
import { type ShapeName, shapeClass } from "./shapes";

/** One screen: its picture (an icon on a shape in a tone) and its words (`tour.<key>`). */
const STEPS: { key: string; icon: string; shape: ShapeName; tone: string }[] = [
  { key: "groups", icon: icons.groups, shape: "cookie12Sided", tone: "primary" },
  { key: "add", icon: icons.receiptLong, shape: "sunny", tone: "tertiary" },
  { key: "balances", icon: icons.accountBalanceWallet, shape: "cookie9Sided", tone: "secondary" },
  { key: "pay", icon: icons.payments, shape: "clover8Leaf", tone: "primary" },
];

export function tourPage(c: WebCtx) {
  const t = tr(c);
  const replay = c.req.query("from") === "me";
  const n = Math.min(STEPS.length, Math.max(1, Math.trunc(Number(c.req.query("step") ?? 1)) || 1));
  const step = STEPS[n - 1];
  const last = n === STEPS.length;
  // Skip and Get started end it the same way.
  const end = (label: string, cls: string, id: string) => (
    <form method="post" action="/tour" class="tour-end">
      {replay && <input type="hidden" name="from" value="me" />}
      <button class={cls} type="submit" id={id}>
        {label}
      </button>
    </form>
  );
  return c.html(
    <Page {...base(c)} title={t("tour.replay")} nav={null} bare>
      <section class="tour" id="tour" data-step={String(n)}>
        {/* Skip stays in the same place on every screen but the last, where Get started ends it. */}
        <div class="tour-top">{!last && end(t("tour.skip"), "btn text", "tour-skip")}</div>
        <div class="tour-page" id={`tour-page-${n - 1}`}>
          <span class="tour-art" aria-hidden="true">
            <span class="tour-clover sh-clover4leaf"></span>
            <span class="tour-sun sh-sunny"></span>
            <span class="tour-dot"></span>
            <span class={`tour-badge ${shapeClass(step.shape)} tone-${step.tone}`}>
              <Icon d={step.icon} size={64} />
            </span>
          </span>
          <h1 class="tour-title">{t(`tour.${step.key}.title`)}</h1>
          <p class="tour-text">{t(`tour.${step.key}`)}</p>
        </div>
        <div class="tour-dots" role="img" aria-label={t("tour.step", { n, total: STEPS.length })} id="tour-dots">
          {STEPS.map((_, i) => (
            <span class={i === n - 1 ? "tour-dot-i on" : "tour-dot-i"}></span>
          ))}
        </div>
        {last ? (
          end(t("tour.done"), "btn filled wide tour-btn", "tour-done")
        ) : (
          <a class="btn filled wide tour-btn" id="tour-next" href={`/tour?step=${n + 1}${replay ? "&from=me" : ""}`}>
            {t("tour.next")}
          </a>
        )}
      </section>
    </Page>,
  );
}
