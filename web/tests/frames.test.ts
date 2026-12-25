import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FilmStrip } from "../components/film-strip";
import { frameNumbers, newestFirst } from "../lib/frames";

const p = (id: string, createdAt: string) => ({ id, createdAt });

describe("frames", () => {
  const photos = [
    p("b", "2026-01-01T10:05:00Z"),
    p("a", "2026-01-01T10:00:00Z"),
    p("c", "2026-01-01T10:10:00Z"),
  ];

  it("numbers oldest as 1", () => {
    const n = frameNumbers(photos);
    expect([n.get("a"), n.get("b"), n.get("c")]).toEqual([1, 2, 3]);
  });

  it("displays newest first", () => {
    expect(newestFirst(photos).map((x) => x.id)).toEqual(["c", "b", "a"]);
  });

  it("keeps existing numbers when a newer photo is added", () => {
    const before = frameNumbers(photos);
    const after = frameNumbers([...photos, p("d", "2026-01-01T11:00:00Z")]);
    for (const [id, num] of before) expect(after.get(id)).toBe(num);
    expect(after.get("d")).toBe(4);
  });

  it("breaks createdAt ties by id", () => {
    const tied = [p("z", "2026-01-01T10:00:00Z"), p("m", "2026-01-01T10:00:00Z")];
    expect(frameNumbers(tied).get("m")).toBe(1);
    expect(frameNumbers([...tied].reverse()).get("m")).toBe(1);
    expect(newestFirst(tied).map((x) => x.id)).toEqual(["z", "m"]);
  });
});

// FilmStrip markup (no DOM library needed): the plain grid (FILM_GRID off) draws no holes or numbers.
const frames = [
  { key: "a", number: 2, children: h("img", { alt: "A" }) },
  { key: "b", number: 1, children: h("img", { alt: "B" }) },
];
const count = (html: string, s: string) => html.split(s).length - 1;

describe("FilmStrip", () => {
  it("plain renders children and blanks without frame numbers", () => {
    const html = renderToStaticMarkup(h(FilmStrip, { plain: true, frames, blank: 3 }));
    expect(html).toContain('alt="A"');
    expect(html).toContain('alt="B"');
    expect(html).not.toContain("data-frame-number");
    expect(count(html, 'role="listitem"')).toBe(5);
  });

  it("strip renders frame numbers", () => {
    const html = renderToStaticMarkup(h(FilmStrip, { plain: false, frames, blank: 1 }));
    expect(html).toContain('data-frame-number="2"');
    expect(html).toContain('data-frame-number="1"');
    expect(count(html, 'role="listitem"')).toBe(3);
  });

  it("tilted always draws strips", () => {
    const html = renderToStaticMarkup(h(FilmStrip, { plain: true, variant: "tilted", frames }));
    expect(html).toContain('data-frame-number="2"');
    expect(html).toContain("-rotate-2");
  });
});
