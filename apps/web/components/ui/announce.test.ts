import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it } from "vitest";

// tsconfig keeps JSX for Next, so vitest compiles this component's JSX the classic way, which
// needs React in scope. Next itself does not.
let Announce: typeof import("./announce").Announce;
beforeAll(async () => {
  (globalThis as { React?: typeof React }).React = React;
  ({ Announce } = await import("./announce"));
});

const html = (message: string | null) =>
  renderToStaticMarkup(React.createElement(Announce, { message }));

describe("Announce", () => {
  it("is a polite status region that is on the page, empty, before anything is said", () => {
    const out = html(null);
    expect(out).toContain('role="status"');
    expect(out).toContain('aria-live="polite"');
    expect(out).toMatch(/><\/span>$/);
  });

  it("holds the message when there is one", () => {
    expect(html("Copied")).toMatch(/>Copied<\/span>$/);
    expect(html("Could not copy")).toMatch(/>Could not copy<\/span>$/);
  });

  it("is hidden from sight, so it never shifts the layout", () => {
    expect(html("Copied")).toContain('class="sr-only"');
  });
});
