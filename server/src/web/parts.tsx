/** @jsxImportSource hono/jsx */
// More of the app's building blocks (components/Expressive.kt and Common.kt) for the profile and
// admin pages: icon badges, setting rows, action rows, tag pills, avatar stacks, form cards and
// switches. A list of rows is a `.list`, as on home; each row here is one of its children.

import type { Child } from "hono/jsx";
import { Avatar, Badge, Icon } from "./layout";
import type { ShapeName } from "./shapes";

/** The app's IconBadge: an icon on a 44 px cookie, secondary container unless told otherwise. */
export function IconBadge({ icon, shape = "cookie4Sided", tone = "secondary", size = 44 }: { icon: string; shape?: ShapeName; tone?: string; size?: 40 | 44 | 48 | 56 | 64 }) {
  return (
    <Badge shape={shape} tone={tone} size={size}>
      <Icon d={icon} size={Math.round(size / 2)} />
    </Badge>
  );
}

/**
 * A row of a segmented list: something at the start, a title over a supporting line, something
 * at the end. With `href` it is a link, with `button` a submit button of the form it names. With
 * `link` the whole row leads there while its end keeps buttons of its own (a link can't hold one).
 */
export function Row(p: {
  lead?: Child;
  title: Child;
  sub?: Child;
  end?: Child;
  href?: string;
  button?: { form?: string; name?: string; value?: string };
  link?: { href: string; label: string };
  class?: string;
  id?: string;
  wrap?: boolean;
}) {
  const cls = `list-item seg-row${p.class ? " " + p.class : ""}`;
  const inner = (
    <>
      {p.link && <a class="row-link" href={p.link.href} aria-label={p.link.label}></a>}
      {p.lead}
      <span class="li-main">
        <span class={p.wrap ? "li-title wrap" : "li-title"}>{p.title}</span>
        {p.sub !== undefined && <span class="li-sub wrap">{p.sub}</span>}
      </span>
      {p.end}
    </>
  );
  if (p.href)
    return (
      <a class={cls} href={p.href} id={p.id}>
        {inner}
      </a>
    );
  if (p.button)
    return (
      <button class={cls} type="submit" form={p.button.form} name={p.button.name} value={p.button.value} id={p.id}>
        {inner}
      </button>
    );
  return (
    <div class={cls} id={p.id}>
      {inner}
    </div>
  );
}

/** The app's ActionRow: one row on its own, a primary cookie with the icon, a bold title. */
export function ActionRow({ icon, title, href, form, id }: { icon: string; title: string; href?: string; form?: string; id?: string }) {
  return (
    <div class="list action-row" id={id}>
      <Row lead={<IconBadge icon={icon} shape="cookie6Sided" tone="primary" />} title={title} href={href} button={form ? { form } : undefined} />
    </div>
  );
}

/** The app's TagPill: a small pill of text in a tone. */
export function TagPill({ tone = "secondary", children }: { tone?: string; children?: Child }) {
  return <span class={`tag-pill tone-${tone}`}>{children}</span>;
}

/** The app's AvatarStack: overlapping avatars in rings, with +N for the rest. */
export function AvatarStack({ people, size = 30, max = 3, ring }: { people: { id: string; name: string }[]; size?: 30 | 36; max?: number; ring?: string }) {
  const shown = people.slice(0, max);
  const more = people.length - shown.length;
  return (
    <span class={`avatar-stack s-${size}${ring ? " ring-" + ring : ""}`} aria-hidden="true">
      {shown.map((p) => (
        <span class="stack-ring">
          <Avatar name={p.name} id={p.id} size={size === 36 ? 32 : 26} />
        </span>
      ))}
      {more > 0 && <span class="stack-ring stack-more">+{more}</span>}
    </span>
  );
}

/** The app's FormCard: a 28 px card on surface container, with an optional small title. */
export function FormCard({ title, children, class: cls }: { title?: string; children?: Child; class?: string }) {
  return (
    <div class={`card form-card${cls ? " " + cls : ""}`}>
      {title && <h3 class="card-title">{title}</h3>}
      {children}
    </div>
  );
}

/**
 * The app's Switch at the end of a row. On a website it is a button that posts the new state
 * (or opens the dialog that asks first): `href` for a link, else a submit button of `form`.
 */
export function Switch({ on, href, form, label }: { on: boolean; href?: string; form?: string; label: string }) {
  const body = (
    <span class="switch-track" aria-hidden="true">
      <span class="switch-thumb"></span>
    </span>
  );
  if (href)
    return (
      <a class="switch-btn" href={href} role="switch" aria-checked={on ? "true" : "false"} aria-label={label}>
        {body}
      </a>
    );
  return (
    <button class="switch-btn" type="submit" form={form} role="switch" aria-checked={on ? "true" : "false"} aria-label={label}>
      {body}
    </button>
  );
}
