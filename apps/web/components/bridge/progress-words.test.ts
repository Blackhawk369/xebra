import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CHECK_DONE, CHECK_PENDING, CHECK_STEP, STUCK_LEAD } from "./progress-words";

/**
 * The progress screens say what is happening to a transfer, not who is doing it: most people
 * sending money to a friend do not know who Circle is. These are source checks, because the
 * words are spread over a dozen screens and nothing else would notice one coming back.
 */
const root = new URL("../../", import.meta.url).pathname;

function sources(dir: string): string[] {
  return readdirSync(join(root, dir)).flatMap((name) => {
    const rel = `${dir}/${name}`;
    if (statSync(join(root, rel)).isDirectory()) return name === "node_modules" ? [] : sources(rel);
    return /\.tsx$/.test(name) && !/\.test\./.test(name) ? [rel] : [];
  });
}

/** Comments are for developers, who may well say "Circle attests"; only what a person reads counts. */
const withoutComments = (code: string) =>
  code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

const OLD_WORDS = [
  /Circle confirms/,
  /Circle confirmed/,
  /Circle has confirmed/,
  /Circle to confirm/,
  /Circle to attest/,
  /Waiting for Circle/,
  /Circle's confirmation/,
];

describe("progress screens: plain words for the check", () => {
  const files = [...sources("app"), ...sources("components")];

  it("finds the screens it is meant to guard", () => {
    expect(files).toContain("components/bridge/send-ui.tsx");
    expect(files).toContain("components/bridge/stellar-bridge-form.tsx");
    expect(files).toContain("app/sui/sui-client.tsx");
  });

  it.each(OLD_WORDS.map((re) => [String(re), re] as const))("no screen says %s", (_label, re) => {
    const offenders = files.filter((file) =>
      re.test(withoutComments(readFileSync(join(root, file), "utf8"))),
    );
    expect(offenders).toEqual([]);
  });

  it("does not name Circle in the step, the waiting line or the done line", () => {
    for (const words of [CHECK_STEP, CHECK_PENDING, CHECK_DONE])
      expect(words).not.toMatch(/Circle/);
  });

  it("names Circle once in how 'If it gets stuck' opens, and says who they are", () => {
    expect(STUCK_LEAD.match(/Circle/g)).toHaveLength(1);
    expect(STUCK_LEAD).toContain("the company behind USDC");
    expect(STUCK_LEAD).toMatch(/^Your USDC is not lost\./);
  });

  it("uses the shared words on the default progress strip", () => {
    const code = readFileSync(join(root, "components/bridge/send-ui.tsx"), "utf8");
    expect(code).toMatch(/steps = \["You approve", "It leaves", CHECK_STEP, "They get it"\]/);
  });
});
