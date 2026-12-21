import { hasEvmRoutes } from "@xebra/sdk/core";
import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import type React from "react";
import { env } from "../lib/env";
import { DEFAULT_LOCALE, t } from "../lib/i18n";
import { JsonLd, organizationLd, websiteLd } from "../lib/seo/json-ld";
import {
  HOME_TITLE,
  IS_PRODUCTION_DEPLOYMENT,
  SITE_NAME,
  SITE_URL,
  SOURCE_URL,
  X_HANDLE,
} from "../lib/site";
import { Providers } from "./providers";
import "./globals.css";
import "./send-ui.css";

/**
 * # Why the typefaces are local files and not `next/font/google`
 *
 * `next/font/google` fetches the font at *build* time. This app's production build runs on
 * Vercel and in CI, and a build that silently depends on fonts.gstatic.com being reachable is a
 * build that fails on the day it is not. The two latin subsets are 52 KB committed to the repo,
 * self-hosted from our own origin, and cannot be broken by someone else's outage.
 *
 * Geist is a variable font across 100-900, so weight is free: the interface uses 400, 500,
 * 600 and 700 for hierarchy rather than the regular/bold pair that makes a design read as
 * two-tone.
 *
 * # Cyrillic
 *
 * The two files loaded here hold Latin only. Russian is drawn from `geist-cyrillic-variable.woff2`
 * and `geist-mono-cyrillic-variable.woff2`, which `globals.css` declares with a `unicode-range`
 * and puts in front of these in `--font-geist` and `--font-geist-mono`. A browser fetches a face
 * only when a page draws a character in its range, so a page with no Cyrillic never downloads
 * them, and they are not preloaded. That is why these two variables are named `-latin` here:
 * `--font-geist` and `--font-geist-mono` are the stacks everything else uses, and they are
 * assembled in `globals.css`.
 */
const geist = localFont({
  src: "./fonts/geist-variable.woff2",
  variable: "--font-geist-latin",
  weight: "100 900",
  display: "swap",
});

const geistMono = localFont({
  src: "./fonts/geist-mono-variable.woff2",
  variable: "--font-geist-mono-latin",
  weight: "100 900",
  display: "swap",
});

// What the site says it does follows what this build offers: Stellar's routes alone, or those
// and the routes that start on Arc or another EVM chain. Inlined at build time, like the flags.
const MANY_ROUTES = hasEvmRoutes(env.evmRoutes);
// Which further chains Stellar reaches is decided by the contract at run time, so a build that
// names any only promises "other chains".
const STELLAR_DESTINATIONS =
  env.stellarSendsTo.length > 0 ? "other chains" : env.arcEnabled ? "Solana or Arc" : "Solana";
const TITLE = MANY_ROUTES ? HOME_TITLE : `Xebra — USDC from Stellar to ${STELLAR_DESTINATIONS}`;
const DESCRIPTION = MANY_ROUTES
  ? "Bridge native USDC between Stellar, Sui, Solana, Aptos, Arc and EVM chains over Circle's CCTP. No wrapped assets, no custody."
  : `Move native USDC from Stellar to ${STELLAR_DESTINATIONS} over Circle's CCTP. One signature, no wrapped assets, no custody.`;

export const metadata: Metadata = {
  // Every relative URL in metadata (canonical, Open Graph, images) resolves against the real site,
  // whichever address served the page.
  metadataBase: new URL(SITE_URL),
  title: { default: TITLE, template: "%s · Xebra" },
  description: DESCRIPTION,
  applicationName: SITE_NAME,
  category: "finance",
  creator: SITE_NAME,
  authors: [{ name: SITE_NAME, url: SOURCE_URL }],
  // Previews and local builds are never indexed; see `app/robots.ts`.
  robots: IS_PRODUCTION_DEPLOYMENT
    ? {
        index: true,
        follow: true,
        googleBot: { index: true, follow: true, "max-image-preview": "large", "max-snippet": -1 },
      }
    : { index: false, follow: false },
  // Served from `public/` rather than as `app/icon.*` convention files: Next's static metadata
  // handler tries to register that path as a route and fails page-data collection for it at
  // build time.
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "48x48" },
      { url: "/icon.svg", type: "image/svg+xml" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180" }],
  },
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    siteName: SITE_NAME,
    type: "website",
    locale: "en_US",
    url: "/",
    images: [{ url: "/og/home", width: 1200, height: 630, alt: TITLE }],
  },
  twitter: {
    card: "summary_large_image",
    site: X_HANDLE,
    title: TITLE,
    description: MANY_ROUTES
      ? "Native USDC between chains, over Circle's CCTP."
      : `Native USDC, Stellar to ${STELLAR_DESTINATIONS}, over Circle's CCTP.`,
    images: ["/og/home"],
  },
};

export const viewport: Viewport = {
  // Matches --page in each theme, so the mobile browser chrome continues the page.
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#0b0c0f" },
    { media: "(prefers-color-scheme: light)", color: "#f3f4f6" },
  ],
  colorScheme: "dark light",
};

/**
 * Before first paint: the theme the person picked in the footer, or nothing, which leaves the
 * system setting in charge (globals.css). Never forced dark.
 */
const THEME_SCRIPT = `try{var t=localStorage.getItem("xebra-theme");if(t==="light"||t==="dark")document.documentElement.dataset.theme=t}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const locale = DEFAULT_LOCALE;
  return (
    <html
      lang={locale}
      className={`${geist.variable} ${geistMono.variable}`}
      suppressHydrationWarning
    >
      <head>
        {/* biome-ignore lint/security/noDangerouslySetInnerHtml: a fixed string, no user input */}
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="min-h-[100dvh] bg-page font-sans text-bone antialiased">
        {/* Keyboard users should not have to tab the wallet control to reach the amount. */}
        <a
          href="#content"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-full focus:bg-bone focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-obsidian"
        >
          {t("layout.skipToContent", locale)}
        </a>
        <Providers>{children}</Providers>
        <JsonLd data={[organizationLd(), websiteLd()]} />
      </body>
    </html>
  );
}
