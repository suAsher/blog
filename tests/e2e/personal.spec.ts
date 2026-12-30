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
    await expect(page.locator("[data-enter]")).toHaveText(`reader-${tag}`);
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

/* What the report on 2.2.0 found, as it was found. */
const LEAD = `${Array.from({ length: 14 }, (_, n) => `第 ${n + 1} 段。${"这里还没有小标题，读的人在中间离开。".repeat(14)}`).join("\n\n")}\n\n## 很后面的小节\n\n${PART}`;
const readTo = async (page: Page, share: number) => {
  await page.evaluate((share) => { const box = document.querySelector(".prose")!.getBoundingClientRect(); scrollTo(0, scrollY + box.top + box.height * share); }, share);
  await page.mouse.move(300, 400);
  for (let i = 0; i < 6; i++) { await page.mouse.wheel(0, 120); await page.waitForTimeout(60); }
  await page.waitForTimeout(900);
};
const own = (page: Page, key: string) => page.evaluate((key) => { const all = { ...JSON.parse(localStorage.getItem("asher-visitor-v1") || "{}"), ...JSON.parse(localStorage.getItem("asher-own-v1") || "{}") }; return all[key]; }, key);

test("what was open for one account is gone when another signs in", async ({ browser, page: like, baseURL }) => {
  const { context, page } = await newBrowser(browser, like, baseURL);
  try {
    await page.goto(`/login/?next=${encodeURIComponent(`/blog/${id}/`)}`);
    await signIn(page, "reader");
    await page.getByRole("button", { name: /^批注/ }).click();
    await expect(page.getByRole("dialog", { name: "批注" })).toContainText("先核对网口再看带宽");
    const mine = await context.newPage();
    await mine.goto("/blog/me/");
    await expect(mine.locator(".me-body")).toContainText("先核对网口再看带宽");
    const third = await context.newPage();
    await signOut(third);
    await expect(third).toHaveURL(/reason=logout/);
    await expect.poll(() => third.evaluate(() => Object.keys(localStorage).filter((key) => /^asher-(own|reading)/.test(key) && !/epoch/.test(key)))).toEqual([]);
    for (const old of [page, mine]) await expect(old.locator("body")).not.toContainText("读者的话");
    await expect(page.getByRole("dialog", { name: "批注" })).toHaveCount(0);
    await expect(mine.locator(".me-body")).not.toContainText("先核对网口再看带宽");
    await expect(mine.locator("[data-where]")).toContainText("还没有登录");
    await signIn(third, "editor");
    await expect(mine.locator("[data-where]")).toContainText("已登录");
    await expect(mine.locator(".me-body")).not.toContainText("先核对网口再看带宽");
  } finally { await context.close(); }
});

test("going on takes nobody further, and finds the paragraph where there is no heading", async ({ browser, page: like, baseURL }) => {
  test.slow();
  const long = (await content.action(await content.create({ ...sampleContent("长引言", LEAD), title: "QA 长引言", visibility: "public" }), "publish")).id;
  const { context, page } = await newBrowser(browser, like, baseURL);
  try {
    await expect.poll(async () => (await page.request.get(`/blog/${long}/`)).status(), { timeout: 45000, intervals: [3000] }).toBe(200);
    await page.goto(`/blog/${long}/`);
    await readTo(page, 0.4);
    const first = await own(page, long), y = await page.evaluate(() => scrollY);
    expect(first.progress).toBeGreaterThan(25);
    expect(first.part).toBeUndefined();
    for (let round = 0; round < 3; round++) {
      await page.goto("/blog/me/");
      await expect(page.locator(".go-on")).toContainText(`${first.progress}%`);
      await page.locator(".go-on").click();
      await expect(page).toHaveURL(new RegExp(`/blog/${long}/$`));
      await expect.poll(async () => Math.abs(await page.evaluate(() => scrollY) - y)).toBeLessThan(6);
      await page.setViewportSize({ width: like.viewportSize()!.width, height: like.viewportSize()!.height - 60 });
      await page.waitForTimeout(1600);
      await page.setViewportSize(like.viewportSize()!);
      await page.waitForTimeout(900);
      expect((await own(page, long)).progress).toBe(first.progress);
    }
    // A jump into the text is not reading either.
    await page.evaluate(() => { (document.querySelector(".prose h2") as HTMLElement).scrollIntoView(); });
    await page.waitForTimeout(1000);
    expect((await own(page, long)).progress).toBe(first.progress);
  } finally { await context.close(); }
});

test("without a connection the page says so, and stores by itself when it is back", async ({ browser, page: like, baseURL }) => {
  const { context, page } = await newBrowser(browser, like, baseURL);
  try {
    await page.goto(`/login/?next=${encodeURIComponent(`/blog/${other}/`)}`);
    await signIn(page, "editor");
    await expect(page.getByRole("link", { name: "在工作台打开" })).toBeVisible();
    const before = Boolean((await state(page))[other]?.bookmarked);
    await context.setOffline(true);
    await page.getByRole("button", { name: before ? "已收藏" : "收藏", exact: true }).click();
    await mark(page, "先核对网口再看带宽");
    await expect(page.locator(".r-saved")).toContainText("断网了");
    await context.setOffline(false);
    await expect(page.locator(".r-saved")).toContainText("已存到账号", { timeout: 15000 });
    expect(Boolean((await state(page))[other]?.bookmarked)).toBe(!before);
    expect((await (await page.request.get(`/api/annotations?documentId=${other}`)).json()).data.annotations).toHaveLength(1);
  } finally { await context.close(); }
});

test("two devices: changes arrive, a clash is asked about, a deletion can be taken back", async ({ browser, page: like, baseURL }) => {
  test.slow();
  const first = await newBrowser(browser, like, baseURL), second = await newBrowser(browser, like, baseURL);
  const notesOf = async (page: Page) => (await (await page.request.get(`/api/annotations?documentId=${other}`)).json()).data.annotations as { body: string }[];
  try {
    for (const { page } of [first, second]) {
      await page.goto(`/login/?next=${encodeURIComponent(`/blog/${other}/`)}`);
      await signIn(page, "editor");
      await expect(page.getByRole("button", { name: "批注 1" })).toBeVisible();
    }
    const list = (page: Page) => page.getByRole("dialog", { name: "批注" });
    for (const { page } of [first, second]) await page.getByRole("button", { name: "批注 1" }).click();
    const write = async (page: Page, words: string) => { await list(page).getByRole("textbox").fill(words); await list(page).getByRole("textbox").blur(); };
    await write(first.page, "第一台写的");
    await expect.poll(async () => (await notesOf(first.page))[0].body).toBe("第一台写的");
    await write(second.page, "第二台写的");
    // Nothing was written over, and nothing was doubled behind the reader's back.
    await expect(list(second.page)).toContainText("两台设备上都改过");
    await expect(list(second.page)).toContainText("第一台写的");
    expect((await notesOf(first.page)).map((one) => one.body)).toEqual(["第一台写的"]);
    await list(second.page).getByRole("button", { name: "保存合并后的文字" }).click();
    await expect.poll(async () => (await notesOf(first.page)).map((one) => one.body)).toEqual(["第二台写的\n第一台写的"]);
    // The other one hears of it when it is looked at again.
    await first.page.waitForTimeout(3100);
    await first.page.evaluate(() => dispatchEvent(new Event("focus")));
    await expect(list(first.page).getByRole("textbox")).toHaveValue("第二台写的\n第一台写的", { timeout: 10000 });

    await list(first.page).getByRole("button", { name: "删除" }).click();
    await expect(list(first.page)).toContainText("选中正文里的一句话");
    await expect.poll(() => notesOf(first.page)).toHaveLength(0);
    await first.page.getByRole("button", { name: "撤销" }).click();
    await expect.poll(() => notesOf(first.page)).toHaveLength(1);
    await list(first.page).getByRole("button", { name: "删除" }).click();
    await expect.poll(() => notesOf(first.page)).toHaveLength(0);
    await first.page.goto("/blog/me/");
    await first.page.getByText(/批注回收站，\d+ 条/).click();
    await first.page.getByRole("button", { name: "恢复" }).first().click();
    await expect.poll(() => notesOf(first.page)).toHaveLength(1);
  } finally { await first.context.close(); await second.context.close(); }
});

test("a mark in the list leads to its sentence", async ({ browser, page: like, baseURL }) => {
  const { context, page } = await newBrowser(browser, like, baseURL);
  try {
    await page.goto(`/blog/${id}/`);
    await mark(page, "先核对网口再看带宽");
    await readTo(page, 0.6);
    await page.goto("/blog/me/");
    await page.locator(".is-notes a").first().click();
    const sentence = page.locator(".prose p").first();
    await expect(sentence).toBeInViewport();
    await page.waitForTimeout(1500);
    await expect(sentence).toBeInViewport();
  } finally { await context.close(); }
});

test("a visitor's record brings its place and route into the account", async ({ browser, page: like, baseURL }) => {
  const { context, page } = await newBrowser(browser, like, baseURL);
  try {
    await page.goto(`/blog/${id}/?trail=qa-route&step=abcd1234`);
    await page.evaluate(() => history.replaceState(null, "", `${location.pathname}?trail=qa-route&step=abcd1234`));
    await readTo(page, 0.5);
    // No such route here, so the page has dropped it; one that exists is kept the same way.
    await page.evaluate((id) => { const all = JSON.parse(localStorage.getItem("asher-visitor-v1")!); Object.assign(all[id], { trail: "helm", by: "abcd1234" }); localStorage.setItem("asher-visitor-v1", JSON.stringify(all)); }, id);
    const kept = await own(page, id);
    await page.goto(`/login/?next=${encodeURIComponent("/blog/me/")}`);
    await signIn(page, "editor");
    await page.getByRole("button", { name: "并入我的账号" }).click();
    await expect.poll(async () => (await (await page.request.get("/api/places")).json()).data.visits[id]).toMatchObject({ trail: "helm", step: "abcd1234", mark: kept.mark, block: kept.block });
  } finally { await context.close(); }
});

test("everything can be taken along in a file, and is looked at before it comes back", async ({ browser, page: like, baseURL }) => {
  const from = await newBrowser(browser, like, baseURL), to = await newBrowser(browser, like, baseURL);
  try {
    await from.page.goto(`/login/?next=${encodeURIComponent("/blog/me/")}`);
    await signIn(from.page, "reader");
    await expect(from.page.locator(".me-body")).toContainText("先核对网口再看带宽");
    const saved = from.page.waitForEvent("download");
    await from.page.getByRole("button", { name: "导出全部学习数据" }).click();
    const path = await (await saved).path(), data = JSON.parse((await import("node:fs")).readFileSync(path, "utf8"));
    expect(data.notes[0]).toMatchObject({ articleId: id, quote: { exact: "先核对网口再看带宽" } });
    expect(data.articles.find((one: { id: string }) => one.id === id)).toMatchObject({ bookmarked: true, read: true });
    await to.page.goto(`/blog/${id}/`);
    await to.page.getByRole("button", { name: "收藏", exact: true }).click();
    await to.page.goto("/blog/me/");
    const pick = to.page.waitForEvent("filechooser");
    await to.page.getByRole("button", { name: "导入", exact: true }).click();
    await (await pick).setFiles(path);
    const box = to.page.getByRole("dialog", { name: "导入前看一眼" });
    await expect(box.getByRole("row", { name: /^文章/ })).toContainText("1");
    await expect(box).toContainText("不一致的怎么办");
    await box.getByRole("button", { name: "导入", exact: true }).click();
    await expect(box).toHaveCount(0);
    await expect(to.page.locator(".me-body")).toContainText("先核对网口再看带宽");
    expect((await own(to.page, id)).read).toBeTruthy();
  } finally { await from.context.close(); await to.context.close(); }
});

test("the public pages say who is signed in, and lead out again", async ({ browser, page: like, baseURL }) => {
  const { context, page } = await newBrowser(browser, like, baseURL);
  try {
    await page.goto(`/login/?next=${encodeURIComponent(`/blog/${id}/`)}`);
    await signIn(page, "reader");
    await expect(page.locator(".foot")).not.toContainText("登录学习");
    await expect(page.locator('.foot a[href^="/login/"]')).toHaveCount(0);
    const enter = page.locator("[data-enter]");
    await expect(enter).toHaveAttribute("aria-label", new RegExp(`reader-${tag}，读者`));
    await enter.click();
    const menu = page.getByRole("menu");
    await expect(menu).toHaveAttribute("data-head", `reader-${tag} · 读者`);
    await menu.getByRole("menuitem", { name: "退出登录" }).click();
    await expect(page).toHaveURL(new RegExp(`/blog/${id}/`), { timeout: 20000 });
    await expect(enter).toHaveText("登录");
    expect((await (await page.request.get("/auth/session")).json()).authenticated).toBe(false);
  } finally { await context.close(); }
});

test("a mark is listed even when nothing else is known of its article", async ({ browser, page: like, baseURL }) => {
  test.slow();
  const { context, page } = await newBrowser(browser, like, baseURL);
  const lone = (await content.action(await content.create({ ...sampleContent("只有批注", "只在工作台里标过这一句，没有别的记录。"), title: "QA 只有批注", visibility: "public" }), "publish")).id;
  try {
    await page.goto(`/login/?next=${encodeURIComponent("/library/")}`);
    await signIn(page, "reader");
    expect((await page.request.post("/api/annotations", { headers: { Origin: content.origin }, data: { documentId: lone, quote: { exact: "只在工作台里标过这一句", prefix: "", suffix: "" }, body: "孤零零的一条" } })).status()).toBe(201);
    await expect.poll(async () => Boolean((await (await page.request.get("/blog/me/titles.json")).json())[lone]), { timeout: 75000, intervals: [3000] }).toBe(true);
    await page.goto("/blog/me/");
    await expect(page.locator(".is-notes")).toContainText("孤零零的一条");
  } finally { await context.close(); }
});
