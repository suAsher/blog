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
    // Every heading is named and linked, on a small window as well.
    await page.setViewportSize({ width: 390, height: 844 });
    for (const link of await page.locator(".toc a").all()) await expect(link).toBeVisible();
    await expect(page.locator(".toc a")).toHaveCount(5);
    expect(await page.locator("html").evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(0);
  } finally {
    await quiet.close();
    await content.cleanup();
  }
});

test("long output is shown in part, drawings keep their columns and a wide table keeps its names", async ({ page, browser, context, baseURL }) => {
  test.slow();
  const content = new ContentHarness(context.request, baseURL!);
  const visitor = await browser.newContext({ baseURL, ignoreHTTPSErrors: true, viewport: { width: 390, height: 844 } });
  try {
    const output = Array.from({ length: 40 }, (_, index) => `第 ${index + 1} 行 rank ${index} ok`).join("\n");
    const drawing = "┌────────┐\n│ 网口   │\n│ port 0 │\n└────────┘";
    const table = `| 很长的一行名称，说明这一行量的是什么 | 第一轮 | 第二轮 | 第三轮 |\n|---|---:|---:|---:|\n${Array.from({ length: 4 }, () => "| 同样很长的名称，写着量的是哪一段 | 445.14 Gb/s | 450.41 Gb/s | 362.74 Gb/s |").join("\n")}`;
    const doc = await content.action(await content.create({ ...sampleContent("长输出", `## 输出\n\n\`\`\`text\n${output}\n\`\`\`\n\n## 示意\n\n\`\`\`text\n${drawing}\n\`\`\`\n\n## 表格\n\n${table}\n\n写到 445.14 Gb/s 为止。`), visibility: "public" }), "publish");
    const guest = await visitor.newPage();
    await expect.poll(async () => (await guest.goto(`/blog/${doc.id}/`))?.status(), { timeout: 40000 }).toBe(200);

    const box = guest.locator(".code-container").first(), pre = box.locator("pre"), more = box.getByRole("button", { name: "展开全部 40 行" });
    await expect(more).toHaveAttribute("aria-expanded", "false");
    await expect(pre).toHaveAttribute("tabindex", "0");
    expect(await pre.evaluate((node) => node.scrollHeight - node.clientHeight)).toBeGreaterThan(200);
    // Enlarged, it goes on at the line that was at the top; closed, the page goes on where the sheet was left.
    await pre.evaluate((node) => { const line = parseFloat(getComputedStyle(node.querySelector("code")!).lineHeight); node.scrollTop = line * 12; });
    const first = (within: string) => guest.evaluate((within) => {
      const area = document.querySelector<HTMLElement>(within)!, code = area.querySelector("code")!, node = document.createTreeWalker(code, NodeFilter.SHOW_TEXT).nextNode() as Text, edge = area.getBoundingClientRect().top + 14, range = document.createRange();
      let from = 0, at = 0;
      for (const line of node.data.split("\n")) { at++; range.setStart(node, from); range.setEnd(node, from + line.length); if (range.getBoundingClientRect().bottom > edge + 3) return at; from += line.length + 1; }
      return at;
    }, within);
    const line = await first(".code-container pre");
    expect(line).toBeGreaterThan(8);
    await box.locator(".code-view").evaluate((button: HTMLButtonElement) => { button.hidden = false; button.click(); });
    const sheet = guest.locator(".viewer-code pre");
    await expect(sheet.locator(".code-numbers i")).toHaveCount(40);
    expect(Math.abs(await first(".viewer-code pre") - line)).toBeLessThanOrEqual(2);
    await guest.getByRole("button", { name: "放大字号" }).click();
    expect(Math.abs(await first(".viewer-code pre") - line)).toBeLessThanOrEqual(2);
    await sheet.evaluate((node) => { node.scrollTop = 0; });
    await guest.getByRole("button", { name: "关闭" }).click();
    await expect.poll(() => first(".code-container pre")).toBeLessThanOrEqual(3);
    await more.click();
    await expect(box.getByRole("button", { name: "收起" })).toHaveAttribute("aria-expanded", "true");
    expect(await pre.evaluate((node) => node.scrollHeight - node.clientHeight)).toBeLessThanOrEqual(1);
    await expect(pre.locator("code")).toHaveText(output);

    // Every line of a drawing is as wide as its frame, whatever letters it holds.
    const widths = await guest.locator(".is-grid code").evaluate((code) => {
      const node = [...code.childNodes].find((child) => child.nodeType === Node.TEXT_NODE) as Text, found: number[] = [];
      let from = 0;
      for (const line of node.data.trimEnd().split("\n")) { const range = document.createRange(); range.setStart(node, from); range.setEnd(node, from + line.length); found.push(range.getBoundingClientRect().width); from += line.length + 1; }
      return found;
    });
    expect(widths).toHaveLength(4);
    expect(Math.max(...widths) - Math.min(...widths)).toBeLessThan(2);

    const area = guest.locator(".table-wrap");
    await expect(area).toHaveClass(/pinned/);
    await expect(area).toHaveClass(/more-right/);
    await area.evaluate((node) => { node.scrollLeft = node.scrollWidth; });
    await expect(area).not.toHaveClass(/more-right/);
    await expect(area).toHaveClass(/more-left/);
    await area.scrollIntoViewIfNeeded();
    await expect(area.locator("tbody tr").first().locator("td").first()).toBeInViewport({ ratio: 0.9 });
    await expect(area.locator("tbody tr").first().locator("td").last()).toBeInViewport({ ratio: 0.9 });
    // With room for all of it nothing is held.
    await guest.setViewportSize({ width: 1440, height: 900 });
    await expect(area).not.toHaveClass(/pinned/);

    // A figure and its unit stay on one line; the size and the measure of the text are the agreed ones.
    await expect(guest.locator(".prose > p .nb").last()).toHaveText("445.14 Gb/s");
    const type = await guest.locator(".prose > p").last().evaluate((node) => { const style = getComputedStyle(node); return { size: parseFloat(style.fontSize), line: parseFloat(style.lineHeight) / parseFloat(style.fontSize), measure: parseFloat(style.maxWidth) / parseFloat(style.fontSize) }; });
    expect(type.size).toBeGreaterThanOrEqual(16);
    expect(type.line).toBeGreaterThanOrEqual(1.75);
    expect(type.measure).toBeLessThanOrEqual(42);
  } finally {
    await visitor.close();
    await content.cleanup();
  }
});

test("what is enlarged keeps the fold, the column and the names of the rows", async ({ page, browser, context, baseURL }) => {
  test.slow();
  const content = new ContentHarness(context.request, baseURL!);
  const visitor = await browser.newContext({ baseURL, ignoreHTTPSErrors: true, viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
  try {
    const table = "| 连接上限 | 探测时机 | 取连接 | 拿到连接 | 写完请求 | 收首字节 | 进入服务端 | 复用 | 耗时 |\n|---:|---|---:|---:|---:|---:|---:|---|---:|\n| 1 | 占用中 | 0 ms | 无 | 无 | 无 | 0 | 无连接 | 300 ms |\n| 1 | 释放后 | 0 ms | 0 ms | 0 ms | 0 ms | 1 | 是 | 0 ms |\n| 2 | 占用中 | 0 ms | 0 ms | 0 ms | 0 ms | 1 | 否 | 0 ms |";
    const formula = `$$\n${["GPU", "weights", "KV", "workspace", "graph", "adapters", "fragment", "reserve"].map((name) => `M_{\\mathrm{${name}}}`).join("+")}\n$$`;
    const doc = await content.action(await content.create({ ...sampleContent("放大", `## 代码\n\n\`\`\`go\n${CODE}\n\`\`\`\n\n## 表格\n\n${table}\n\n## 公式\n\n${formula}\n\n结束。`), visibility: "public" }), "publish");
    const guest = await visitor.newPage();
    await expect.poll(async () => (await guest.goto(`/blog/${doc.id}/`))?.status(), { timeout: 40000 }).toBe(200);
    // Folded there means folded: nothing is left to the right, the text is the same.
    const box = guest.locator(".code-container").first();
    await box.getByRole("button", { name: "折行" }).click();
    await box.getByRole("button", { name: "放大查看代码" }).click();
    const sheet = guest.locator(".viewer-code pre"), spare = () => sheet.evaluate((node) => node.scrollWidth - node.clientWidth);
    await expect(guest.locator(".viewer").getByRole("button", { name: "折行" })).toHaveAttribute("aria-pressed", "true");
    for (const press of ["行号", "放大字号", "行号"]) { expect(await spare(), press).toBeLessThanOrEqual(1); await guest.getByRole("button", { name: press, exact: true }).click(); }
    expect(await spare()).toBeLessThanOrEqual(1);
    expect(await sheet.locator("code").textContent()).toBe(`${CODE}\n`);
    await guest.locator(".viewer").getByRole("button", { name: "折行" }).click();
    expect(await spare()).toBeGreaterThan(50);
    await guest.keyboard.press("Escape");
    // The column one was looking at, and which row is which.
    const area = guest.locator(".table-wrap"), full = guest.locator(".viewer-table");
    await area.scrollIntoViewIfNeeded(); await area.evaluate((node) => { node.scrollLeft = node.scrollWidth; });
    await expect.poll(() => area.locator("tbody td").first().evaluate((cell) => { const { content, opacity } = getComputedStyle(cell, "::after"); return content.includes("占用中") && opacity; })).toBe("1");
    await guest.getByRole("button", { name: "查看全表" }).click();
    const last = full.locator("tbody tr").first().locator("td").last();
    await expect(last).toBeInViewport({ ratio: 0.9 });
    await guest.setViewportSize({ width: 844, height: 390 }); await guest.waitForTimeout(300);
    await guest.setViewportSize({ width: 390, height: 844 });
    await expect(last).toBeInViewport({ ratio: 0.9 });
    await guest.keyboard.press("Escape");
    await expect.poll(() => area.evaluate((node) => Math.round(node.scrollWidth - node.clientWidth - node.scrollLeft))).toBeLessThanOrEqual(1);
    // A formula that goes on says so, and can be seen by itself.
    const row = guest.locator(".formula-row");
    await expect(row).toContainText("右侧还有内容");
    await row.getByRole("button", { name: "放大查看公式" }).click();
    await expect(guest.locator(".viewer-formula .katex").first()).toBeVisible();
    await guest.keyboard.press("Escape");
    await expect(row.getByRole("button", { name: "放大查看公式" })).toBeFocused();
  } finally { await content.cleanup(); await visitor.close(); }
});

for (const site of ["blog", "articles"] as const) test(`${site}: words are found in the article, lines and rows are chosen, copied and shared`, async ({ page, browser, context, baseURL }) => {
  test.slow();
  const content = new ContentHarness(context.request, baseURL!), rows = "| 模型 | 输入 token | 输出 token | 首字 P95 |\n|---|---:|---:|---:|\n| 甲 | 128 | 128 | 239.88 ms |\n| 甲二 | 1024 | 1024 | 264.14 ms |\n| 甲三 | 4096 | 1024 | 939.24 ms |\n| 甲四 | 32768 | 1024 | 10363.26 ms |";
  const guests = await browser.newContext({ baseURL, ignoreHTTPSErrors: true, viewport: page.viewportSize()!, reducedMotion: "reduce" }), guest = site === "blog" ? await guests.newPage() : page;
  await copies(guest);
  try {
    const errors: string[] = []; guest.on("pageerror", (error) => errors.push(error.message));
    const doc = await content.action(await content.create({ ...sampleContent("查找选行对照", `## 开头\n\n先看 KV Cache。\n\n${"一段很长的话。".repeat(120)}\n\n## 代码\n\n\`\`\`go\n${CODE}\n\`\`\`\n\n## 表格\n\n${rows}\n\n${"又一段话。".repeat(120)}\n\n## 结尾\n\n最后再说一次 ｋｖ　cache，和逐行说明。`), visibility: "public" }), "publish");
    await expect.poll(async () => (await guest.goto(`/${site}/${doc.id}/`))?.status(), { timeout: 40000 }).toBe(200);
    const body = guest.locator(site === "blog" ? ".prose" : "#article-body"), tool = body.locator(".code-pick").first();
    await expect(tool).toBeAttached({ timeout: 20000 });

    /* Finding */
    await guest.keyboard.press("s");
    const look = guest.getByRole("search", { name: "本文查找" }), field = look.getByRole("searchbox");
    await expect(field).toBeFocused();
    await field.fill("kv cache");
    await expect(look.getByRole("status")).toHaveText("1 / 2");
    const top = await guest.evaluate(() => scrollY);
    await field.press("Enter");
    await expect(look.getByRole("status")).toHaveText("2 / 2");
    await expect.poll(() => guest.evaluate(() => scrollY)).toBeGreaterThan(top + 300);
    await expect(body.getByText("最后再说一次")).toBeInViewport();
    if (await look.locator(".look-list").isHidden()) await look.getByRole("button", { name: "列表" }).click();
    await expect(look.locator(".look-head")).toHaveText(["开头", "结尾"]);
    await field.fill("unexpected");
    await expect(look.locator(".look-list small")).toHaveText("代码 1 · 第 5 行");
    await field.fill("没有这个词"); await expect(look.getByRole("status")).toHaveText("没有");
    await field.fill("逐行说明"); await expect(look.getByRole("status")).toHaveText("1 / 61");
    await field.press("Escape");
    await expect(look).toHaveCount(0);
    await guest.getByRole("button", { name: "回到查找前的位置" }).click();
    await expect.poll(() => guest.evaluate(() => scrollY)).toBe(0);

    /* Lines */
    const box = guest.locator(".code-container").first(), strip = box.locator(".line-strip");
    await box.evaluate((node) => scrollBy({ top: node.getBoundingClientRect().top - 140, behavior: "instant" }));
    await tool.evaluate((button: HTMLButtonElement) => button.click());
    const rail = box.getByRole("slider", { name: /选行/ });
    await expect(rail).toBeFocused();
    const spot = async (line: number) => { const at = (await box.locator(".code-numbers > i").nth(line - 1).boundingBox())!; return [at.x + at.width / 2, at.y + at.height / 2] as const; };
    await guest.mouse.move(...await spot(3)); await guest.mouse.down(); await guest.mouse.move(...await spot(6), { steps: 5 }); await guest.mouse.up();
    await expect(rail).toHaveAttribute("aria-valuetext", "第 3–6 行");
    await guest.keyboard.press("Shift+ArrowUp");
    await expect(rail).toHaveAttribute("aria-valuetext", "第 3–5 行");
    expect(await guest.evaluate(() => String(getSelection()))).toBe("");
    await strip.getByRole("button", { name: "复制这几行" }).click();
    expect(await copied(guest)).toBe(CODE.split("\n").slice(2, 5).join("\n"));
    await strip.getByRole("button", { name: "复制链接" }).click();
    await expect.poll(() => copied(guest)).toContain("#code-1.L3-5.");
    const link = new URL((await copied(guest))!);
    expect(link.search).toBe("");
    // Refused, the address is there to be copied by hand.
    await guest.evaluate(() => { (window as unknown as { refuse?: boolean }).refuse = true; });
    await strip.getByRole("button").nth(1).click();
    await expect(strip.locator(".line-address")).toContainText("#code-1.L3-5.");
    await guest.evaluate(() => { (window as unknown as { refuse?: boolean }).refuse = false; });
    await rail.press("Escape"); await expect(strip).toBeHidden(); await expect(box.locator(".code-numbers")).toHaveCount(0);

    /* The same lines, larger; and opened from the link. */
    await guest.goto("about:blank"); await guest.goto(link.pathname + link.hash);
    await expect(strip.locator("b")).toContainText("第 3–5 行", { timeout: 20000 });
    await expect(box.locator(".code-picked")).toBeInViewport();
    await expect(guest.locator(".line-say")).toHaveCount(0);
    await box.locator(".code-view").evaluate((button: HTMLButtonElement) => { button.hidden = false; button.click(); });
    await expect(guest.locator(".viewer .line-strip b")).toContainText("第 3–5 行");
    await guest.keyboard.press("Escape"); await expect(guest.locator(".viewer")).toBeHidden();
    // The window takes its own step of the history back before the page is left.
    await expect.poll(() => guest.evaluate(() => Boolean(history.state?.asherViewer))).toBe(false);
    // The text was changed since: that is said, and the lines are not passed off as the old ones.
    await guest.goto("about:blank"); await guest.goto(link.pathname + link.hash.replace(/.{7}$/, "0000000"));
    await expect(guest.locator(".line-say")).toContainText("改过", { timeout: 20000 });

    /* Rows */
    const table = guest.locator(".table-box");
    await table.getByRole("button", { name: "选行对照" }).click();
    const view = guest.locator(".viewer"), lay = view.getByRole("button", { name: "对照这两行" });
    await expect(lay).toBeDisabled();
    await view.getByRole("row", { name: /4096/ }).click(); await view.getByRole("checkbox").nth(1).check();
    await expect(view.locator(".line-strip b")).toHaveText("已选 2 行");
    await view.getByRole("button", { name: "复制所选" }).click();
    expect(await copied(guest)).toBe("模型\t输入 token\t输出 token\t首字 P95\n甲二\t1024\t1024\t264.14 ms\n甲三\t4096\t1024\t939.24 ms");
    await lay.click();
    await expect(view.locator(".pair-sum")).toHaveText("2 项不同：输入 token、首字 P95");
    await expect(view.locator(".row-pair tbody tr")).toHaveCount(3);
    await view.getByRole("button", { name: "只看不同的" }).click();
    await expect(view.locator(".row-pair tbody tr:visible")).toHaveCount(2);
    await view.getByRole("button", { name: "复制对照" }).click();
    expect(await copied(guest)).toBe("项目\t甲二\t甲三\n输入 token\t1024\t4096\n首字 P95\t264.14 ms\t939.24 ms");
    await view.getByRole("button", { name: "换两行" }).click();
    await expect(view.locator(".line-strip b")).toHaveText("选两行来对照");
    await guest.keyboard.press("Escape");
    expect(await table.locator("input").count()).toBe(0);
    expect(errors).toEqual([]);
  } finally { await content.cleanup(); await guests.close(); }
});
