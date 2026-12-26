import { test as authenticatedTest, expect } from "./fixtures";
import { ContentHarness, sampleContent, uniqueName, unwrap } from "./content-helpers";
import type { Workspace } from "../../src/lib/workspaces";

const test = authenticatedTest.extend<{ content: ContentHarness }>({
  content: async ({ context, baseURL }, use) => {
    const content = new ContentHarness(context.request, baseURL || "");
    try { await use(content); } finally { await content.cleanup(); }
  },
});

test("a printed article is its text in dark ink, without controls", async ({ page, content }) => {
  const output = Array.from({ length: 40 }, (_, index) => `第 ${index} 行输出`).join("\n");
  const article = await content.action(await content.create(sampleContent("打印", `## 一节\n\n正文段落。\n\n\`\`\`bash\necho ${"很长的一行 ".repeat(40)}\n\`\`\`\n\n\`\`\`text\n${output}\n\`\`\`\n\n${"撑开高度。\n\n".repeat(40)}\`\`\`mermaid\nflowchart LR\n  A[请求] --> B[回到池子]\n\`\`\``)), "publish");
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto(`/articles/${article.id}/`);
  await expect(page.locator("#article-body")).toContainText("正文段落");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.evaluate(() => window.dispatchEvent(new Event("beforeprint")));
  await page.emulateMedia({ media: "print", colorScheme: "dark" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  for (const part of [".skip-link", ".site-header", ".site-footer", ".reader-toolbar", ".quick-capture-fab", ".code-copy", ".article-end", ".next-article", ".toc-sidebar", ".mobile-toc"])
    for (const element of await page.locator(part).all()) await expect(element, part).toBeHidden();
  await expect(page.locator("#live-title")).toBeVisible();
  await expect(page.locator("#article-body")).toContainText("第 39 行输出");
  // A diagram further down has not been drawn; its definition is printed instead.
  await expect(page.locator(".diagram-widget .widget-loading")).toBeHidden();
  await expect(page.locator(".diagram-widget .widget-source pre")).toBeVisible();
  const wide = await page.locator("#article-body pre").evaluateAll((blocks) => blocks.filter((block) => !block.getClientRects().length || block.scrollWidth > block.clientWidth + 1 ||
    block.querySelector("code")!.getBoundingClientRect().right > block.getBoundingClientRect().right - 8).length);
  expect(wide).toBe(0);
  await page.emulateMedia({ media: "screen", colorScheme: "dark" });
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.locator(".site-header")).toBeVisible();
  // Afterwards it is drawn, in the reader's own colours, and stays put through the next print.
  await expect(page.locator(".diagram-widget svg")).toHaveCount(1);
  await page.waitForTimeout(100);
  await page.evaluate(() => { document.querySelector(".diagram-widget svg")!.setAttribute("data-kept", ""); window.dispatchEvent(new Event("beforeprint")); });
  await page.waitForTimeout(100);
  await expect(page.locator(".diagram-widget svg[data-kept]")).toHaveCount(1);
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await page.waitForTimeout(300);
  await expect(page.locator(".diagram-widget svg[data-kept]")).toHaveCount(1);
});

test("the account table scrolls by itself instead of widening the page", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto("/account/");
  await expect(page.locator("#account-rows tr").first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  const table = page.getByRole("region", { name: "账号列表" });
  await table.focus();
  await expect(table).toBeFocused();
});

test("readers are not told about routes they cannot have", async ({ page }) => {
  await page.route("**/auth/session", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({ response, json: { ...body, role: "reader", user: body.user && { ...body.user, role: "reader" } } });
  });
  let asked = 0;
  page.on("request", (request) => { if (request.url().endsWith("/api/learning-paths")) asked++; });
  await page.goto("/search/");
  await expect(page.locator("html")).toHaveAttribute("data-role", "reader");
  await page.waitForTimeout(600);
  await expect(page.locator("#passage-facet-retry")).toBeHidden();
  await expect(page.locator("#passage-facet-status")).toHaveText("");
  await expect(page.locator("#passage-path")).toBeHidden();
  await expect(page.locator("#passage-category")).toBeVisible();
  expect(asked).toBe(0);
});

test("a failed topic list says so and recovers", async ({ page }) => {
  let fail = true;
  await page.route("**/api/workspaces", (route) => fail ? route.fulfill({ status: 503, json: { ok: false, message: "服务暂时不可用" } }) : route.continue());
  await page.goto("/workspaces/");
  await expect(page.locator("#ws-list")).toContainText("主题没有读取成功");
  await expect(page.locator("#ws-list")).not.toContainText("正在读取");
  fail = false;
  await page.getByRole("button", { name: "重新读取主题" }).click();
  await expect(page.locator("#ws-list")).not.toContainText("没有读取成功");
});

test("an address past the last result opens the last page", async ({ page, content }) => {
  const word = uniqueName("末页词").replace(/[^\p{L}\p{N}]/gu, "");
  await content.action(await content.create(sampleContent("末页", Array.from({ length: 15 }, (_, index) => `第 ${index} 段 ${word}`).join("\n\n"))), "publish");
  await page.goto(`/search/?q=${word}&offset=600`);
  await expect(page.locator("#passage-status")).toContainText("找到 15 个片段 · 当前 13–15");
  await expect(page.locator(".passage-result")).toHaveCount(3);
  await expect(page).toHaveURL(/offset=12/);
  await expect(page.locator("#passage-next")).toBeDisabled();
});

test("documents that can come back are told apart from those that cannot", async ({ page, context, content }) => {
  const headers = { Origin: content.origin };
  const [trashed, deleted] = [await content.create(sampleContent("可恢复", "x")), await content.create(sampleContent("找不回", "x"))];
  const topic = await unwrap<Workspace>(await context.request.post("/api/workspaces", { headers, data: { title: uniqueName("混合"), description: "", documentIds: [], questions: [], positions: [] } }));
  await page.goto(`/workspaces/?id=${topic.id}`);
  await expect(page.locator("#ws-title")).toHaveValue(topic.title);
  for (const { title } of [trashed, deleted]) {
    await page.locator("#ws-document-search").fill(title);
    await page.getByRole("button", { name: new RegExp(title) }).first().click();
  }
  await content.action(trashed, "trash");
  const gone = await content.action(deleted, "trash");
  await context.request.delete(`/api/documents/${deleted.id}`, { headers, data: { version: gone.version } });
  await page.locator("#ws-save").click();
  await expect(page.locator("#ws-unavailable-text")).toContainText(`《${trashed.title}》在垃圾箱里，《${deleted.title}》已永久删除`);
  await context.request.delete(`/api/workspaces/${topic.id}`, { headers, data: { version: topic.version } });
});

test("lists do not jump while they load", async ({ page, content }) => {
  await content.action(await content.create(sampleContent("稳定", "正文")), "publish");
  await page.addInitScript(() => {
    (window as unknown as { shifts: number[] }).shifts = [];
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) (window as unknown as { shifts: number[] }).shifts.push((entry as unknown as { value: number }).value);
    }).observe({ type: "layout-shift", buffered: true });
  });
  await page.route("**/api/**", async (route) => { await new Promise((resolve) => setTimeout(resolve, 250)); await route.continue(); });
  for (const path of ["/articles/", "/learn/"]) {
    await page.goto(path);
    await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
    await page.waitForTimeout(400);
    const total = await page.evaluate(() => (window as unknown as { shifts: number[] }).shifts.reduce((sum, value) => sum + value, 0));
    expect(total, path).toBeLessThan(0.1);
  }
});
