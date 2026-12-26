import { readFileSync } from "node:fs";
import { expect, test, vi } from "vitest";

vi.mock("astro:content", () => ({ getCollection: async () => [] }));
import { readingMinutes } from "../../src/lib/content";

// The same sample and result are checked in auth/content/reading_time_test.go.
test("reading time counts words and code lines, not letters", () => {
  expect(readingMinutes(readFileSync(new URL("./reading-time.sample.md", import.meta.url), "utf8"))).toBe(10);
  expect(readingMinutes("")).toBe(1);
  expect(readingMinutes("字".repeat(351))).toBe(2);
  expect(readingMinutes("word ".repeat(400))).toBe(2);
  expect(readingMinutes("```go\n" + "aVeryLongIdentifierThatIsOneLine := call()\n".repeat(60) + "```")).toBe(2);
  expect(readingMinutes("````md\n```\n" + "x\n".repeat(60) + "````\n" + "字".repeat(350))).toBe(4);
});
