import type { Browser, BrowserContext, Page } from "@playwright/test";
import { test, expect, establishSession } from "./fixtures";
import { ContentHarness, sampleContent } from "./content-helpers";

/** What one has written and read is kept, is shown to nobody else, and says no
 * more than what happened. From the report on 2.4.0, one test for each point. */
test.describe.configure({ mode: "default" });
test.skip(process.env.BLOG_TEST_LOCAL_AUTH !== "1", "Creates accounts of its own.");
const PART = "这一段正文够长，读的人会从中间离开，过几天再回来接着看。".repeat(24);
const people: Record<string, string> = {};
let owner: BrowserContext, content: ContentHarness, tag: string;
const ids: string[] = [];
test.beforeAll(async ({ browser, baseURL }, info) => {
  test.setTimeout(120000);
  tag = `${info.project.name}-${Date.now().toString(36)}`;
  owner = await browser.newContext({ baseURL, ignoreHTTPSErrors: true });
  await establishSession(owner, baseURL);
  content = new ContentHarness(owner.request, baseURL!);
  for (let at = 0; at < 3; at++) {
    const title = `QA 可信 ${"甲乙丙"[at]}`;
    ids.push((await content.action(await content.create({ ...sampleContent(title, `先核对网口再看带宽，这一句会被标出来。\n\n## 第一节\n\n${PART}\n\n## 第二节\n\n${PART}\n\n## 第三节\n\n${PART}`), title, visibility: "public" }), "publish")).id);
  }
  await expect.poll(async () => (await owner.request.get(`/blog/${ids[2]}/`)).status(), { timeout: 45000, intervals: [3000] }).toBe(200);
});
test.afterAll(async () => {
  for (const one of Object.values(people)) await owner.request.delete(`/api/users/${one}`, { headers: { Origin: content.origin } });
  await content?.cleanup(); await owner?.close();
});
let count = 0;
/** An account for one test alone. */
const person = async (role = "reader") => {
  const name = `${role}-${tag}-${++count}`, answer = await owner.request.post("/api/users", { headers: { Origin: content.origin }, data: { username: name, role, password: `password of ${role}` } });
  expect(answer.status()).toBe(201);
  people[name] = (await answer.json()).data.id;
  return { name, password: `password of ${role}` };
};
type Person = Awaited<ReturnType<typeof person>>;
const device = async (browser: Browser, like: Page, baseURL?: string) => {
  const context = await browser.newContext({ baseURL, ignoreHTTPSErrors: true, viewport: like.viewportSize()!, acceptDownloads: true });
  return { context, page: await context.newPage() };
};
const signIn = async (page: Page, who: Person, next = "/blog/me/") => {
  await page.goto(`/login/?next=${encodeURIComponent(next)}`);
  await page.getByLabel("账号", { exact: true }).fill(who.name);
  await page.getByLabel("密码", { exact: true }).fill(who.password);
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await expect(page).not.toHaveURL(/\/login\//);
};
const signOut = async (page: Page) => { await page.goto("/library/"); await page.locator("[data-logout]").evaluate((button: HTMLButtonElement) => button.click()); await expect(page).toHaveURL(/reason=logout/, { timeout: 20000 }); };
const inside = (page: Page) => expect(page.getByRole("link", { name: "在工作台打开" })).toBeVisible({ timeout: 15000 });
const mark = async (page: Page, words: string, act = "高亮") => {
  await page.evaluate((words) => {
    const walk = document.createTreeWalker(document.querySelector(".prose")!, NodeFilter.SHOW_TEXT), range = document.createRange();
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      const at = node.textContent!.indexOf(words);
      if (at >= 0) { range.setStart(node, at); range.setEnd(node, at + words.length); getSelection()!.removeAllRanges(); getSelection()!.addRange(range); return; }
    }
  }, words);
  await page.getByRole("toolbar", { name: "选中的文字" }).getByRole("button", { name: act }).click();
};
const kept = async (page: Page, id: string) => ((await (await page.request.get(`/api/annotations?documentId=${id}`)).json()).data.annotations as { id: string; body: string; version: number }[]);
const add = async (page: Page, id: string, body: string, exact = "先核对网口再看带宽") => (await (await page.request.post("/api/annotations", { headers: { Origin: content.origin }, data: { documentId: id, quote: { exact, prefix: "", suffix: "" }, body, color: "amber" } })).json()).data as { id: string; version: number };
const stored = (page: Page, words: string) => page.evaluate((words) => Object.keys(localStorage).filter((key) => /visitor/.test(key) && localStorage.getItem(key)!.includes(words)), words);
const readTo = async (page: Page, id: string, progress: number) => { const answer = await page.request.post("/api/reading-state", { headers: { Origin: content.origin }, data: { operations: [{ opId: crypto.randomUUID(), key: id, base: { progress: 0 }, patch: { progress } }] } }); expect(answer.ok()).toBe(true); };

test("1. words being written when somebody signs out are shown to nobody else, and come back to the account", async ({ browser, page: like, baseURL }) => {
  const a = await person(), b = await person("editor"), { context, page } = await device(browser, like, baseURL);
  try {
    await signIn(page, a, `/blog/${ids[0]}/`);
    await inside(page);
    await mark(page, "先核对网口再看带宽", "记一句");
    const field = page.locator(".note-row textarea");
    await expect(field).toBeFocused();
    await field.pressSequentially("只有甲能看到的一句");
    const second = await context.newPage();
    await signOut(second);
    await second.goto("/blog/me/");
    await expect(second.locator(".me-body")).toContainText("还没有记录");
    await expect.poll(() => page.locator(".notes-box").count()).toBe(0);
    expect(await stored(second, "只有甲能看到的一句")).toEqual([]);
    await second.reload();
    await expect(second.locator(".me-body")).toContainText("还没有记录");
    await signIn(second, b);
    await expect(second.locator("[data-where]")).toContainText("存在你的账号里");
    await expect(second.locator(".me-body")).not.toContainText("只有甲能看到");
    await signOut(second);
    await signIn(second, a);
    await expect(second.locator(".me-body")).toContainText("只有甲能看到的一句", { timeout: 15000 });
    await expect.poll(async () => (await kept(second, ids[0]))[0]?.body).toBe("只有甲能看到的一句");
  } finally { await context.close(); }
});

test("4. a reader's offline copies are checked like anybody's, and a refusal throws nothing away", async ({ browser, page: like, baseURL }) => {
  const { context, page } = await device(browser, like, baseURL);
  try {
    await signIn(page, await person());
    const answer = await page.request.get(`/api/offline-revisions?ids=${ids[0]}`);
    expect(answer.status()).toBe(200);
    expect((await answer.json()).data.revisions).toEqual([{ id: ids[0], available: true, version: expect.any(Number) }]);
  } finally { await context.close(); }
});

test("5. being taken to a note, a heading or a search hit is not reading", async ({ browser, page: like, baseURL }) => {
  const { context, page } = await device(browser, like, baseURL), state = async () => (await (await page.request.get("/api/reading-state")).json()).data.entries;
  try {
    await signIn(page, await person());
    const note = await add(page, ids[0], "书架里点开");
    await page.goto("/library/?tab=notes");
    await page.locator(".library-note a").click();
    await expect(page.locator(`#annotation-${note.id}`)).toBeInViewport({ timeout: 15000 });
    await page.waitForTimeout(1500);
    await page.mouse.move(300, 400); await page.mouse.wheel(0, 120);
    await page.waitForTimeout(1200);
    await page.goto(`/articles/${ids[1]}/#${encodeURIComponent("第三节")}`);
    await expect(page.locator("#article-body")).toContainText("第三节");
    await page.waitForTimeout(1500);
    await page.goto(`/blog/${ids[2]}/#${encodeURIComponent("第三节")}`);
    await inside(page);
    await page.mouse.move(300, 400); await page.mouse.wheel(0, 170);
    await page.waitForTimeout(1500);
    await page.goto("/blog/me/");
    await page.waitForTimeout(1000);
    const all = await state();
    for (const id of ids) expect(all[id]?.progress || 0, id).toBe(0);
  } finally { await context.close(); }
});

test("6. a note is stored while it is written, and a reload loses nothing", async ({ browser, page: like, baseURL }) => {
  const { context, page } = await device(browser, like, baseURL);
  try {
    await signIn(page, await person(), `/blog/${ids[0]}/`);
    await inside(page);
    await mark(page, "先核对网口再看带宽", "记一句");
    const field = page.locator(".note-row textarea");
    await expect(field).toBeFocused();
    await field.pressSequentially("停下来就会存");
    await expect.poll(async () => (await kept(page, ids[0]))[0]?.body, { timeout: 8000 }).toBe("停下来就会存");
    await expect(page.locator(".note-row")).toContainText("已存到账号");
    await expect(field).toBeFocused();
    // Not even the last words before a reload.
    await field.pressSequentially("，最后几个字也在");
    await page.reload();
    await inside(page);
    await page.getByRole("button", { name: /^批注/ }).click();
    await expect(field).toHaveValue("停下来就会存，最后几个字也在");
    await expect.poll(async () => (await kept(page, ids[0]))[0]?.body).toBe("停下来就会存，最后几个字也在");
  } finally { await context.close(); }
});

test("6. a note just stored can be deleted, and comes back with its last words", async ({ browser, page: like, baseURL }) => {
  const { context, page } = await device(browser, like, baseURL);
  try {
    for (const who of [undefined, await person()]) {
      if (who) { await signIn(page, who, `/blog/${ids[1]}/`); await inside(page); } else await page.goto(`/blog/${ids[1]}/`);
      await mark(page, "先核对网口再看带宽", "记一句");
      const row = page.locator(".note-row"), field = row.locator("textarea");
      await expect(field).toBeFocused();
      await field.pressSequentially("先写一句");
      await expect(row).toContainText(who ? "已存到账号" : "已存在这个浏览器里");
      await field.pressSequentially("，再补一句");
      await row.getByRole("button", { name: "删除" }).click();
      await expect(row).toHaveCount(0);
      await page.getByRole("button", { name: "撤销" }).click();
      await expect(field).toHaveValue("先写一句，再补一句");
      if (who) await expect.poll(async () => (await kept(page, ids[1])).map((one) => one.body)).toEqual(["先写一句，再补一句"]);
      await expect(page.locator("body")).not.toContainText("另一台设备刚改过");
    }
  } finally { await context.close(); }
});

test("7. what one account had open does not enter another record", async ({ browser, page: like, baseURL }) => {
  const { context, page } = await device(browser, like, baseURL);
  try {
    await signIn(page, await person(), `/blog/${ids[0]}/`);
    await inside(page);
    const third = await context.newPage();
    await third.goto(`/blog/${ids[1]}/`); await inside(third);
    const second = await context.newPage();
    await signOut(second);
    await expect(page.getByRole("link", { name: "登录", exact: true }).first()).toBeVisible();
    await page.waitForTimeout(800);
    await second.goto("/blog/me/");
    await expect(second.locator(".me-body")).toContainText("还没有记录");
    // Reading on under the new name does count.
    await page.bringToFront();
    await page.mouse.move(300, 400);
    for (let turn = 0; turn < 6; turn++) { await page.mouse.wheel(0, 300); await page.waitForTimeout(80); }
    await page.waitForTimeout(1000);
    await second.reload();
    await expect(second.locator(".me-body")).toContainText("QA 可信 甲");
    await expect(second.locator(".me-body")).not.toContainText("QA 可信 乙");
  } finally { await context.close(); }
});

const wholeState = async (page: Page) => (await (await page.request.get("/api/reading-state")).json()).data.entries as Record<string, { bookmarked: boolean; progress: number }>;
const session = async (page: Page) => (await (await page.request.get("/auth/session")).json()).authenticated as boolean;
const menu = async (page: Page, act: string) => { await page.getByRole("button", { name: /打开账号菜单|我的账号/ }).click(); await page.getByRole("menuitem", { name: act }).click(); };

test("2. signing out without a connection says what happens, and finishes by itself", async ({ browser, page: like, baseURL }) => {
  test.slow();
  const a = await person(), { context, page } = await device(browser, like, baseURL);
  try {
    await signIn(page, a, `/blog/${ids[0]}/`); await inside(page);
    await add(page, ids[0], "断网也不能露出来");
    await page.reload(); await inside(page);
    await expect(page.getByRole("button", { name: "批注 1" })).toBeVisible();
    await context.setOffline(true);
    await page.getByRole("button", { name: "收藏", exact: true }).click();
    const ask = page.getByRole("dialog", { name: "断网了，还没有退出" });
    // Staying changes nothing.
    await menu(page, "退出登录"); await ask.getByRole("button", { name: "不退出" }).click();
    await expect(page.locator(".r-tools")).toBeVisible();
    // Waiting says so for as long as it lasts, and can be given up.
    await menu(page, "退出登录"); await ask.getByRole("button", { name: "等联网" }).click();
    const bar = page.locator(".leave-bar");
    await expect(bar).toContainText("正在等网络");
    await context.setOffline(false);
    await expect.poll(() => session(page), { timeout: 30000 }).toBe(false);
    await expect(page.getByRole("link", { name: "登录", exact: true }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "收藏", exact: true })).toBeVisible();
    // What was chosen without a connection had been stored first.
    await signIn(page, a); await expect.poll(async () => (await wholeState(page))[ids[0]]?.bookmarked).toBe(true);
    // A lock chosen while the page waits holds, although the server is being asked meanwhile.
    await page.goto("/blog/me/");
    await context.route("**/auth/session", async (route) => { await new Promise((done) => setTimeout(done, 2500)); await route.abort().catch(() => undefined); });
    await menu(page, "退出登录"); await ask.getByRole("button", { name: "等联网" }).click();
    await page.evaluate(() => dispatchEvent(new Event("online"))); await page.waitForTimeout(300);
    await bar.getByRole("button", { name: "先锁定这台设备" }).click();
    await page.waitForTimeout(3200);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("asher-leaving-v1")!).mode)).toBe("lock");
    await context.unroute("**/auth/session");
    await page.reload(); await expect.poll(() => session(page), { timeout: 20000 }).toBe(false);
    await signIn(page, a);
    // Locking takes everything away at once; the next page ends the session.
    await page.goto("/blog/me/"); await expect(page.locator(".me-body")).toContainText("断网也不能露出来");
    await context.setOffline(true);
    await menu(page, "切换账号"); await ask.getByRole("button", { name: "先锁定" }).click();
    await expect(bar).toContainText("已锁定");
    await expect(page.locator("body")).not.toContainText("断网也不能露出来");
    expect(await stored(page, "断网也不能露出来")).toEqual([]);
    await page.close();
    await context.setOffline(false);
    const next = await context.newPage();
    await next.goto("/blog/me/");
    await expect(next.locator(".me-body")).toContainText("还没有记录");
    await expect.poll(() => session(next), { timeout: 20000 }).toBe(false);
  } finally { await context.close(); }
});

test("3. the desk leaves the same way, and other tabs are covered as well", async ({ browser, page: like, baseURL }) => {
  const a = await person(), { context, page } = await device(browser, like, baseURL);
  try {
    await signIn(page, a); await add(page, ids[0], "书架上的私人批注");
    const other = await context.newPage(); await other.goto("/blog/me/"); await expect(other.locator(".me-body")).toContainText("书架上的私人批注");
    await page.goto("/library/?tab=notes"); await expect(page.locator(".library-note")).toContainText("书架上的私人批注");
    await context.setOffline(true);
    await page.locator("[data-logout]").evaluate((button: HTMLButtonElement) => button.click());
    const ask = page.getByRole("dialog", { name: "断网了，还没有退出" });
    await ask.getByRole("button", { name: "不退出" }).click();
    await expect(page.locator(".library-note")).toContainText("书架上的私人批注");
    await page.locator("[data-logout]").evaluate((button: HTMLButtonElement) => button.click());
    await ask.getByRole("button", { name: "先锁定" }).click();
    await expect(page.getByRole("heading", { name: "已锁定" })).toBeVisible();
    for (const one of [page, other]) await expect(one.locator("body")).not.toContainText("书架上的私人批注");
    await context.setOffline(false);
    await expect(page).toHaveURL(/\/login\//, { timeout: 30000 });
    expect(await session(page)).toBe(false);
    await expect(other.locator(".me-body")).toContainText("还没有记录", { timeout: 30000 });
    await signIn(page, a); await expect(page.locator(".me-body")).toContainText("书架上的私人批注");
  } finally { await context.close(); }
});

/** One account, two devices, one note both have. */
const pair = async (browser: Browser, like: Page, baseURL?: string) => {
  const a = await person(), first = await device(browser, like, baseURL), second = await device(browser, like, baseURL);
  await signIn(first.page, a); const note = await add(first.page, ids[0], "原来的一句");
  await signIn(second.page, a, `/blog/${ids[0]}/`); await inside(second.page);
  await first.page.goto(`/blog/${ids[0]}/`); await inside(first.page);
  for (const { page } of [first, second]) await expect(page.getByRole("button", { name: "批注 1" })).toBeVisible();
  return { a, note, first, second, end: async () => { await first.context.close(); await second.context.close(); } };
};
const rewrite = async (page: Page, words: string) => { await page.getByRole("button", { name: /^批注/ }).click(); const field = page.locator(".note-row textarea"); await field.fill(words); await field.blur(); await page.waitForTimeout(200); };
const file = async (page: Page, press: () => Promise<void>) => { const waits = page.waitForEvent("download"); await press(); const stream = await (await waits).createReadStream(); let text = ""; for await (const part of stream) text += part; return JSON.parse(text); };

test("8, 9, 13. two versions of a note: counted alike, both in the file, one step to the choice", async ({ browser, page: like, baseURL }) => {
  const { note, first, second, end } = await pair(browser, like, baseURL);
  try {
    await first.context.setOffline(true);
    await rewrite(first.page, "第一台改的");
    const answer = await second.page.request.put(`/api/annotations/${note.id}`, { headers: { Origin: content.origin }, data: { version: note.version, body: "第二台改的", color: "amber" } });
    expect(answer.ok()).toBe(true);
    await first.context.setOffline(false);
    const page = first.page;
    await expect(page.locator(".note-clash")).toBeVisible({ timeout: 20000 });
    await page.goto("/blog/me/");
    const saved = await file(page, () => page.getByRole("button", { name: "导出全部学习数据" }).click());
    expect(saved.notes).toEqual([expect.objectContaining({ body: "第一台改的", conflict: expect.objectContaining({ body: "第二台改的" }) })]);
    // At the desk: the footer and the question before leaving say the same, and lead to it.
    await page.goto("/library/");
    await expect(page.locator("#reading-sync-label")).toHaveText("1 项有两个版本，等你选", { timeout: 15000 });
    await page.locator("[data-logout]").evaluate((button: HTMLButtonElement) => button.click());
    await page.getByRole("dialog", { name: "还有记录没有存到账号" }).getByRole("button", { name: "去处理" }).click();
    await expect(page).toHaveURL(/tab=notes/);
    await expect(page.locator(".library-note .note-clash")).toContainText("第二台改的");
    // On the public side the note opens at the choice.
    await page.goto("/blog/me/");
    await page.locator(".is-notes a").first().click();
    const box = page.getByRole("dialog", { name: "批注" });
    await expect(box.locator(".note-clash")).toBeVisible({ timeout: 15000 });
    await box.getByRole("button", { name: "保存合并后的文字" }).click();
    await expect.poll(async () => (await kept(page, ids[0]))[0]?.body).toBe("第一台改的\n第二台改的");
    await page.goto("/library/");
    await expect(page.locator("#reading-sync-label")).toHaveText("已存到账号", { timeout: 15000 });
  } finally { await end(); }
});

test("10. an article open at the desk follows what another device writes", async ({ browser, page: like, baseURL }) => {
  test.slow();
  const { note, first, second, end } = await pair(browser, like, baseURL);
  try {
    const page = first.page;
    await page.goto(`/articles/${ids[0]}/`);
    await expect(page.locator(`#annotation-${note.id}`)).toContainText("原来的一句", { timeout: 15000 });
    const change = async (version: number, body: string) => ((await (await second.page.request.put(`/api/annotations/${note.id}`, { headers: { Origin: content.origin }, data: { version, body, color: "amber" } })).json()).data.version as number);
    const next = await change(note.version, "第二台的新字");
    await page.waitForTimeout(3200); await page.evaluate(() => dispatchEvent(new Event("focus")));
    await expect(page.locator(`#annotation-${note.id}`)).toContainText("第二台的新字", { timeout: 40000 });
    // While one writes, the other version is shown beside, not instead.
    await page.locator(`#annotation-${note.id} .annotation-edit`).click();
    await page.locator("#annotation-body").fill("正在工作台写");
    await change(next, "第二台又改了");
    await page.waitForTimeout(3200); await page.evaluate(() => dispatchEvent(new Event("focus")));
    await expect(page.locator(".annotation-other")).toContainText("第二台又改了", { timeout: 40000 });
    await expect(page.locator("#annotation-body")).toHaveValue("正在工作台写");
    // Not saved, but not lost either.
    await page.waitForTimeout(800); await page.reload();
    await expect(page.locator(".annotation-drafts")).toContainText("正在工作台写", { timeout: 15000 });
    await page.getByRole("button", { name: "接着写" }).click();
    await expect(page.locator("#annotation-body")).toHaveValue("正在工作台写");
  } finally { await end(); }
});

for (const [act, bodies] of [["保持删除", []], ["恢复它，并用你改的", ["离线改过"]], ["把你改的另存为一条新批注", ["离线改过"]]] as const) test(`11. deleted there, changed here: ${act}`, async ({ browser, page: like, baseURL }) => {
  const { note, first, second, end } = await pair(browser, like, baseURL);
  try {
    await first.context.setOffline(true);
    await rewrite(first.page, "离线改过");
    expect((await second.page.request.delete(`/api/annotations/${note.id}`, { headers: { Origin: content.origin }, data: { version: note.version } })).ok()).toBe(true);
    await first.context.setOffline(false);
    const ask = first.page.locator(".note-clash");
    await expect(ask).toContainText("已经在另一台设备上删除", { timeout: 20000 });
    expect(await kept(first.page, ids[0])).toEqual([]);
    await ask.getByRole("button", { name: act }).click();
    await expect(ask).toHaveCount(0);
    await expect.poll(async () => (await kept(first.page, ids[0])).map((one) => one.body)).toEqual(bodies);
    const bin = (await (await first.page.request.get("/api/annotations/trash")).json()).data.notes as unknown[];
    expect(bin).toHaveLength(act.startsWith("恢复") ? 0 : 1);
  } finally { await end(); }
});

test("12. what one device restores leaves the bin of the other", async ({ browser, page: like, baseURL }) => {
  const { note, first, second, end } = await pair(browser, like, baseURL);
  try {
    await first.page.request.delete(`/api/annotations/${note.id}`, { headers: { Origin: content.origin }, data: { version: note.version } });
    await second.page.goto("/blog/me/");
    await expect(second.page.locator(".own-bin summary")).toContainText("1 条");
    await second.page.waitForTimeout(3200);
    await first.page.request.post(`/api/annotations/${note.id}/restore`, { headers: { Origin: content.origin } });
    await second.page.evaluate(() => dispatchEvent(new Event("focus")));
    await expect(second.page.locator(".me-body")).toContainText("原来的一句", { timeout: 40000 });
    await expect(second.page.locator(".own-bin")).toHaveCount(0);
  } finally { await end(); }
});

test("14, 15. a long history says how far everywhere, and is found as it was left", async ({ browser, page: like, baseURL }) => {
  const { context, page } = await device(browser, like, baseURL);
  try {
    await page.goto("/blog/me/");
    await page.evaluate((id) => localStorage.setItem("asher-visitor-v1", JSON.stringify(Object.fromEntries(Array.from({ length: 19 }, (_, at) => [at === 16 ? id : String(at).padStart(4, "a").padEnd(32, "0"), { title: `第 ${at + 1} 篇`, at: Date.now() - at * 60000, progress: 10 + at }])))), ids[0]);
    await page.reload();
    const rows = page.locator('[data-row^="past-"]');
    await page.route("**/blog/me/titles.json", (route) => route.abort());
    await page.reload();
    await expect(rows).toHaveCount(12);
    await page.getByRole("button", { name: "再看 7 篇" }).click();
    await expect(rows).toHaveCount(19);
    for (let at = 0; at < 19; at++) await expect(rows.nth(at)).toContainText(`${10 + at}%`);
    const row = page.locator(`[data-row="past-${ids[0]}"]`);
    await row.scrollIntoViewIfNeeded();
    // Where it stands when it is pressed: a phone's bar may make the press move the page first.
    await row.locator("a").click();
    await expect(page).toHaveURL(new RegExp(ids[0]));
    await page.goBack();
    await expect(rows).toHaveCount(19);
    await expect(row.locator("a")).toBeFocused();
    const before = await page.evaluate(() => (history.state as { asherMe: { top: number } }).asherMe.top);
    expect(Math.abs((await row.boundingBox())!.y - before)).toBeLessThan(40);
    // In the order they were left in, although this one has just been read again.
    expect(await rows.evaluateAll((all, id) => all.findIndex((one) => (one as HTMLElement).dataset.row === `past-${id}`), ids[0])).toBe(16);
  } finally { await context.close(); }
});

test("16. an account that was closed locks what it had kept for reading offline", async ({ browser, page: like, baseURL }) => {
  test.slow();
  const a = await person(), { context, page } = await device(browser, like, baseURL);
  const open = async (one: Page) => { await one.getByLabel("此设备的离线口令", { exact: true }).fill("a passphrase of its own"); await one.getByRole("button", { name: "解锁离线资料", exact: true }).click(); };
  try {
    await signIn(page, a, `/articles/${ids[0]}/`);
    await page.locator("#reader-more").evaluate((node) => { const box = node.closest("details"); if (box) box.open = true; });
    await page.getByRole("button", { name: "保存离线", exact: true }).click();
    const dialog = page.locator("#offline-save-dialog");
    await dialog.getByLabel("离线口令", { exact: true }).fill("a passphrase of its own");
    await dialog.getByLabel("再次输入离线口令", { exact: true }).fill("a passphrase of its own");
    await dialog.getByRole("checkbox").check();
    await dialog.getByRole("button", { name: "加密保存", exact: true }).click();
    await expect(page.locator("#save-offline-document")).toHaveText("已保存离线", { timeout: 20000 });
    // A reader's copy is there, and survives being checked.
    await page.goto("/offline/"); await open(page);
    await page.getByRole("link", { name: /QA 可信 甲/ }).click();
    await context.setOffline(true); await context.setOffline(false);
    await page.waitForTimeout(1500);
    await expect(page.locator("#offline-body")).toContainText("先核对网口");
    // A refusal, or a closed account, locks it and throws nothing away.
    await context.route("**/api/offline-revisions**", (route) => route.fulfill({ status: 403, json: { ok: false } }));
    await page.evaluate(() => dispatchEvent(new Event("online")));
    await expect(page.locator("#vault-held")).toContainText("资料还在");
    await expect(page.locator("#offline-body")).toBeEmpty();
    await expect(page.locator("#vault-count")).toContainText("1 个加密资料包");
    await context.unroute("**/api/offline-revisions**");
    await page.goto("/offline/"); await open(page);
    await expect(page.getByRole("link", { name: /QA 可信 甲/ })).toBeVisible();
    expect((await owner.request.delete(`/api/users/${people[a.name]}`, { headers: { Origin: content.origin } })).ok()).toBe(true); delete people[a.name];
    await page.evaluate(() => dispatchEvent(new Event("online")));
    await expect(page.locator("#vault-held")).toContainText("登录已经失效");
    await expect(page.locator("#offline-list")).toBeEmpty();
    await expect(page.locator("#unlock-submit")).toBeDisabled();
    // Neither does a page of the desk that finds the session over throw them away.
    await page.goto("/library/"); await expect(page).toHaveURL(/\/login\//);
    await page.goto("/blog/");
    // The page finds the session over and begins again once; it is asked when it has settled.
    await expect.poll(() => page.evaluate(() => new Promise((done) => { const ask = indexedDB.open("asher-private-offline-v1"); ask.onsuccess = () => { const count = ask.result.transaction("bundles").objectStore("bundles").count(); count.onsuccess = () => done([count.result, localStorage.getItem("asher-vault-held")]); }; })).catch(() => undefined)).toEqual([1, "signed-out"]);
  } finally { await context.close(); }
});

/* From the requirements for the reader, 2.6.0. */
const pickFile = async (page: Page, data: unknown) => {
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: /^(?:从文件)?导入$/ }).click();
  await (await chooser).setFiles({ name: "data.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(data)) });
  return page.getByRole("dialog", { name: "导入前看一眼" });
};
const mine = (page: Page, id: string) => page.evaluate((id) => JSON.parse(localStorage.getItem("asher-own-v1") || localStorage.getItem("asher-visitor-v1") || "{}")[id], id);

test("17. an article only looked at is remembered, and a leap to the end is not reading", async ({ browser, page: like, baseURL }) => {
  test.slow();
  const a = await person(), { context, page } = await device(browser, like, baseURL);
  try {
    await signIn(page, a, `/blog/${ids[0]}/`); await inside(page);
    await expect.poll(async () => (await (await page.request.get("/api/places")).json()).data.visits[ids[0]]?.seen || 0).toBeGreaterThan(0);
    await page.goto(`/blog/${ids[1]}/`); await inside(page);
    await page.keyboard.press("End"); await page.waitForTimeout(1500);
    expect((await mine(page, ids[1])).progress).toBe(0);
    await page.goto(`/articles/${ids[2]}/`);
    await expect.poll(async () => (await (await page.request.get("/api/places")).json()).data.visits[ids[2]]?.seen || 0, { timeout: 15000 }).toBeGreaterThan(0);
    await signOut(page); await signIn(page, a);
    for (const name of "甲乙丙") await expect(page.locator(".me-body")).toContainText(`QA 可信 ${name}`);
  } finally { await context.close(); }
});

test("18. a file keeps a deletion and an unread look what they are, however often it is taken in", async ({ browser, page: like, baseURL }) => {
  test.slow();
  const { context, page } = await device(browser, like, baseURL);
  try {
    const at = new Date(Date.now() - 86400000).toISOString();
    const data = { kind: "asher-learning-data", version: 2, exportedAt: at, practice: [], articles: [{ id: ids[1], title: "QA 可信 乙", bookmarked: false, read: false, progress: 0, lastVisit: at }],
      notes: [{ articleId: ids[0], title: "QA 可信 甲", quote: { exact: "先核对网口再看带宽", prefix: "", suffix: "" }, body: "离线改过", updatedAt: at, conflict: { body: "", updatedAt: at, deleted: true } }] };
    await page.goto("/blog/me/");
    let box = await pickFile(page, data);
    await expect(box.getByRole("row", { name: /^文章/ })).toHaveText("文章100");
    await expect(box.getByRole("row", { name: /^批注/ })).toHaveText("批注100");
    await box.getByRole("button", { name: "导入", exact: true }).click(); await expect(box).toHaveCount(0);
    await expect(page.locator(".me-body")).toContainText("QA 可信 乙");
    await expect(page.locator(".me-body")).toContainText("另一台设备上删除了");
    box = await pickFile(page, data);
    await expect(box.getByRole("row", { name: /^文章/ })).toHaveText("文章010");
    await expect(box).toContainText("不需要导入");
    await box.getByRole("button", { name: "好" }).click();
    const again = await file(page, () => page.getByRole("button", { name: "导出全部学习数据" }).click());
    expect(again.notes).toEqual([expect.objectContaining({ body: "离线改过", conflict: expect.objectContaining({ deleted: true }) })]);
    await page.locator(".is-notes a").first().click();
    await page.locator(".note-clash").getByRole("button", { name: "保持删除" }).click();
    await expect(page.locator(".note-clash")).toHaveCount(0);
    await page.goto("/blog/me/"); await expect(page.locator(".is-notes")).toHaveCount(0);
  } finally { await context.close(); }
});

test("19. a version is looked at before it is stored, and a reload loses neither", async ({ browser, page: like, baseURL }) => {
  test.slow();
  const { note, first, second, end } = await pair(browser, like, baseURL);
  try {
    const page = first.page, ask = page.locator(".note-clash");
    await first.context.setOffline(true); await rewrite(page, "第一台改的");
    expect((await second.page.request.put(`/api/annotations/${note.id}`, { headers: { Origin: content.origin }, data: { version: note.version, body: "第二台改的", color: "amber" } })).ok()).toBe(true);
    await first.context.setOffline(false);
    await expect(ask).toBeVisible({ timeout: 20000 });
    await ask.getByRole("button", { name: "用另一台设备的" }).click();
    await expect(ask.getByRole("textbox")).toHaveValue("第二台改的");
    await expect(ask.getByRole("button", { name: "保存另一台设备的" })).toBeInViewport();
    expect((await kept(page, ids[0]))[0].version).toBe(note.version + 1);
    await page.reload(); await inside(page);
    await page.getByRole("button", { name: /^批注/ }).click();
    await expect(ask).toContainText("第一台改的");
    await ask.getByRole("button", { name: "用这台设备的" }).click();
    await ask.getByRole("button", { name: "保存这台设备的" }).click();
    await expect.poll(async () => (await kept(page, ids[0]))[0]?.body).toBe("第一台改的");
  } finally { await end(); }
});

test("20. whoever has chosen to leave is shown nothing more, from the first frame of the next page", async ({ browser, page: like, baseURL }) => {
  test.slow();
  const a = await person(), { context, page } = await device(browser, like, baseURL);
  try {
    await signIn(page, a, `/blog/${ids[0]}/`); await inside(page); await add(page, ids[0], "走了就不该看到");
    await page.goto("/blog/me/"); await expect(page.locator(".me-body")).toContainText("走了就不该看到");
    await context.setOffline(true);
    const ask = page.getByRole("dialog", { name: "断网了，还没有退出" });
    await menu(page, "退出登录"); await ask.getByRole("button", { name: "等联网" }).click();
    await expect(page.locator(".me-body")).toBeHidden();
    // Given up, everything is back.
    await page.locator(".leave-bar").getByRole("button", { name: "取消退出" }).click();
    await expect(page.locator(".me-body")).toBeVisible();
    await menu(page, "退出登录"); await ask.getByRole("button", { name: "等联网" }).click();
    await expect(page.locator(".leave-bar")).toContainText("正在等网络");
    const next = await context.newPage(); await page.close();
    // Whatever is ever painted with those words is written down.
    await next.addInitScript(() => {
      const look = () => { for (const one of document.querySelectorAll<HTMLElement>("blockquote, .library-note, .own-list li")) if (one.offsetParent && /先核对网口|走了就/.test(one.innerText)) sessionStorage.setItem("seen", location.pathname); requestAnimationFrame(look); };
      requestAnimationFrame(look);
    });
    await context.route(/\/(?:auth|api)\//, async (route) => { await new Promise((done) => setTimeout(done, 850)); await route.continue().catch(() => undefined); });
    await context.setOffline(false);
    await next.goto("/library/?tab=notes"); await next.waitForTimeout(500);
    await next.goto("/blog/me/");
    await expect(next.locator(".me-body")).toContainText("还没有记录", { timeout: 30000 });
    expect(await next.evaluate(() => sessionStorage.getItem("seen"))).toBeNull();
    await expect.poll(() => session(next), { timeout: 20000 }).toBe(false);
  } finally { await context.close(); }
});

test("21. words that were not finished are gone on with, not sent again", async ({ browser, page: like, baseURL }) => {
  const a = await person(), { context, page } = await device(browser, like, baseURL);
  try {
    await signIn(page, a, "/library/");
    await page.evaluate((id) => localStorage.setItem("asher-note-drafts-v1", JSON.stringify({ [`new:${id}`]: { document: id, body: "写了一半", quote: { exact: "先核对网口再看带宽", prefix: "", suffix: "" }, at: Date.now() } })), ids[0]);
    await page.locator("[data-logout]").evaluate((button: HTMLButtonElement) => button.click());
    const ask = page.getByRole("dialog", { name: "还有记录没有存到账号" });
    await expect(ask.getByRole("button", { name: "再试一次" })).toHaveCount(0);
    await ask.getByRole("button", { name: "继续编辑" }).click();
    await expect(page).toHaveURL(new RegExp(`/articles/${ids[0]}/`));
    await expect(page.locator(".annotation-drafts")).toContainText("写了一半", { timeout: 15000 });
  } finally { await context.close(); }
});
