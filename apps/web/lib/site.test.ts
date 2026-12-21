import { describe, expect, it } from "vitest";
import { pageMetadata } from "./site";

describe("pageMetadata", () => {
  it("sets canonical URL, OG image, Twitter card image, and Markdown alternate", () => {
    const meta = pageMetadata({
      title: "Fees",
      description: "What a transfer costs.",
      path: "/fees",
      image: "/og/fees",
      markdownPath: "/fees.md",
    });

    expect(meta.alternates?.canonical).toBe("/fees");
    expect(meta.alternates?.types).toEqual({ "text/markdown": "/fees.md" });
    expect(meta.openGraph?.images).toEqual([
      { url: "/og/fees", width: 1200, height: 630, alt: "Fees · Xebra" },
    ]);
    expect(meta.twitter?.images).toEqual(["/og/fees"]);
  });

  it("omits Markdown alternate when markdownPath is not provided", () => {
    const meta = pageMetadata({
      description: "Home description",
      path: "/",
    });
    expect(meta.alternates?.canonical).toBe("/");
    expect(meta.alternates?.types).toBeUndefined();
    expect(meta.twitter?.images).toEqual(["/og/home"]);
  });
});
