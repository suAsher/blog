import { expect, test } from "./fixtures";
import { ContentHarness, sampleContent } from "./content-helpers";

// What is said of an article of which only a part is shown, and what the floating
// bars and a slow answer must not get in the way of.
test.skip(process.env.BLOG_TEST_LOCAL_AUTH !== "1", "Creates articles and changes settings.");
const part = (name: string) => `## ${name}\n\n${`这一段讲${name}。`.repeat(60)}\n\n`;

test("a part that is shown is called a part: in the lists, the contents and the record", async ({ page, browser, baseURL }) => {
  test.slow();
  const content = new ContentHarness(page.request, baseURL!), origin = { Origin: content.origin }, category = `QA${Date.now()}`;
  const before = (await (await page.request.get("/api/visitor")).json()).data.groups as { name: string; state: string }[];
  const visitor = await browser.newContext({ baseURL, ignoreHTTPSErrors: true, viewport: page.viewportSize()!, reducedMotion: "reduce" });
  try {
    let article = await content.create({ ...sampleContent("QA 只开一部分", part("开头") + part("第二节") + part("中间") + part("后来") + part("结尾")), category, tags: ["甲", "乙", "丙", "丁"], visibility: "public" } as never);
    article = await content.action(article, "publish");
    const say = async (state: string) => expect((await page.request.put("/api/visitor", { headers: origin, data: { groups: { [category]: state }, other: "whole" } })).ok()).toBe(true);
    const guest = await visitor.newPage();
    await say("part");
    await guest.goto("/blog/?tag=丁");
    await expect(guest.locator(".rows li").filter({ hasText: "QA 只开一部分" }).locator(".taste")).toHaveText("试读");
    await guest.locator(".rows li a").filter({ hasText: "QA 只开一部分" }).click();
    await expect(guest.locator(".taste-on")).toContainText("登录读全文");
    // The tag one came by is there, though it is the fourth.
    await expect(guest.locator(".p-foot .tags li:visible").first()).toHaveText("丁");

    for (let i = 0; i < 40; i++) { await guest.mouse.wheel(0, 400); await guest.waitForTimeout(40); }
    await expect(guest.locator(".toc a.is-behind .lock").first()).toBeAttached();
    await expect(guest.locator(".toc a.is-behind[aria-current]")).toHaveCount(0);
    await expect(guest.locator(".toc a[aria-current]")).toHaveCount(1);
    await guest.locator("[data-look]").click();
    await guest.getByRole("searchbox", { name: "在试读部分里查找" }).fill("结尾");
    await expect(guest.locator(".look-count")).toHaveText("试读部分没有");
    await guest.keyboard.press("Escape");

    const shown = Number(await guest.locator(".r-tools").getAttribute("data-cut"));
    expect(shown).toBeGreaterThan(5); expect(shown).toBeLessThan(60);
    await expect.poll(() => guest.evaluate((id) => Object.values(localStorage).map((raw) => { try { return JSON.parse(raw)[id]?.progress; } catch { return undefined; } }).find((value) => value !== undefined), article.id)).toBe(shown);
    await guest.goto("/blog/me/");
    await expect(guest.locator(".own-list li").filter({ hasText: "QA 只开一部分" })).toContainText(`试读读完，全文的 ${shown}%`);

    await say("title");
    await guest.goto("/blog/?tag=丁");
    await guest.locator(".rows li a").filter({ hasText: "QA 只开一部分" }).click();
    await expect(guest.locator("[data-look]")).toHaveCount(0);
    await guest.keyboard.press("s");
    await expect(guest.locator(".look-box")).toHaveCount(0);
  } finally {
    await page.request.put("/api/visitor", { headers: origin, data: { groups: Object.fromEntries(before.map((g) => [g.name, g.state])), other: "whole" } });
    await visitor.close();
    await content.cleanup();
  }
});

test("what the keyboard reaches is never under the floating bars", async ({ page, browser, baseURL }) => {
  const content = new ContentHarness(page.request, baseURL!);
  const visitor = await browser.newContext({ baseURL, ignoreHTTPSErrors: true, viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
  try {
    const lines = Array.from({ length: 24 }, (_, i) => `第 ${i + 1} 段，[链接 ${i + 1}](https://example.com/${i})。\n\n\`\`\`go\nfunc line${i}() {}\n\`\`\`\n`).join("\n");
    let article = await content.create({ ...sampleContent("QA 键盘走到底", `## 开头\n\n${lines}`), visibility: "public" } as never);
    article = await content.action(article, "publish");
    const guest = await visitor.newPage();
    await guest.goto(`/blog/${article.id}/`);
    await guest.locator(".prose a").first().focus();
    let stops = 0;
    for (let i = 0; i < 30; i++) {
      await guest.keyboard.press("Tab");
      const clear = () => guest.evaluate(() => {
        const now = document.activeElement as HTMLElement, box = now.getClientRects()[0];
        if (!now.closest(".article") || !box) return "elsewhere";
        const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        return hit && (now.contains(hit) || hit.contains(now)) ? "clear" : `${now.textContent} under ${hit?.className}`;
      });
      await expect.poll(clear).toMatch(/^(?:clear|elsewhere)$/);
      if (await clear() === "clear") stops++;
    }
    expect(stops).toBeGreaterThan(20);
  } finally { await visitor.close(); await content.cleanup(); }
});

test("a second article chosen while the first is still opening is the one that opens", async ({ page, baseURL }) => {
  const content = new ContentHarness(page.request, baseURL!), mark = `QA${Date.now()}`;
  try {
    const one = await content.create({ ...sampleContent(`${mark} 先点的`, "甲") } as never), two = await content.create({ ...sampleContent(`${mark} 后点的`, "乙") } as never);
    await page.goto("/manage/");
    await page.locator("#manage-search").fill(mark);
    const list = page.locator("#document-list");
    await expect(list.getByRole("button")).toHaveCount(2);
    await expect(list).not.toHaveAttribute("aria-busy", "true");
    await page.route(`**/api/documents/${one.id}`, async (route) => { await new Promise((done) => setTimeout(done, 900)); await route.continue(); });
    await list.getByRole("button", { name: /先点的/ }).click();
    await expect(list.getByRole("button", { name: /先点的/ })).toContainText("正在打开…");
    await list.getByRole("button", { name: /后点的/ }).click();
    await expect(page.locator("#document-title")).toHaveValue(two.title);
    await expect(page).toHaveURL(new RegExp(two.id));
    await expect(list.locator(".active")).toContainText("后点的");
    await expect(list).not.toContainText("正在打开…");
  } finally { await content.cleanup(); }
});
