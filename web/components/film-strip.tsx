import type { ReactNode } from "react";
import { FILM_GRID } from "../lib/config";

export type Frame = {
  key: string;
  /** Frame number (upload order, oldest = 1). Omit for blank frames. */
  number?: number;
  /** Square content (aspect-ratio 1): a photo or tile. */
  children?: ReactNode;
};

// Sprocket holes: 9 x 8 px in `table`, repeating every 19 px. Pure background, so screen readers never see them.
const hole = "linear-gradient(to right, var(--color-table) 0 9px, transparent 9px 19px)";
const holeStyle = {
  backgroundImage: `${hole}, ${hole}`,
  backgroundSize: "19px 8px, 19px 8px",
  backgroundPosition: "5px 6px, 5px calc(100% - 6px)",
  backgroundRepeat: "repeat-x, repeat-x",
} as const;

/** One row of sprocket holes on an `ink` background, for the photo viewer (decoration, hidden from screen readers). */
export function SprocketRow() {
  return (
    <div
      aria-hidden="true"
      className="h-5 shrink-0 bg-ink"
      style={{ backgroundImage: hole, backgroundSize: "19px 8px", backgroundPosition: "5px 6px", backgroundRepeat: "repeat-x" }}
    />
  );
}

const cols = "grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5";

/**
 * The only component that draws sprocket holes and frame numbers (ADR-0019).
 * With FILM_GRID off, the "grid" variant renders a plain grid of square photos instead.
 */
export function FilmStrip({
  frames,
  blank = 0,
  variant = "grid",
  plain = !FILM_GRID,
}: {
  frames?: Frame[];
  /** Number of empty `frame`-coloured frames to append (invite, sign-in, empty event). */
  blank?: number;
  variant?: "grid" | "tilted";
  /** Plain grid without strips. Defaults to the FILM_GRID switch; callers don't pass it. */
  plain?: boolean;
}) {
  const all: Frame[] = [
    ...(frames ?? []),
    ...Array.from({ length: blank }, (_, i) => ({ key: `blank-${i}` })),
  ];

  if (plain && variant === "grid") {
    return (
      <div role="list" className={`grid gap-1 ${cols}`}>
        {all.map((f) => (
          <div key={f.key} role="listitem" className="aspect-square overflow-hidden bg-frame">
            {f.children}
          </div>
        ))}
      </div>
    );
  }

  const strip = (
    // Tilted strips sit in narrow columns (invite, sign-in), so they keep 3 frames per row at every width.
    <div role="list" className={`grid gap-y-2 ${variant === "tilted" ? "grid-cols-3" : cols}`}>
      {all.map((f) => (
        <div key={f.key} role="listitem" className="bg-ink px-[3px] pt-5 pb-5" style={holeStyle}>
          <div className="aspect-square overflow-hidden bg-frame">{f.children}</div>
          <div
            aria-hidden="true"
            data-frame-number={f.number}
            className="h-5 pl-1 text-left text-sm leading-5 text-frame-no"
          >
            {f.number ?? ""}
          </div>
        </div>
      ))}
    </div>
  );

  if (variant === "tilted") {
    // Clip sideways so the rotated corners never cause horizontal page scroll.
    return (
      <div className="overflow-x-clip py-4">
        <div className="-rotate-2 scale-[0.96]">{strip}</div>
      </div>
    );
  }
  return strip;
}
