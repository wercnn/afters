// The one place buttons get their look. Every button and button-styled link comes from here (docs/design.md, "Buttons").
// `className` is for layout only (width, flex, margin, self-alignment, order); the look comes from `kind`.
import Link from "next/link";
import type { ComponentProps } from "react";

const KINDS = {
  // The one main action on a screen: red, 48 px high.
  main: "btn btn-primary",
  // A second action next to or under the main one: outlined.
  secondary: "btn btn-secondary",
  // A plain-text action in a form flow (sign-in steps): same size as a button, no fill.
  quiet: "btn min-h-11 text-[17px] font-medium",
  // An underlined text action: Sign out, Go home.
  text: "min-h-11 text-right font-medium underline underline-offset-4 aria-disabled:opacity-50",
  // A bold text action with an icon in front, e.g. Invite friends.
  action: "flex min-h-11 items-center gap-2 font-semibold",
  // A 44 px square icon-only button: close, menu.
  icon: "flex size-11 shrink-0 items-center justify-center",
  // The exception: no styling at all, for things that are not styled as buttons (the nav's event rows).
  bare: "",
} as const;

export type ButtonKind = keyof typeof KINDS;

export function buttonClass(kind: ButtonKind, extra?: string): string {
  return [KINDS[kind], extra].filter(Boolean).join(" ");
}

export function Button({ kind, className, type = "button", ...rest }: { kind: ButtonKind } & ComponentProps<"button">) {
  return <button type={type} className={buttonClass(kind, className)} {...rest} />;
}

export function ButtonLink({ kind, className, ...rest }: { kind: ButtonKind } & ComponentProps<typeof Link>) {
  return <Link className={buttonClass(kind, className)} {...rest} />;
}
