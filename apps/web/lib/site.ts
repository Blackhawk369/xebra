import type { Metadata } from "next";

/**
 * Who the site is and where it lives, for search engines, link previews and AI assistants.
 *
 * The address is pinned here, not read from the environment, like every other mainnet constant
 * in this app: a canonical URL that a build setting could quietly change would point every page's
 * "this is the real one" at somewhere else. `xebra-sandy.vercel.app` and `www` redirect to it.
 */
export const SITE_URL = "https://xebra.exchange";
export const SITE_NAME = "Xebra";
export const SITE_TAGLINE = "bridge native USDC between chains";
/** The name people search for: other products are also called Xebra, so the home page says which. */
export const SITE_ALTERNATE_NAMES = ["Xebra Exchange", "Xebra Bridge"];
export const HOME_TITLE = `Xebra Exchange: ${SITE_TAGLINE}`;
export const SITE_DESCRIPTION =
  "Bridge native USDC between Stellar, Sui, Solana, Aptos, Arc and EVM chains over Circle's CCTP. Circle burns it on one chain and mints it on the other: no wrapped token, no pool, and nobody holds your funds.";
export const SOURCE_URL = "https://github.com/xebra-org/xebra";
/** Xebra on X. The handle is also what link previews name as the site's account. */
export const X_HANDLE = "@xebra_exchange";
export const X_URL = "https://x.com/xebra_exchange";
/** Where partners, integrators and press reach us. A real mailbox someone reads. */
export const CONTACT_EMAIL = "partners@xebra.exchange";
export const LOGO_PATH = "/icon-512.png";
/**
 * When the written pages last changed, for the sitemap and structured data. A date, not the build
 * time: a page that has not changed should not tell crawlers it has every deploy.
 */
export const CONTENT_UPDATED = "2026-12-10";

/** For developers and agents: the same bridge as an API, an SDK and an MCP server. */
export const DOCS_URL = "https://docs.xebra.exchange";
export const API_URL = "https://api.xebra.exchange/v1";
export const NPM_URL = "https://www.npmjs.com/package/@xebra/sdk";

/** An absolute URL on this site. */
export function absoluteUrl(path: string): string {
  return new URL(path, SITE_URL).toString();
}

/**
 * Whether this build is the one people reach. Previews and local builds must not be indexed: a
 * preview of a half-finished page that ranks is a page nobody can correct.
 */
export const IS_PRODUCTION_DEPLOYMENT = process.env.VERCEL_ENV === "production";

const OG_LOCALE: Record<string, string> = {
  en: "en_US",
  es: "es_ES",
  "pt-BR": "pt_BR",
};

/** Builds hreflang alternates (including `x-default`) only for locales that have a translation. */
export function languageAlternates(
  path: string,
  translatedLocales?: readonly string[],
): Record<string, string> | undefined {
  if (!translatedLocales || translatedLocales.length <= 1) return undefined;
  const clean = path.startsWith("/") ? path : `/${path}`;
  const languages: Record<string, string> = {};
  for (const loc of translatedLocales) {
    languages[loc] = loc === "en" ? clean : `/${loc}${clean}`;
  }
  languages["x-default"] = clean;
  return languages;
}

/**
 * A page's metadata: its title, description, canonical address, and the link preview (Open Graph
 * and X) with its own image. Every indexable page goes through this, so none of them can forget the
 * canonical URL or ship a large-image card without the image.
 */
export function pageMetadata({
  title,
  description,
  path,
  image = "/og/home",
  markdownPath,
  locale = "en",
  translatedLocales,
}: {
  /** The page's own title; the layout appends "· Xebra". Omit for the home page. */
  title?: string;
  description: string;
  path: string;
  image?: string;
  /** The page's Markdown copy, linked as an alternate for agents that prefer it. */
  markdownPath?: string;
  /** BCP-47 locale of this page (defaults to `"en"`). */
  locale?: string;
  /** Locales that actually have a translated version of this page (never list untranslated ones). */
  translatedLocales?: readonly string[];
}): Metadata {
  const fullTitle = title ? `${title} · ${SITE_NAME}` : HOME_TITLE;
  const images = [{ url: image, width: 1200, height: 630, alt: fullTitle }];
  const languages = languageAlternates(path, translatedLocales);
  return {
    ...(title ? { title } : {}),
    description,
    alternates: {
      canonical: locale === "en" ? path : `/${locale}${path.startsWith("/") ? path : `/${path}`}`,
      ...(languages ? { languages } : {}),
      ...(markdownPath ? { types: { "text/markdown": markdownPath } } : {}),
    },
    openGraph: {
      title: fullTitle,
      description,
      url: path,
      siteName: SITE_NAME,
      type: "website",
      locale: OG_LOCALE[locale] ?? "en_US",
      images,
    },
    twitter: {
      card: "summary_large_image",
      site: X_HANDLE,
      title: fullTitle,
      description,
      images: [image],
    },
  };
}
