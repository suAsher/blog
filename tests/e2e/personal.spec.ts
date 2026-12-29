import type { Browser, BrowserContext, Page } from "@playwright/test";
import { test, expect, establishSession } from "./fixtures";
import { ContentHarness, sampleContent } from "./content-helpers";

/** One browser, several people: what each has read, kept and marked is theirs. */
test.describe.configure({ mode: "serial" });
test.skip(process.env.BLOG_TEST_LOCAL_AUTH !== "1", "Creates accounts of its own.");
const PART = "这一段正文够长，读的人会从中间离开，过几天再回来接着看。".repeat(24);
const people: Record<string, string> = {};
let owner: BrowserContext, content: ContentHarness, id: string, other: string, tag: string;
test.beforeAll(async ({ browser, baseURL }, info) => {
  test.setTimeout(120000);
  tag = `${info.project.name}-${Date.now().toString(36)}`;
  owner = await browser.newContext({ baseURL, ignoreHTTPSErrors: true });
  await establishSession(owner, baseURL);
  content = new ContentHarness(owner.request, baseURL!);
  const make = async (title: string) => (await content.action(await content.create({ ...sampleContent(title, `先核对网口再看带宽，这一句会被标出来。\n\n## 第一节\n\n${PART}\n\n## 第二节\n\n${PART}\n\n## 第三节\n\n${PART}`), title, visibility: "public" }), "publish")).id;
  id = await make("QA 各人的记录"); other = await make("QA 另一篇");
  for (const role of ["reader", "editor"]) {
    const answer = await owner.request.post("/api/users", { headers: { Origin: content.origin }, data: { username: `${role}-${tag}`, role, password: `password of ${role}` } });
    expect(answer.status()).toBe(201);
    people[role] = (await answer.json()).data.id;
  }
  await expect.poll(async () => (await owner.request.get(`/blog/${other}/`)).status(), { timeout: 45000, intervals: [3000] }).toBe(200);
});
test.afterAll(async () => {
  for (const one of Object.values(people)) await owner.request.delete(`/api/users/${one}`, { headers: { Origin: content.origin } });
  await content?.cleanup(); await owner?.close();
});

const newBrowser = async (browser: Browser, like: Page, baseURL?: string) => {
  const context = await browser.newContext({ baseURL, ignoreHTTPSErrors: true, viewport: like.viewportSize()! });
  return { context, page: await context.newPage() };
};
const signIn = async (page: Page, role: string) => {
  await page.getByLabel("账号", { exact: true }).fill(`${role}-${tag}`);
  await page.getByLabel("密码", { exact: true }).fill(`password of ${role}`);
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await expect(page).not.toHaveURL(/\/login\//);
};
const signOut = async (page: Page) => { await page.goto("/library/"); await page.locator("[data-logout]").evaluate((button: HTMLButtonElement) => button.click()); };
const state = async (page: Page) => (await (await page.request.get("/api/reading-state")).json()).data.entries as Record<string, { bookmarked: boolean; read: boolean; progress: number }>;
const mark = async (page: Page, words: string) => {
  await page.evaluate((words) => {
    const walk = document.createTreeWalker(document.querySelector(".prose")!, NodeFilter.SHOW_TEXT), range = document.createRange();
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      const at = node.textContent!.indexOf(words);
      if (at >= 0) { range.setStart(node, at); range.setEnd(node, at + words.length); getSelection()!.removeAllRanges(); getSelection()!.addRange(range); return; }
    }
  }, words);
  await page.getByRole("toolbar", { name: "选中的文字" }).getByRole("button", { name: "高亮" }).click();
};

test("a reader's record survives signing out, and the next account begins empty", async ({ browser, page: like, baseURL }) => {
  const { context, page } = await newBrowser(browser, like, baseURL);
  const refused: string[] = [];
  page.on("response", (response) => { if (response.status() === 403) refused.push(response.url()); });
  try {
    await page.goto(`/login/?next=${encodeURIComponent(`/blog/${id}/`)}`);
    await signIn(page, "reader");
    await expect(page).toHaveURL(new RegExp(`/blog/${id}/`));
    await page.getByRole("button", { name: "收藏", exact: true }).click();
    await page.getByRole("button", { name: "标为已读" }).click();
    await mark(page, "先核对网口再看带宽");
    await expect.poll(async () => (await state(page))[id]).toMatchObject({ bookmarked: true, read: true, progress: 100 });
    // The desk shows the same, without another word.
    await page.goto("/library/");
    await expect(page.locator(`[data-article-card="${id}"]`)).toBeVisible();
    await page.getByRole("button", { name: "批注", exact: true }).click();
    await expect(page.locator(".library-note")).toContainText("先核对网口再看带宽");
    await signOut(page);
    await expect(page).toHaveURL(/reason=logout/);

    await signIn(page, "editor");
    await page.goto("/library/?tab=read");
    await expect(page.getByRole("heading", { name: "每一次读完，都算一次成长" })).toBeVisible();
    expect(await state(page)).toEqual({});
    await page.goto("/blog/me/");
    await expect(page.locator("[data-where]")).toContainText("存在你的账号里");
    await expect(page.locator(".me-body")).toContainText("还没有记录");
    const drafts = await (await page.request.get("/api/dashboard")).json();
    expect(drafts.data).toMatchObject({ drafts: [], stats: { draft: 0 }, streak: { current: 0 } });
    await signOut(page);
    await expect(page).toHaveURL(/reason=logout/);

    await signIn(page, "reader");
    await page.goto("/blog/me/");
    await expect(page.locator(".me-body")).toContainText("先核对网口再看带宽");
    await expect(page.locator(".me-body")).toContainText("收藏");
    expect(refused).toEqual([]);
  } finally { await context.close(); }
});

test("what could not be sent waits for the same account and is shown to nobody else", async ({ browser, page: like, baseURL }) => {
  const { context, page } = await newBrowser(browser, like, baseURL);
  try {
    await page.goto("/login/");
    await signIn(page, "reader");
    await page.goto(`/blog/${other}/`);
    await expect(page.getByRole("link", { name: "在工作台打开" })).toBeVisible();
    await context.route("**/api/reading-state", (route) => (route.request().method() === "POST" ? route.abort() : route.continue()));
    await page.getByRole("button", { name: "收藏", exact: true }).click();
    await signOut(page);
    const ask = page.getByRole("dialog", { name: "还有记录没有存到账号" });
    await expect(ask).toBeVisible({ timeout: 15000 });
    await ask.getByRole("button", { name: "先退出" }).click();
    await expect(page).toHaveURL(/reason=logout/);
    await context.unroute("**/api/reading-state");
    await signIn(page, "editor");
    await page.goto("/blog/me/");
    await expect(page.locator(".me-body")).toContainText("还没有记录");
    await signOut(page);
    await expect(page).toHaveURL(/reason=logout/);
    await signIn(page, "reader");
    await page.goto("/blog/me/");
    await expect.poll(async () => (await state(page))[other]?.bookmarked).toBe(true);
  } finally { await context.close(); }
});

test("a visitor's record is offered to the account, not taken", async ({ browser, page: like, baseURL }) => {
  const { context, page } = await newBrowser(browser, like, baseURL);
  try {
    await page.goto(`/blog/${id}/`);
    await page.getByRole("button", { name: "收藏", exact: true }).click();
    await page.goto(`/login/?next=${encodeURIComponent("/blog/me/")}`);
    await signIn(page, "editor");
    await expect(page.locator(".own-ask")).toContainText("收藏 1 篇");
    expect(await state(page)).toEqual({});
    await page.getByRole("button", { name: "并入我的账号" }).click();
    await expect.poll(async () => (await state(page))[id]?.bookmarked).toBe(true);
    await expect(page.locator(".own-ask")).toHaveCount(0);
  } finally { await context.close(); }
});

test("another device goes on at the same heading", async ({ browser, page: like, baseURL }) => {
  const first = await newBrowser(browser, like, baseURL), second = await newBrowser(browser, like, baseURL);
  try {
    await first.page.goto(`/login/?next=${encodeURIComponent(`/blog/${other}/`)}`);
    await signIn(first.page, "editor");
    await expect(first.page.getByRole("link", { name: "在工作台打开" })).toBeVisible();
    await first.page.locator(".prose h2").nth(1).evaluate((node) => node.scrollIntoView({ block: "start" }));
    await first.page.mouse.wheel(0, 200);
    await expect.poll(async () => (await (await first.page.request.get("/api/places")).json()).data.visits[other]?.part).toBe("第二节");
    await first.page.goto("/library/");
    await second.page.goto(`/login/?next=${encodeURIComponent(`/blog/${other}/`)}`);
    await signIn(second.page, "editor");
    await second.page.getByRole("button", { name: /上次读到/ }).click();
    expect(await second.page.evaluate(() => scrollY)).toBeGreaterThan(200);
  } finally { await first.context.close(); await second.context.close(); }
});

test("signing in leads back to the lines being read", async ({ browser, page: like, baseURL }) => {
  const { context, page } = await newBrowser(browser, like, baseURL);
  try {
    await page.goto(`/blog/${id}/`);
    await page.locator(".prose h2").nth(1).evaluate((node) => { node.scrollIntoView({ block: "start" }); scrollBy(0, 90); });
    const top = () => page.locator(".prose h2").nth(1).evaluate((node) => node.getBoundingClientRect().top);
    const before = await top();
    await page.locator("[data-enter]").click();
    await expect(page).toHaveURL(/\/login\/\?next=/);
    await signIn(page, "reader");
    await expect(page).toHaveURL(new RegExp(`/blog/${id}/`));
    await expect.poll(async () => Math.abs(await top() - before)).toBeLessThan(40);
    await expect(page.locator("[data-enter]")).toHaveText("工作台");
  } finally { await context.close(); }
});

test("a reader uses the routes and the lab, and is not offered to change them", async ({ browser, page: like, baseURL }) => {
  const made = await owner.request.post("/api/learning-paths", { headers: { Origin: content.origin }, data: { title: `QA 路线 ${tag}`, description: "", accent: "mint", chapters: [{ id: "one", title: "第一章", description: "", documentIds: [id], exercise: "核对一次网口" }] } });
  const path = (await made.json()).data as { id: string; version: number };
  const { context, page } = await newBrowser(browser, like, baseURL);
  try {
    await page.goto(`/login/?next=${encodeURIComponent(`/learn/?id=${path.id}`)}`);
    await signIn(page, "reader");
    await expect(page.getByRole("heading", { name: "第一章" })).toBeVisible();
    await expect(page.getByRole("button", { name: "整理章节" })).toBeHidden();
    await page.getByRole("button", { name: "我已完成这项实践" }).click();
    await expect(page.getByRole("button", { name: /已完成实践/ })).toBeVisible();
    const seen = (await (await owner.request.get(`/api/learning-paths/${path.id}`)).json()).data;
    expect(seen.chapters[0].practiced ?? false).toBe(false);
    await page.goto("/lab/");
    await expect(page).toHaveURL(/\/lab\//);
    await expect(page.getByRole("button", { name: /保存实验草稿/ })).toBeHidden();
  } finally {
    await context.close();
    await owner.request.delete(`/api/learning-paths/${path.id}`, { headers: { Origin: content.origin }, data: { version: path.version } });
  }
});
