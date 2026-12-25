/* eslint-disable @next/next/no-img-element -- static markup test */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FilmStrip } from "../components/film-strip";

const frames = [
  { key: "a", number: 2, children: <img alt="A" /> },
  { key: "b", number: 1, children: <img alt="B" /> },
];
const count = (html: string, s: string) => html.split(s).length - 1;

describe("FilmStrip", () => {
  it("plain renders children and blanks without frame numbers", () => {
    const html = renderToStaticMarkup(<FilmStrip plain frames={frames} blank={3} />);
    expect(html).toContain('alt="A"');
    expect(html).toContain('alt="B"');
    expect(html).not.toContain("data-frame-number");
    expect(count(html, 'role="listitem"')).toBe(5);
    expect(count(html, 'key=')).toBe(0);
  });

  it("strip renders frame numbers", () => {
    const html = renderToStaticMarkup(<FilmStrip plain={false} frames={frames} blank={1} />);
    expect(html).toContain('data-frame-number="2"');
    expect(html).toContain('data-frame-number="1"');
    expect(count(html, 'role="listitem"')).toBe(3);
  });

  it("tilted always draws strips", () => {
    const html = renderToStaticMarkup(<FilmStrip plain variant="tilted" frames={frames} />);
    expect(html).toContain('data-frame-number="2"');
    expect(html).toContain("-rotate-2");
  });
});
