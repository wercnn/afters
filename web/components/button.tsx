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
  // Event pages. On the dark viewer: a white button (Download original).
  onDark: "btn bg-white text-ink",
  // On the dark viewer: the white Save to phone button (white border, so it is 4 px wider than onDark).
  onDarkSave: "btn border-2 border-white bg-white text-ink",
  // On the dark viewer: an outlined button (Delete photo, Keep it).
  onDarkOutline: "btn border-2 border-white text-white",
  // On the dark viewer: a square icon button (close, previous, next).
  onDarkIcon: "flex size-11 items-center justify-center border border-white/40 bg-ink/70 text-white",
  // A small white button on a dark photo tile (Retry, Try again).
  tileWhite: "min-h-11 bg-white px-3 text-sm font-semibold text-ink",
  // An outlined button with a paper fill, for things floating over the page (the upload pill).
  secondaryFilled: "btn btn-secondary bg-table",
  // A centred, underlined text link in the action bar (Choose again, Save N (zip), Make a new zip).
  barLink: "min-h-11 text-center text-base underline underline-offset-4",
  // A bold underlined text action (Select, Cancel above the grid).
  underlined: "min-h-11 px-2 font-semibold underline underline-offset-4",
  // A red underlined text action for something destructive (Delete event).
  danger: "min-h-11 font-semibold text-pen underline underline-offset-4",
  // A grey text action, underlined on hover (+ I was there too).
  subtle: "min-h-11 text-ink-2 underline-offset-4 hover:underline",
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
