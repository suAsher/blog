import { test, expect, type Page } from "./fixtures";
import { ContentHarness, sampleContent } from "./content-helpers";

const LONG = 'func (s *script) RoundTrip(r *http.Request) (*http.Response, error) { return nil, errors.New("<b> & $HOME \\\\ 中文") }';
const CODE = `package main\n\n${LONG}\n\tif r.Method != "GET" {\n\t\tpanic("unexpected")\n\t}\n${"// 逐行说明\n".repeat(60)}}`;
const TEX = "\\operatorname{softmax}\\left(\\frac{QK^T}{\\sqrt{d}}+M\\right)V";
const FLOW = "flowchart TD\n  A[证书声明] --> B{审批通过}\n  B -->|否| C[等待审批]\n  B -->|是| D[更新目标 Secret]";
const TABLE = "| 卡数 | AllReduce | AllGather | ReduceScatter | AllToAll |\n|---:|---:|---:|---:|---:|\n| 64 | 445.32 / 443.83 | 502.11 / 501.20 | 445.32 / 443.83 | 566.58 / 566.72 |\n| 72 | 417.83 / 416.40 | 480.28 / 478.80 | 417.83 / 416.40 | 440.77 / 436.52 |";
const source = (image: string) =>
  `## 代码\n\n\`\`\`go\n${CODE}\n\`\`\`\n\n\`\`\`bash\nls\n\`\`\`\n\n## 流程\n\n\`\`\`mermaid\n${FLOW}\n\`\`\`\n\n## 公式\n\n$$\n${TEX}\n$$\n\n价格是 $5 和 $6。\n\n## 表格\n\n${TABLE}\n\n## 图片\n\n![托盘 4 到 5 的偏差为 -5.1%](${image})\n\n${"最后一段。".repeat(200)}`;

async function copies(page: Page) {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async (value: string) => {
        if ((window as unknown as { refuse?: boolean }).refuse) throw new Error("denied");
        (window as unknown as { copied?: string }).copied = value;
      } },
    });
  });
}
const copied = (page: Page) => page.evaluate(() => (window as unknown as { copied?: string }).copied);

for (const site of ["articles", "blog"] as const) {
  test(`${site}: code, diagrams, formulas, tables and pictures can be read and taken away`, async ({ page, context, baseURL }) => {
    test.slow();
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => { if (/Content Security Policy|Refused/.test(message.text())) errors.push(message.text()); });
    const content = new ContentHarness(context.request, baseURL!);
    try {
      const doc = await content.action(
        await content.create({ ...sampleContent("阅读组件", source(await content.uploadImage())), visibility: "public" }),
        "publish",
      );
      await copies(page);
      await page.setViewportSize({ width: 390, height: 844 });
      await expect.poll(async () => (await page.goto(`/${site}/${doc.id}/`))?.status(), { timeout: 40000 }).toBe(200);

      // Code: hint, back to the start of the line, folding, exact text.
      const block = page.locator(".code-container").first();
      const pre = block.locator("pre");
      await expect(block.getByRole("button", { name: "折行", exact: true })).toBeVisible();
      // Saved annotations are found by the text around them, so its order must not change.
      if (site === "articles") {
        const order = await page.evaluate(() => [
          document.querySelector(".code-container pre")!.nextElementSibling?.className,
          [...document.querySelector(".diagram-widget .widget-header")!.querySelectorAll("span:not([aria-hidden]), figcaption")].map((node) => node.firstChild?.textContent).join(""),
        ]);
        expect(order).toEqual(["code-bar", "可交互把关系画出来"]);
      }
      const start = block.getByRole("button", { name: "返回行首", exact: true });
      await expect(start).toBeHidden();
      await block.evaluate((node) => { window.scrollTo({ top: node.getBoundingClientRect().top + scrollY + 200, behavior: "instant" }); });
      await pre.evaluate((node) => { node.scrollLeft = 200; });
      await expect(start).toBeVisible();
      const height = await page.evaluate(() => scrollY);
      await start.click();
      expect(await pre.evaluate((node) => node.scrollLeft)).toBe(0);
      expect(Math.abs((await page.evaluate(() => scrollY)) - height)).toBeLessThan(2);
      const fold = block.getByRole("button", { name: "折行", exact: true });
      // Reaching the bar by keyboard leaves the text where it is as well.
      await fold.focus();
      await page.waitForTimeout(400);
      expect(Math.abs((await page.evaluate(() => scrollY)) - height)).toBeLessThan(2);
      await fold.click();
      await expect(fold).toHaveAttribute("aria-pressed", "true");
      expect(await pre.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
      await expect(block.locator(".code-folds > i").first()).toBeAttached();
      await block.getByRole("button", { name: "复制代码", exact: true }).click();
      expect(await copied(page)).toBe(`${CODE}\n`);
      await fold.click();
      await expect(fold).toHaveAttribute("aria-pressed", "false");
      // One short command keeps to one line, without a bar of tools.
      await expect(page.locator(".code-container").nth(1)).toHaveClass(/is-short/);

      // A refused clipboard leaves the text selected instead of claiming success.
      await page.evaluate(() => { (window as unknown as { refuse: boolean }).refuse = true; });
      await page.locator(".code-container").nth(1).getByRole("button", { name: "复制代码", exact: true }).click();
      await expect(page.locator(".reader-live")).toContainText("未能自动复制");
      expect((await page.evaluate(() => getSelection()?.toString()))?.trim()).toBe("ls");
      await page.evaluate(() => { (window as unknown as { refuse: boolean }).refuse = false; });

      // Diagram: drawn, enlarged, closed with the back button, still in place.
      const diagram = page.locator(site === "blog" ? ".diagram-figure" : ".diagram-widget");
      await diagram.scrollIntoViewIfNeeded();
      const drawing = diagram.locator(site === "blog" ? ".diagram-plane img[src]" : ".diagram-stage svg");
      await expect(drawing).toBeVisible({ timeout: 30000 });
      const enlarge = diagram.getByRole("button", { name: /^放大查看/ }).last();
      await enlarge.click();
      const viewer = page.getByRole("dialog", { name: "流程图" });
      await expect(viewer).toBeVisible();
      await expect(viewer.getByRole("button", { name: "关闭", exact: true })).toBeFocused();
      const before = await viewer.locator(".viewer-stage img").evaluate((node) => node.getBoundingClientRect().width);
      await viewer.getByRole("button", { name: "放大", exact: true }).click();
      expect(await viewer.locator(".viewer-stage img").evaluate((node) => node.getBoundingClientRect().width)).toBeGreaterThan(before);
      const place = await page.evaluate(() => scrollY);
      await page.goBack();
      await expect(viewer).toBeHidden();
      expect(page.url()).toContain(`/${site}/${doc.id}/`);
      expect(Math.abs((await page.evaluate(() => scrollY)) - place)).toBeLessThan(2);
      await diagram.getByRole("button", { name: /^复制(?: Mermaid|源码)/ }).click();
      expect((await copied(page))?.trim()).toBe(FLOW);

      // Formula: drawn once, with its source at hand; prices stay prices.
      const formula = page.locator(".math-display").first();
      await expect(formula.locator("math")).toHaveCount(1);
      await page.getByRole("button", { name: "复制 TeX", exact: true }).click();
      expect(await copied(page)).toBe(TEX);
      await expect(page.locator(".prose")).toContainText("价格是 $5 和 $6。");

      // Table: the row's name stays while the last column is read.
      const table = page.locator(".table-box");
      await table.scrollIntoViewIfNeeded();
      await table.locator(".table-wrap").evaluate((node) => { node.scrollLeft = node.scrollWidth; });
      const row = table.locator("tbody tr").nth(1);
      await expect(row.locator("td").first()).toBeInViewport();
      await expect(row.locator("td").last()).toBeInViewport();
      await table.getByRole("button", { name: "返回首列", exact: true }).click();
      expect(await table.locator(".table-wrap").evaluate((node) => node.scrollLeft)).toBe(0);
      await table.getByRole("button", { name: "查看全表", exact: true }).click();
      const sheet = page.getByRole("dialog", { name: /^表格：卡数/ });
      await expect(sheet.locator("tbody tr")).toHaveCount(2);
      await page.keyboard.press("Escape");
      await expect(sheet).toBeHidden();
      await expect(table.getByRole("button", { name: "查看全表", exact: true })).toBeFocused();

      // Picture: a visible way in, and its description beside it.
      await expect(page.locator(".image-caption")).toHaveText("托盘 4 到 5 的偏差为 -5.1%");
      await page.getByRole("button", { name: "放大查看：托盘 4 到 5 的偏差为 -5.1%", exact: true }).click();
      await expect(page.getByRole("dialog", { name: "文章图片" })).toContainText("-5.1%");
      await page.getByRole("dialog", { name: "文章图片" }).getByRole("button", { name: "关闭", exact: true }).click();

      for (const width of [320, 768, 1080, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
      }
      expect(errors).toEqual([]);
    } finally {
      await content.cleanup();
    }
  });
}

test("a public article is complete without scripts", async ({ browser, context, baseURL }) => {
  test.slow();
  const content = new ContentHarness(context.request, baseURL!);
  const quiet = await browser.newContext({ baseURL, ignoreHTTPSErrors: true, javaScriptEnabled: false });
  try {
    const doc = await content.action(
      await content.create({ ...sampleContent("没有脚本", source(await content.uploadImage())), visibility: "public" }),
      "publish",
    );
    const page = await quiet.newPage();
    // The public index is a short-lived copy, so a new article may take a moment.
    await expect.poll(async () => (await page.goto(`/blog/${doc.id}/`))?.status(), { timeout: 40000 }).toBe(200);
    const body = page.locator(".prose");
    await expect(body).toContainText("RoundTrip(r *http.Request)");
    await expect(body).toContainText("flowchart TD");
    await expect(body).toContainText("\\frac{QK^T}{\\sqrt{d}}");
    await expect(body).toContainText("440.77 / 436.52");
    await expect(body.locator("img")).toHaveAttribute("width", /\d+/);
    await expect(page.locator(".prose button")).toHaveCount(0);
  } finally {
    await quiet.close();
    await content.cleanup();
  }
});
