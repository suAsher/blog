import { test, expect } from "./fixtures";
import { ContentHarness, sampleContent } from "./content-helpers";

const TITLE = "Go 100｜重试之前，先决定哪些结果可以再试";
const OPENING = "查询遇到短暂繁忙，可以在预算内再查一次。找不到任务时，处理办法并不相同。";

test("an article opens with its own cover for a signed-in reader", async ({ page, context, baseURL }) => {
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
    {
      const address = `/articles/${doc.id}/`;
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
        if (width < 768) expect(ends.length).toBeGreaterThan(0);
      }
      await page.setViewportSize(size);
      await expect(page.locator("[data-tone]").first()).toHaveAttribute("data-tone", "1");
      // The text opens with the summary, so the cover does not say it as well.
      await expect(page.locator(".cover-band").getByText(OPENING)).toBeHidden();
      await expect(page.locator(".cover-band .cover-rings")).toBeHidden();
      const shape = await page.evaluate(() => {
        const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
        const cover = box(".cover-band"), paper = box(".paper");
        return { left: cover.left, spare: document.documentElement.clientWidth - cover.width, overlap: cover.bottom - paper.top, sideways: document.documentElement.scrollWidth - innerWidth };
      });
      expect(shape.left).toBe(0);
      expect(Math.abs(shape.spare)).toBeLessThan(1);
      expect(shape.overlap).toBeLessThanOrEqual(0); // the text lies on a card below the title
      expect(shape.sideways).toBeLessThanOrEqual(0);
    }
  } finally {
    await content.cleanup();
  }
});

test("a public article opens with its title, its place and a drawing of its length", async ({ page, context, browser, baseURL }) => {
  test.slow();
  const content = new ContentHarness(context.request, baseURL!);
  const visitor = await browser.newContext({ baseURL, ignoreHTTPSErrors: true, viewport: page.viewportSize()! });
  try {
    const filler = "正文。".repeat(300);
    const doc = await content.action(
      await content.create({
        ...sampleContent("cover", `${OPENING}\n\n${filler}\n\n## 第一节\n\n${filler}\n\n### 细节\n\n${filler}\n\n## 第二节\n\n\`\`\`go\nfunc main() {}\n\n// 注释\n\`\`\`\n\n${filler}`),
        title: TITLE, description: OPENING, visibility: "public",
      }),
      "publish",
    );
    const guest = await visitor.newPage();
    const errors: string[] = [];
    guest.on("pageerror", (error) => errors.push(error.message));
    guest.on("console", (message) => { if (/Content Security Policy|Refused/.test(message.text())) errors.push(message.text()); });
    await expect.poll(async () => (await guest.goto(`/blog/${doc.id}/`))?.status(), { timeout: 40000 }).toBe(200);
    // The whole title is there for copying and for screen readers, the series set apart.
    await expect(guest.getByRole("heading", { level: 1 })).toHaveText(TITLE);
    await expect(guest.locator("h1 .kick")).toHaveText("Go 100");
    // The text opens with the summary, so the head does not say it as well.
    await expect(guest.locator("main header").getByText(OPENING)).toHaveCount(0);
    // However narrow the window, no line of the title ends inside a word, and nothing runs sideways.
    const size = guest.viewportSize()!;
    for (const width of [320, 390, 768, 1024, 1240, 1440, 1920]) {
      await guest.setViewportSize({ width, height: 844 });
      const ends = await guest.locator("h1").evaluate((title) => {
        const ends: string[] = [], words = ["重试", "之前", "决定", "哪些", "结果", "可以"], text = title.textContent!;
        const walker = document.createTreeWalker(title, NodeFilter.SHOW_TEXT), tops: number[] = [];
        for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null)
          for (let index = 0; index < node.data.length; index++) { const range = document.createRange(); range.setStart(node, index); range.setEnd(node, index + 1); tops.push(range.getBoundingClientRect().top); }
        for (const word of words) { const at = text.indexOf(word); if (at >= 0 && Math.abs(tops[at] - tops[at + 1]) > 10) ends.push(word); }
        return ends;
      });
      expect(ends, String(width)).toEqual([]);
      expect(await guest.evaluate(() => document.documentElement.scrollWidth - innerWidth), String(width)).toBeLessThanOrEqual(0);
    }

    // Wide: the contents stand beside the text and follow it; smaller headings only under their part.
    await guest.setViewportSize({ width: 1440, height: 800 });
    await guest.goto(`/blog/${doc.id}/`);
    const toc = guest.getByRole("navigation", { name: "本文目录" }), strip = guest.locator("svg.section a");
    await expect(toc.getByRole("link", { name: "第一节" })).toBeVisible();
    await expect(toc.getByRole("link", { name: "细节" })).toBeHidden();
    await expect(strip).toHaveCount(2);
    await strip.nth(0).focus();
    await expect(guest.locator(".cut-t")).toHaveText("第一节");
    await guest.keyboard.press("Enter");
    await expect(toc.getByRole("link", { name: "第一节" })).toHaveAttribute("aria-current", "true");
    await expect(toc.getByRole("link", { name: "细节" })).toBeVisible();
    await expect(strip.nth(0)).toHaveAttribute("aria-current", "true");
    await guest.keyboard.press("j");
    await expect(toc.getByRole("link", { name: "第二节" })).toHaveAttribute("aria-current", "true");
    await expect(toc.getByRole("link", { name: "细节" })).toBeHidden();
    expect(await guest.locator("#main h2:focus").textContent()).toBe("第二节");

    // Narrow: reading on, the tabs give way to a pill that names the part and opens the contents as a sheet.
    await guest.setViewportSize({ width: 390, height: 844 });
    await expect(toc).toBeHidden();
    const pill = guest.locator("button.now"), sheet = guest.getByRole("dialog", { name: "本文目录" });
    await guest.evaluate(() => scrollTo(0, 0));
    await guest.mouse.move(200, 400);
    for (let turn = 0; turn < 30 && !(await pill.textContent())?.includes("第二节"); turn++) { await guest.mouse.wheel(0, 260); await guest.waitForTimeout(60); }
    await expect(pill).toContainText("第二节");
    await expect(pill).toHaveCSS("opacity", "1");
    await expect(guest.getByRole("navigation", { name: "主导航" }).getByRole("link", { name: "最近发布" })).toBeHidden();
    await pill.click();
    await expect(sheet).toBeVisible();
    await guest.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await expect(pill).toBeFocused();
    await pill.click();
    await sheet.getByRole("link", { name: "第一节" }).click();
    await expect(sheet).toBeHidden();
    // The heading stops below what stays at the top of the window, and turning back brings the tabs.
    await expect.poll(() => guest.evaluate(() => {
      const edge = document.querySelector(".top")!.getBoundingClientRect().bottom, top = document.querySelector(".prose h2")!.getBoundingClientRect().top;
      return top >= edge - 1 && top < edge + 80;
    })).toBe(true);
    await expect(guest.getByRole("navigation", { name: "主导航" }).getByRole("link", { name: "最近发布" })).toBeVisible();
    await guest.setViewportSize(size);
    expect(errors).toEqual([]);
  } finally {
    await visitor.close();
    await content.cleanup();
  }
});
