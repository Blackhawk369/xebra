/**
 * Where the transfers record lives: `transfers.json` on the repository's `proof-data` branch, kept by
 * the `transfers record` workflow. Public data, so no key: it is what `/transfers` shows anyway.
 */
const COPY = "https://raw.githubusercontent.com/xebra-org/xebra/proof-data/transfers.json";

/** How long GitHub may take before the caller gives up. */
const CALL_MS = 4_000;

/**
 * The record's parsed JSON, or null when it cannot be read. Cached for half an hour: an uncached read
 * would make every visit to `/transfers` render the page again.
 */
export async function readRecordJson(fetcher: typeof fetch = fetch): Promise<unknown | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer within ${CALL_MS} ms`)), CALL_MS);
  });
  try {
    const res = await Promise.race([fetcher(COPY, { next: { revalidate: 1800 } }), timeout]);
    return res.ok ? await res.json() : null;
  } catch (e) {
    console.warn(`transfers record: not read (${(e as Error).message})`);
    return null;
  } finally {
    clearTimeout(timer);
  }
}
