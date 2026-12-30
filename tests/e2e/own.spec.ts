import AxeBuilder from "@axe-core/playwright";
import type { BrowserContext, Page } from "@playwright/test";
import { test, expect, establishSession } from "./fixtures";
import { ContentHarness, sampleContent } from "./content-helpers";

test.describe.configure({ mode: "serial" });
const PART = "这一段正文够长，读的人会从中间离开，过几天再回来接着看。".repeat(24);
let owner: BrowserContext, content: ContentHarness, id: string;
test.beforeAll(async ({ browser, baseURL }) => {
  test.setTimeout(120000);
  owner = await browser.newContext({ baseURL, ignoreHTTPSErrors: true });
  await establishSession(owner, baseURL);
  content = new ContentHarness(owner.request, baseURL!);
  ({ id } = await content.action(await content.create({ ...sampleContent("own", `先核对网口再看带宽，这一句会被标出来。\n\n## 第一节\n\n${PART}\n\n## 第二节\n\n${PART}\n\n## 第三节\n\n${PART}`), title: "QA 自己的阅读", visibility: "public" }), "publish"));
  const guest = await browser.newContext({ baseURL, ignoreHTTPSErrors: true });
  await expect.poll(async () => (await guest.request.get(`/blog/${id}/`)).status(), { timeout: 45000, intervals: [3000] }).toBe(200);
  await guest.close();
});
test.afterAll(async () => { await content?.cleanup(); await owner?.close(); });

const listen = (page: Page) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => { if (/Content Security Policy|Refused/.test(message.text())) errors.push(message.text()); });
  return errors;
};
const choose = (page: Page, words: string) => page.evaluate((words) => {
  const walk = document.createTreeWalker(document.querySelector(".prose")!, NodeFilter.SHOW_TEXT), range = document.createRange();
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    const at = node.textContent!.indexOf(words);
    if (at < 0) continue;
    range.setStart(node, at); range.setEnd(node, at + words.length);
    getSelection()!.removeAllRanges(); getSelection()!.addRange(range);
    return;
  }
}, words);

test("a visitor keeps, marks, sets the type and comes back, and nothing is sent", async ({ browser, page: like, baseURL }) => {
  const guest = await browser.newContext({ baseURL, ignoreHTTPSErrors: true, viewport: like.viewportSize()!, reducedMotion: "reduce" }), page = await guest.newPage(), errors = listen(page);
  const sent: string[] = [];
  page.on("request", (request) => { if (request.method() !== "GET" || /\/api\//.test(request.url())) sent.push(request.url()); });
  try {
    await page.goto(`/blog/${id}/`);
    const text = await page.locator(".prose").textContent();
    await page.getByRole("button", { name: "收藏" }).click();
    await expect(page.getByRole("button", { name: "已收藏" })).toHaveAttribute("aria-pressed", "true");
    await choose(page, "先核对网口再看带宽");
    await page.getByRole("toolbar", { name: "选中的文字" }).getByRole("button", { name: "记一句" }).click();
    const list = page.getByRole("dialog", { name: "批注" });
    await list.getByRole("textbox").fill("下次先看这里");
    await list.getByRole("button", { name: "完成" }).click();
    await expect(page.getByRole("button", { name: "批注 1" })).toBeVisible();
    expect(await page.evaluate(() => (CSS as unknown as { highlights: Map<string, Set<Range>> }).highlights.get("note")?.size)).toBe(1);
    expect(await page.locator(".prose").textContent()).toBe(text);

    const size = () => page.locator(".prose > p").first().evaluate((node) => getComputedStyle(node).fontSize);
    await page.getByRole("button", { name: "阅读设置" }).click();
    await page.getByRole("dialog", { name: "阅读设置" }).getByRole("button", { name: "特大" }).click();
    expect(await size()).toBe("21px");
    await page.keyboard.press("Escape");

    // Left in the middle of the second part, the article offers to go on there.
    await page.locator(".prose h2").nth(1).evaluate((node) => node.scrollIntoView({ block: "start" }));
    await page.mouse.wheel(0, 200);
    await expect.poll(() => page.evaluate((id) => JSON.parse(localStorage.getItem("asher-visitor-v1") || "{}")[id]?.part, id)).toBe("第二节");
    await page.goto("/blog/me/");
    await expect(page.locator(".go-on")).toContainText("读到：第二节");
    await expect(page.locator(".me-body")).toContainText("下次先看这里");
    await page.goto(`/blog/${id}/`);
    expect(await size()).toBe("21px");
    await page.getByRole("button", { name: /上次读到/ }).click();
    expect(await page.evaluate(() => scrollY)).toBeGreaterThan(200);

    await page.getByRole("button", { name: "标为已读" }).click();
    await page.evaluate((id) => { const all = JSON.parse(localStorage.getItem("asher-visitor-v1")!); all[id].read -= 4 * 86400000; localStorage.setItem("asher-visitor-v1", JSON.stringify(all)); }, id);
    await page.goto("/blog/me/");
    await expect(page.getByRole("heading", { name: "该再看一眼" })).toBeVisible();
    await page.getByRole("button", { name: "还记得" }).click();
    await expect(page.getByRole("heading", { name: "该再看一眼" })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    const found = await new AxeBuilder({ page }).analyze();
    expect(found.violations.map((v) => `${v.id} ${v.nodes[0].target}`)).toEqual([]);
    page.once("dialog", (dialog) => void dialog.accept());
    await page.getByRole("button", { name: "清空这台设备上的记录" }).click();
    await expect(page.locator(".me-body")).toContainText("还没有记录");
    expect(sent).toEqual([]);
    expect(errors).toEqual([]);
  } finally { await guest.close(); }
});

test("an article begun at the desk can be gone on with here", async ({ browser, page: like, baseURL }) => {
  const known = (await (await owner.request.get("/api/reading-state")).json()).data.entries[id]?.fieldRevisions.progress || 0;
  const answer = await owner.request.post("/api/reading-state", { headers: { Origin: content.origin }, data: { operations: [{ opId: crypto.randomUUID(), key: id, base: { progress: known }, patch: { progress: 42 } }] } });
  expect(answer.status()).toBe(200);
  // Another browser of the same reader: it has never opened the article itself.
  const other = await browser.newContext({ baseURL, ignoreHTTPSErrors: true, viewport: like.viewportSize()!, storageState: await owner.storageState() }), page = await other.newPage();
  try {
    await page.goto("/");
    await expect.poll(() => page.evaluate(() => localStorage.getItem("asher-member"))).toMatch(/^[0-9a-f]{32}$/);
    await page.goto("/blog/me/");
    await expect(page.locator(".go-on").filter({ hasText: "QA 自己的阅读" })).toContainText("42%");
    await expect.poll(() => page.evaluate((id) => JSON.parse(localStorage.getItem("asher-own-v1") || "{}")[id]?.title, id)).toBe("QA 自己的阅读");
  } finally { await other.close(); }
});

test("signed in, the same record is at the desk, and signing out leaves none here", async ({ page }) => {
  await page.goto("/");
  await expect.poll(() => page.evaluate(() => localStorage.getItem("asher-member"))).toMatch(/^[0-9a-f]{32}$/);
  await page.goto(`/blog/${id}/`);
  await expect(page.getByRole("link", { name: "在工作台打开" })).toHaveAttribute("href", `/articles/${id}/`);
  await page.getByRole("button", { name: "收藏" }).click();
  await choose(page, "这一句会被标出来");
  await page.getByRole("toolbar", { name: "选中的文字" }).getByRole("button", { name: "高亮" }).click();
  await expect.poll(async () => (await (await page.request.get("/api/reading-state")).json()).data.entries[id]?.bookmarked).toBe(true);
  await expect.poll(async () => (await (await page.request.get(`/api/annotations?documentId=${id}`)).json()).data.annotations.length).toBe(1);
  await page.goto("/blog/me/");
  await expect(page.locator("[data-where]")).toContainText("存在你的账号里");
  await expect(page.getByRole("link", { name: "写作空间" })).toBeVisible();
  await page.goto("/");
  // Really signed out, as somebody would, and everything had been stored: nothing of the account is left in this browser.
  await page.locator("[data-logout]").evaluate((button: HTMLButtonElement) => button.click());
  await expect(page).toHaveURL(/reason=logout$/, { timeout: 20000 });
  await expect.poll(() => page.evaluate(() => Object.keys(localStorage).filter((key) => /^asher-(own|reading-v1|reading-sync-v1|reading-sync-journal|note-drafts|held|member|owner|leaving)/.test(key)))).toEqual([]);
  await page.goto("/blog/me/");
  await expect(page.locator(".me-body")).not.toContainText("这一句会被标出来");
});
