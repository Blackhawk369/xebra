# Fonts

Self-hosted Geist and Geist Mono, variable weight 100-900, as WOFF2. See the comment in
`app/layout.tsx` for why they are local files.

| File | What it is | Loaded |
| --- | --- | --- |
| `geist-variable.woff2`, `geist-mono-variable.woff2` | Latin subsets | On every page, preloaded |
| `geist-cyrillic-variable.woff2`, `geist-mono-cyrillic-variable.woff2` | Cyrillic subsets | Only when a page draws a Cyrillic character (`unicode-range` in `app/globals.css`); not preloaded |

Geist is licensed under the SIL Open Font License 1.1: [`OFL.txt`](./OFL.txt), copied from
<https://github.com/vercel/geist-font>.

## Cyrillic files

Made from the `Geist[wght].ttf` and `GeistMono[wght].ttf` variable fonts in the
[v1.10.0 release](https://github.com/vercel/geist-font/releases/tag/v1.10.0) of `vercel/geist-font`
(Geist 1.800, Geist Mono 1.700), with `fonttools` 4.66:

```sh
pyftsubset 'Geist[wght].ttf' \
  --unicodes='U+0301,U+0400-045F,U+0490-0491,U+04B0-04B1,U+20B4,U+20BD,U+2116' \
  --layout-features='ccmp,locl,kern,mark,mkmk' \
  --flavor=woff2 --name-IDs='*' --notdef-outline \
  --output-file=geist-cyrillic-variable.woff2
# the same for 'GeistMono[wght].ttf' -> geist-mono-cyrillic-variable.woff2
```

The range is Google Fonts' `cyrillic` subset: the basic Cyrillic block (Russian, Ukrainian,
Belarusian, Serbian, Macedonian, Bulgarian), `Ґ ґ`, `Ү ү`, `№` and the combining acute used for
stress marks, plus the ruble sign `₽` and the hryvnia sign `₴`, which the Latin files lack. It does
not include `cyrillic-ext` (U+0460-052F), which covers historic and minority alphabets.

The Latin files are Geist 1.800 and Geist Mono 1.701. Digits and punctuation, including `«»` and
the dashes, come from them, because Russian text uses the Latin files for those.
