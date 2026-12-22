import { describe, expect, it } from "vitest";
import { languageAlternates, pageMetadata } from "./site";

describe("locale hreflang and OG locale metadata", () => {
  it("emits alternates.languages with x-default only for translated locales", () => {
    const meta = pageMetadata({
      title: "Comisiones",
      description: "Costos de transferencia",
      path: "/fees",
      locale: "es",
      translatedLocales: ["en", "es"],
    });
    expect(meta.alternates?.canonical).toBe("/es/fees");
    expect(meta.alternates?.languages).toEqual({
      en: "/fees",
      es: "/es/fees",
      "x-default": "/fees",
    });
    expect(meta.openGraph?.locale).toBe("es_ES");
  });

  it("omits alternates.languages when a page is not translated into other locales", () => {
    expect(languageAlternates("/fees", ["en"])).toBeUndefined();
    const meta = pageMetadata({ title: "Fees", description: "Costs", path: "/fees" });
    expect(meta.alternates?.languages).toBeUndefined();
    expect(meta.openGraph?.locale).toBe("en_US");
  });
});
