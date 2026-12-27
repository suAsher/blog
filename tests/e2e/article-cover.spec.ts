import { test, expect } from "./fixtures";
import { ContentHarness, sampleContent } from "./content-helpers";

const TITLE = "Go 100｜重试之前，先决定哪些结果可以再试";
const OPENING = "查询遇到短暂繁忙，可以在预算内再查一次。找不到任务时，处理办法并不相同。";

test("an article opens with its own cover, the same one signed in and in public", async ({ page, context, baseURL }) => {
  test.slow();
  const content = new ContentHarness(context.request, baseURL!);
  try {
    const doc = await content.action(
      await content.create({
        ...sampleContent("cover", `${OPENING}\n\n${"正文。".repeat(300)}\n\n## 第一节\n\n${"正文。".repeat(300)}`),
        title: TITLE, description: OPENING, category: "编程语言", visibility: "public",
      }),
      "publish",
    );
    const drawn: string[][] = [];
    for (const address of [`/articles/${doc.id}/`, `/blog/${doc.id}/`]) {
      await expect.poll(async () => (await page.goto(address))?.status(), { timeout: 40000 }).toBe(200);
      const title = page.locator(".cover-band h1");
      await expect(title).toHaveText(TITLE);
      await expect(title.locator(".title-headline")).toHaveText("重试之前，先决定哪些结果可以再试");
      await expect(page.locator(".cover-numeral")).toHaveText("100");
      // However narrow the window, no line ends inside a word.
      const size = page.viewportSize()!;
      for (const width of [320, 390, 768]) {
        await page.setViewportSize({ width, height: 844 });
        const ends = await title.locator(".title-headline").evaluate((line) => {
          const ends: string[] = [];
          let last: { text: string; top: number } | undefined;
          for (const node of [...line.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE)) {
            for (let index = 0; index < node.textContent!.length; index++) {
              const range = document.createRange();
              range.setStart(node, index); range.setEnd(node, index + 1);
              const { top } = range.getBoundingClientRect();
              if (last && top - last.top > 10) ends.push(index ? `${last.text}|${node.textContent![index]}` : "");
              last = { text: node.textContent![index], top };
            }
          }
          return ends;
        });
        expect(ends.filter(Boolean)).toEqual([]);
        expect(ends.length).toBeGreaterThan(0);
      }
      await page.setViewportSize(size);
      await expect(page.locator("[data-tone]").first()).toHaveAttribute("data-tone", "1");
      // The text opens with the summary, so the cover does not say it as well.
      await expect(page.locator(".cover-band").getByText(OPENING)).toBeHidden();
      drawn.push(await page.locator(".cover-band .cover-rings path").evaluateAll((paths) => paths.map((path) => path.getAttribute("d") || "")));
      const shape = await page.evaluate(() => {
        const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
        const cover = box(".cover-band"), paper = box(document.querySelector(".paper") ? ".paper" : ".article");
        return { left: cover.left, spare: document.documentElement.clientWidth - cover.width, overlap: cover.bottom - paper.top, sideways: document.documentElement.scrollWidth - innerWidth };
      });
      expect(shape.left).toBe(0);
      expect(Math.abs(shape.spare)).toBeLessThan(1);
      expect(shape.overlap).toBeGreaterThan(20);
      expect(shape.sideways).toBeLessThanOrEqual(0);
    }
    expect(drawn[0].length).toBeGreaterThan(8);
    expect(drawn[1]).toEqual(drawn[0]);
  } finally {
    await content.cleanup();
  }
});
