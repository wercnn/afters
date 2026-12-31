import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Message } from "../components/message";

const html = (props: Parameters<typeof Message>[0]) => renderToStaticMarkup(createElement(Message, props, "Hi"));

describe("Message", () => {
  it("gives each kind its role and look", () => {
    expect(html({ kind: "error" })).toBe('<p role="alert" class="text-red-text">Hi</p>');
    expect(html({ kind: "done" })).toContain('role="status" class="border-l-4 border-ink bg-table-2 px-3 py-2 font-semibold"');
    expect(html({ kind: "note" })).toBe('<p role="status" class="text-ink-2">Hi</p>');
    expect(html({ kind: "hidden" })).toBe('<p role="status" class="sr-only">Hi</p>');
  });
  it("takes an id, an element and layout classes", () => {
    expect(html({ kind: "error", id: "x", className: "p-4" })).toBe('<p id="x" role="alert" class="text-red-text p-4">Hi</p>');
    expect(html({ kind: "block", as: "div", className: "flex" })).toBe('<div role="alert" class="flex">Hi</div>');
  });
  it("the join page shows its check error in the error style (was plain text)", () => {
    const src = readFileSync("app/join/[code]/page.tsx", "utf8");
    expect(src).not.toMatch(/<p role="alert"/);
    expect(src.match(/<Message kind="error" className="p-4">\{CHECK_ERROR\}<\/Message>/g)).toHaveLength(3);
  });
});
