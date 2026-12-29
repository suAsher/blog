import type { BrowserContext, Page } from "@playwright/test";
import { test, expect, establishSession, openMenu } from "./fixtures";
import { ContentHarness, sampleContent, unwrap } from "./content-helpers";
import type { DocumentDetail, DocumentList } from "../../src/lib/documents";

// The directory is written in ordinary articles, so one shelf serves every test here.
test.describe.configure({ mode: "serial" });

const body = `${"正文。".repeat(400)}\n\n## 小节\n\n${"正文。".repeat(400)}`;

interface Shelf { content: ContentHarness; first: DocumentDetail; second: DocumentDetail; third: DocumentDetail; index: DocumentDetail }
async function shelve(content: ContentHarness): Promise<Shelf> {
  const publish = async (title: string, source: string) => content.action(await content.create({ ...sampleContent("shelf", source), title, visibility: "public" }), "publish");
  const first = await publish("QA 目录甲：先认识对象", body);
  const third = await publish("QA 目录丙：最后看网关", body);
  const second = await publish("QA 目录乙：Service 详解", `${body}\n\n---\n\n[上一节　对象](/articles/${first.id}/) · [下一节　网关](/articles/${third.id}/)`);
  const guide = await publish("技术目录 01｜Kubernetes，读懂集群",
    `## 01.01 对象与流量\n\n从对象开始。\n\n- [对象](/articles/${first.id}/)\n- [Service](/articles/${second.id}/)\n- [网关](/articles/${third.id}/)\n\n**直达小节**　[EndpointSlice 怎么看](/articles/${first.id}/#heading)\n`);
  const index = await publish("技术栈索引｜都在这里",
    `**技术专题 / 平台**\n\n- [01　Kubernetes](/articles/${guide.id}/)　把应用部署到集群。\n\n---\n\n## 阅读路线\n\n### 1 · Service 从原理到排障\n\n1. [先看网关](/articles/${third.id}/)\n2. [再看端口](/articles/${second.id}/)\n`);
  return { content, first, second, third, index };
}
let shelf: Shelf;
let owner: BrowserContext;
test.beforeAll(async ({ browser, baseURL }) => {
  test.setTimeout(90000);
  owner = await browser.newContext({ baseURL, ignoreHTTPSErrors: true });
  await establishSession(owner, baseURL);
  shelf = await shelve(new ContentHarness(owner.request, baseURL!));
  // Both sites remember the directory for a while; every test starts from the new one.
  const known = async () => ((await (await owner.request.get(`/api/catalog/around?id=${shelf.second.id}`)).json()) as { data?: { known: boolean } }).data?.known;
  await expect.poll(known, { timeout: 30000, intervals: [2000] }).toBe(true);
});
test.afterAll(async () => {
  await shelf?.content.cleanup();
  // The next file starts from a space without a directory.
  await expect.poll(async () => (await owner.request.get("/api/catalog/menu")).status(), { timeout: 20000, intervals: [2000] }).toBe(404);
  await owner?.close();
});
const ready = (page: Page, address: string) => expect.poll(async () => (await page.goto(address))?.status(), { timeout: 40000, intervals: [3000] }).toBe(200);
const pager = (page: Page) => page.locator(".pager:visible");
const still = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

test("a visitor finds an article through the directory and reads on in order", async ({ page, context, baseURL, browser }) => {
  test.slow();
  const visitor = await browser.newContext({ baseURL, ignoreHTTPSErrors: true, viewport: page.viewportSize()! });
  try {
    const guest = await visitor.newPage();
    const errors: string[] = [];
    // The browser reports a page transition it drops when only one side asks for one.
    guest.on("pageerror", (error) => { if (!/Transition was aborted/.test(error.message)) errors.push(error.message); });
    guest.on("console", (message) => { if (/Content Security Policy|Refused/.test(message.text())) errors.push(message.text()); });

    // Signed out, from the login page.
    await guest.goto("/login/");
    await ready(guest, "/blog/catalog/");
    await guest.goto("/login/");
    await guest.getByRole("link", { name: "技术目录" }).click();
    await expect(guest).toHaveURL(/\/blog\/catalog\/$/);
    await expect(guest.getByRole("heading", { level: 1 })).toBeVisible();
    expect(await still(guest)).toBeLessThanOrEqual(0);

    // Enter works from any page, not only while results appear.
    await guest.goto("/blog/catalog/");
    await guest.locator(".cat-head input[type=search]").fill("Service");
    await guest.keyboard.press("Enter");
    await expect(guest).toHaveURL(/\/blog\/catalog\/\?q=Service$/);
    // The search over the page opens anywhere, answers while typing, and gives the focus back.
    await guest.goto("/blog/");
    const opener = guest.locator("[data-find]"), layer = guest.locator("dialog.find-box");
    await opener.focus();
    await guest.keyboard.press("/");
    await guest.keyboard.type("网关");
    await expect(layer.getByRole("link", { name: /最后看网关/ }).first()).toBeVisible();
    await expect(layer.getByRole("status")).toContainText("找到");
    expect(await still(guest)).toBeLessThanOrEqual(0);
    await guest.keyboard.press("ArrowDown");
    await expect(layer.locator(".layer-out a").first()).toBeFocused();
    await guest.keyboard.press("Escape");
    await expect(layer).toBeHidden();
    await expect(opener).toBeFocused();
    await opener.click();
    await layer.getByRole("button", { name: "全部结果" }).click();
    await expect(guest).toHaveURL(/\/blog\/catalog\/\?q=/);
    await guest.goto("/blog/catalog/");

    // Results while typing; an empty answer says so.
    const field = guest.locator(".cat-head input[type=search]");
    await field.fill("k8s svc");
    await expect(guest.locator("#cat-body").getByRole("link", { name: /Service 详解/ })).toBeVisible();
    await expect(guest).toHaveURL(/\/blog\/catalog\/$/);
    await field.fill("不存在的词语");
    await expect(guest.locator("#cat-found")).toContainText("没有");
    await guest.route("**/blog/catalog/?part=body**", (route) => route.abort());
    await field.fill("网关");
    await expect(guest.locator("#cat-body")).toContainText("搜索暂不可用");
    await guest.unroute("**/blog/catalog/?part=body**");
    await guest.locator("#cat-body").getByRole("button", { name: "重试" }).click();
    await expect(guest.locator("#cat-body").getByRole("link", { name: /最后看网关/ }).first()).toBeVisible();

    // The chapter leads into the text, and the text leads on: one pair of links.
    await guest.goto("/blog/catalog/01/");
    await guest.locator("main").getByRole("link", { name: "QA 目录乙：Service 详解" }).first().click();
    await expect(guest).toHaveURL(new RegExp(shelf.second.id));
    await expect(guest.locator(".place")).toContainText("Kubernetes");
    await expect(guest.locator('a[rel="prev"]')).toHaveCount(1);
    await expect(guest.locator('a[rel="next"]')).toHaveCount(1);
    await expect(guest.getByText("上一节　对象")).toHaveCount(0);
    await guest.locator('a[rel="next"]').click();
    await expect(guest).toHaveURL(new RegExp(shelf.third.id));
    await expect(guest.locator('a[rel="next"]')).toHaveCount(0);
    expect(await still(guest)).toBeLessThanOrEqual(0);
    expect(errors).toEqual([]);
  } finally {
    await visitor.close();
  }
});

test("a route leads its own way and can be left in place", async ({ page, context, baseURL }) => {
  test.slow();
  const route = `?trail=service&step=${shelf.second.id.slice(0, 8)}`;
  for (const root of ["/blog/", "/articles/"]) {
    await ready(page, `${root}${shelf.second.id}/${route}`);
    await expect(pager(page)).toContainText("第 2 / 2 步", { timeout: 20000 });
    await expect(page.locator('a[rel="prev"]')).toHaveAttribute("href", new RegExp(`${shelf.third.id}/\\?trail=service`));
    const place = () => page.locator("#article-body, .article .prose").first().evaluate((text) => Math.round(text.getBoundingClientRect().top));
    await page.evaluate(() => scrollTo({ top: 900, behavior: "instant" }));
    const before = await place();
    await page.locator("[data-leave-trail]").first().evaluate((link: HTMLElement) => link.click());
    await expect(page).toHaveURL(new RegExp(`${shelf.second.id}/$`));
    await expect(page.locator('a[rel="prev"]')).toHaveAttribute("href", new RegExp(`${shelf.first.id}/$`));
    await expect.poll(async () => Math.abs((await place()) - before)).toBeLessThan(3);
  }
  // Signed in, the hand-written line is out of sight but still in the text.
  const own = page.locator(".is-told-below").filter({ hasText: "上一节" });
  await expect(own).toHaveCount(1);
  await expect(own).toBeHidden();
});

test("the directory opens over the article and gives the page back", async ({ page, context, baseURL }) => {
  test.slow();
  for (const root of ["/blog/", "/articles/"]) {
    await page.setViewportSize({ width: 390, height: 844 });
    await ready(page, `${root}${shelf.first.id}/`);
    const opener = page.locator("[data-catalog-panel]"), panel = page.locator(".cat-panel");
    await expect(opener).toHaveAttribute("aria-haspopup", "dialog", { timeout: 20000 });
    const start = await page.evaluate(() => history.length);
    await opener.click();
    await expect(panel.getByRole("link", { name: "QA 目录乙：Service 详解" })).toBeVisible();
    await expect(panel.locator('[aria-current="page"]')).toContainText("QA 目录甲");
    await page.goBack();
    await expect(panel).toBeHidden();
    await expect(page).toHaveURL(new RegExp(shelf.first.id));
    await opener.click();
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await expect(opener).toBeFocused();
    // Choosing an article takes the panel's own step in the history.
    await opener.click();
    await panel.getByRole("link", { name: "QA 目录乙：Service 详解" }).click();
    await expect(page).toHaveURL(new RegExp(shelf.second.id));
    expect(await page.evaluate(() => history.length)).toBeLessThanOrEqual(start + 1);
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(shelf.first.id));
    await expect(panel).toBeHidden();
    expect(await still(page)).toBeLessThanOrEqual(0);

    await page.setViewportSize({ width: 1440, height: 900 });
    await ready(page, `${root}${shelf.first.id}/`);
    if (root === "/blog/") {
      // A public article gives its width to the text: the same door stays open.
      await expect(page.locator(".cat-side")).toBeHidden();
      await expect(opener).toBeVisible();
      await opener.click();
      await expect(panel.locator('[aria-current="page"]')).toContainText("QA 目录甲");
      await page.keyboard.press("Escape");
      await expect(opener).toBeFocused();
      // The panel leaves its own step of the history; only then may the test go elsewhere.
      await expect.poll(() => page.evaluate(() => Boolean(history.state?.asherPanel))).toBe(false);
      continue;
    }
    // With room, the tree stands beside the text and says where the reader is.
    await expect(page.locator('.cat-side [aria-current="page"]')).toContainText("QA 目录甲", { timeout: 20000 });
    await expect(opener).toBeHidden();
  }
  // Reading with nothing around it means the directory as well.
  await page.keyboard.press("f");
  await expect(page.locator(".cat-side")).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(page.locator(".cat-side")).toBeVisible();
});

test("a case is shown to visitors only after its author said so", async ({ page, context, baseURL, browser }) => {
  test.slow();
  const visitor = await browser.newContext({ baseURL, ignoreHTTPSErrors: true, viewport: page.viewportSize()! });
  try {
    const facts = { kinds: ["实测记录"], project: "GB300", components: ["SGLang"], evidence: ["真机实测"], origin: "", date: "", conditions: "并发 16", result: "增加 17.6%", cost: "首字更慢", limits: "只测了一种长度", status: "待验证", anchor: "#heading", related: "", pick: false };
    await unwrap(await context.request.put(`/api/field/${shelf.first.id}`, { headers: { Origin: shelf.content.origin }, data: { version: 0, facts, note: "请核对日期" } }));
    const guest = await visitor.newPage();
    expect((await visitor.request.get("/api/field")).status()).toBe(401);

    // A large space answers in pages, and this article comes with the last one.
    await page.route("**/api/documents?*status=published*", async (route) => {
      const later = Number(new URL(route.request().url()).searchParams.get("offset")) > 0;
      const answer = await route.fetch({ url: route.request().url().replace(/offset=\d+/, "offset=0") });
      const json = await answer.json() as { data: DocumentList };
      const documents = json.data.documents.filter((doc) => (doc.id === shelf.first.id) === later);
      await route.fulfill({ response: answer, json: { ...json, data: { ...json.data, documents } } });
    });
    await page.goto("/field/");
    const card = page.locator(".field-item").filter({ hasText: "QA 目录甲" });
    await expect(card).toContainText("来源待你确认");
    await card.getByRole("button", { name: "公开", exact: true }).click();
    await expect(page.locator("#field-status")).toContainText("还缺：来源");
    expect(await (await visitor.request.get("/blog/field/")).text()).not.toContain("增加 17.6%");

    await card.getByRole("checkbox").first().check();
    await page.locator("#field-origin").selectOption("资料整理");
    await page.getByRole("button", { name: "确认来源并公开" }).click();
    await expect(page.locator("#field-status")).toContainText("公开了 1 篇");
    await expect.poll(async () => (await (await visitor.request.get("/blog/field/")).text()).includes("增加 17.6%"), { timeout: 45000, intervals: [4000] }).toBe(true);

    await guest.goto("/blog/field/?evidence=" + encodeURIComponent("真机实测") + "&component=SGLang");
    const shown = guest.locator(".card").filter({ hasText: "QA 目录甲" });
    await expect(shown).toContainText("只测了一种长度");
    await expect(shown).toContainText("记录时间：未注明");
    expect(await still(guest)).toBeLessThanOrEqual(0);

    // A choice shows its result at once, says so in the address, and can be taken back.
    await guest.goto("/blog/field/");
    const filters = guest.locator(".field-filters"), option = filters.getByRole("checkbox", { name: /SGLang/ });
    if (!(await option.isVisible())) await filters.locator(":scope > summary").click();
    await option.check();
    await expect(guest).toHaveURL(/component=SGLang$/);
    await expect(guest.locator(".field-chosen")).toContainText("SGLang");
    await expect(filters.getByRole("button", { name: "查看 1 张" })).toBeInViewport();
    await filters.getByRole("link", { name: "重置" }).click();
    await expect(guest).toHaveURL(/\/blog\/field\/$/);
    await expect(option).not.toBeChecked();
    await expect(guest.locator(".field-chosen")).toHaveCount(0);
    expect(await still(guest)).toBeLessThanOrEqual(0);
    await shown.getByRole("link", { name: "核对原始记录" }).click();
    await expect(guest).toHaveURL(new RegExp(`${shelf.first.id}/#heading$`));

    await page.locator(".field-tab").filter({ hasText: "已公开" }).click();
    await page.locator(".field-item").filter({ hasText: "QA 目录甲" }).getByRole("button", { name: "撤下" }).click();
    await expect(page.locator("#field-status")).toContainText("已经撤下");
    expect(await still(page)).toBeLessThanOrEqual(0);
  } finally {
    await visitor.close();
  }
});

test("three levels stand side by side, and one after another on a phone", async ({ browser, page, baseURL }) => {
  const guest = await browser.newContext({ baseURL, ignoreHTTPSErrors: true, viewport: page.viewportSize()!, reducedMotion: "reduce" });
  try {
    const at = await guest.newPage(), small = at.viewportSize()!.width <= 860;
    await ready(at, "/blog/catalog/");
    const levels = at.locator("main .levels");
    await expect(levels).toHaveClass(/is-live/);
    const first = levels.locator(".lv-1 a").first();
    await first.click();
    await expect(at).toHaveURL(/\/blog\/catalog\/$/);
    const chapter = levels.locator(".lv-2 a:visible").first();
    await expect(chapter).toBeVisible();
    if (small) {
      await expect(first).toBeHidden();
      await chapter.click();
      await expect(levels.locator(".lv-3 .lv-title:visible")).toHaveCount(1);
      await levels.locator(".lv-back:visible").click();
      await levels.locator(".lv-back:visible").click();
      await expect(first).toBeFocused();
      return;
    }
    await first.focus();
    await at.keyboard.press("ArrowRight");
    await expect(levels.locator('.lv-2 a[aria-current="true"]:visible')).toBeFocused();
    await at.keyboard.press("ArrowRight");
    await expect(levels.locator(".lv-3 li a:visible").first()).toBeFocused();
    await at.keyboard.press("Enter");
    await expect(at).toHaveURL(/\/blog\/catalog\/\d\d\/#\d\d\.\d\d$/);
  } finally { await guest.close(); }
});

test("the public graph draws the articles and settles by itself", async ({ browser, page, baseURL }) => {
  const guest = await browser.newContext({ baseURL, ignoreHTTPSErrors: true, viewport: page.viewportSize()! });
  try {
    const at = await guest.newPage(), failed: string[] = [];
    at.on("response", (response) => { if (response.status() >= 400) failed.push(response.url()); });
    const point = (n: number) => ({ id: String(n).repeat(32), title: `QA 第 ${n} 点`, tags: ["Go"], kind: "article" });
    await at.route("**/blog/graph/data.json*", (route) => route.fulfill({ json: { nodes: [1, 2, 3].map(point), edges: [[1, 2], [2, 3]].map(([from, to]) => ({ source: point(from).id, target: point(to).id, kind: "wiki" })), totalNodes: 3, totalEdges: 2, truncated: false } }));
    await ready(at, "/blog/graph/");
    await expect(at.locator(".g-stage")).toHaveAttribute("data-count", "3");
    // The places are worked out by a script of its own; without it the points stay in their first circle.
    await expect(at.locator(".g-stage")).toHaveAttribute("data-worker-ready", "true", { timeout: 20000 });
    await expect(at.locator(".g-list a").first()).toHaveAttribute("href", `/blog/${point(1).id}/`);
    expect(failed).toEqual([]);
  } finally { await guest.close(); }
});

test("every category stands on the front, and opens beside its own plan", async ({ page, browser, baseURL }) => {
  test.slow();
  const titles = ["QA 目录甲：先认识对象", "QA 目录乙：Service 详解", "QA 目录丙：最后看网关"];
  const category = (at: Page) => at.locator("main .stage-list ol > li > a").filter({ hasText: "Kubernetes" });
  const errors: string[] = [];
  page.on("pageerror", (error) => { if (!/Transition was aborted/.test(error.message)) errors.push(error.message); });

  // The menu holds the same names, and gives the page back.
  await page.goto("/articles/");
  await openMenu(page, "分类");
  const entries = page.locator(".site-header .menu-item[open]");
  await expect(entries.locator(".lv-1 a").first()).toBeVisible({ timeout: 20000 });
  await expect(entries.locator(".lv-title", { hasText: "Kubernetes" })).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(entries).toHaveCount(0);

  // No name of a division, and the newest articles below without the indexes.
  await expect(category(page)).toBeVisible();
  await expect(page.locator("main .stage canvas")).toHaveAttribute("data-ready", "", { timeout: 20000 });
  await expect(page.locator("main .stage")).not.toContainText("技术专题");
  // The picture does not vanish when the graphics card takes its context back.
  const canvas = page.locator("main .stage canvas");
  await canvas.evaluate((node: HTMLCanvasElement) => node.getContext("webgl2")?.getExtension("WEBGL_lose_context")?.loseContext());
  await expect.poll(() => canvas.evaluate((node: HTMLCanvasElement) => Boolean(node.getContext("2d")) && node.dataset.ready === "")).toBe(true);
  await expect(page.locator("#article-results .article-card").first()).toBeVisible();
  await expect(page.locator("#article-results").getByRole("link", { name: /^技术(?:栈索引|目录)/ })).toHaveCount(0);
  expect(await still(page)).toBeLessThanOrEqual(0);

  await category(page).click();
  await expect(page).toHaveURL(/topic=01/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Kubernetes");
  await expect(page.locator(".part h2")).toHaveText(["对象与流量"]);
  // A row may also say how far this account has read.
  await expect(page.locator(".part ol a")).toHaveText(titles.map((title) => new RegExp(`^${title}`)));
  await expect(page.locator("#article-list")).toBeHidden();
  expect(await still(page)).toBeLessThanOrEqual(0);

  // Another order is a plain list, and the usual order leads back.
  await page.getByRole("link", { name: "按发布时间排" }).click();
  await expect(page.locator("#article-results h3")).toHaveCount(3);
  await expect(page.locator(".split")).toHaveCount(0);
  await page.locator("#article-sort").selectOption("chapter");
  await expect(page.locator(".part ol a")).toHaveText(titles.map((title) => new RegExp(`^${title}`)));

  // A search leaves the picture, and clearing it brings the picture back.
  await page.goto("/articles/");
  await expect(category(page)).toBeVisible();
  await page.locator("#article-query").fill("QA 目录乙");
  await expect(page.locator("main .stage")).toHaveCount(0);
  await expect(page.locator("#article-results h3").filter({ hasText: "Service 详解" })).toBeVisible();
  await page.locator("#article-query").fill("");
  await expect(category(page)).toBeVisible();
  // The list says so when it cannot be read, instead of an empty stage.
  await page.route("**/api/catalog/browse?**", (route) => route.abort());
  await page.goto("/articles/");
  await expect(page.locator("#article-empty h2")).toHaveText("暂时无法读取文章");
  expect((await page.locator("#article-stage").boundingBox())?.height ?? 0).toBe(0);
  await page.unroute("**/api/catalog/browse?**");
  await page.locator("#reset-filters").click();
  await expect(category(page)).toBeVisible();
  expect(errors).toEqual([]);

  const visitor = await browser.newContext({ baseURL, ignoreHTTPSErrors: true, viewport: page.viewportSize()!, reducedMotion: "reduce" });
  try {
    const guest = await visitor.newPage();
    guest.on("console", (message) => { if (/Content Security Policy|Refused/.test(message.text())) errors.push(message.text()); });
    await ready(guest, "/blog/");
    const small = guest.viewportSize()!.width < 900;
    expect(await still(guest)).toBeLessThanOrEqual(0);
    await expect(guest.getByRole("heading", { level: 1 })).toBeInViewport();
    // The drawing names the chapter at its part; a small window lists the names below it.
    const chapter = small ? guest.locator(".layers a").filter({ hasText: "Kubernetes" }) : guest.locator("svg.plate:visible a").filter({ hasText: "Kubernetes" });
    await expect(chapter).toHaveCount(1);
    await expect(chapter).toBeVisible();
    await expect(guest.locator(".recent .row").getByRole("link", { name: /^技术(?:栈索引|目录)/ })).toHaveCount(0);
    if (!small) {
      // Reached with the keyboard, the chapter says what it holds; left, the text goes again.
      const told = guest.locator(".reads > :visible");
      await expect(told).toHaveCount(0);
      await guest.locator("[data-enter]").focus();
      await guest.keyboard.press("Tab");
      await expect(chapter).toBeFocused();
      await expect(told).toContainText("Kubernetes，3 篇");
      await expect(told).toContainText("对象与流量");
      await guest.keyboard.press("Tab");
      await expect(told).toHaveCount(0);
    }
    await chapter.click();
    await expect(guest).toHaveURL(/\/blog\/catalog\/01\/$/);
    await expect(guest.locator(".part ol a")).toHaveText(titles.map((title) => new RegExp(`^${title}`)));
    // An old address of a division lists what belongs to it.
    await guest.goto("/blog/?topic=" + encodeURIComponent("技术专题"));
    await expect(guest.locator("main").getByRole("link", { name: "Kubernetes", exact: true })).toHaveAttribute("href", "/blog/catalog/01/");
    expect(errors).toEqual([]);
  } finally {
    await visitor.close();
  }
});

test("the board shows an administrator what visitors read", async ({ page, browser, baseURL }) => {
  test.slow();
  const errors: string[] = [];
  page.on("pageerror", (error) => { if (!/Transition was aborted/.test(error.message)) errors.push(error.message); });
  const visitor = await browser.newContext({ baseURL, ignoreHTTPSErrors: true, userAgent: "Mozilla/5.0 (Macintosh) AppleWebKit/537.36 Chrome/140.0 Safari/537.36" });
  try {
    expect((await visitor.request.get("/api/board")).status()).toBe(401);
    await page.goto("/");
    await openMenu(page, "工作台");
    await page.locator(".menu-item[open]").getByRole("link", { name: "大盘", exact: true }).click();
    await expect(page).toHaveURL(/\/board\/$/);
    await expect(page.locator("#rings-art")).toHaveAttribute("data-ready", "", { timeout: 20000 });
    await expect(page.locator("#board-state")).toHaveAttribute("data-level", /good|warning|critical/);
    await expect(page.locator("body")).toHaveCSS("background-color", "rgb(0, 0, 0)");
    const reads = () => page.locator("#views-number").evaluate((node) => Number(node.dataset.value));
    await expect.poll(reads).toBeGreaterThanOrEqual(0);
    // A visit appears within seconds, by the name of the article.
    const guest = await visitor.newPage();
    await ready(guest, `/blog/${shelf.first.id}/`);
    await expect(page.locator("#now-events li").filter({ hasText: "QA 目录甲" }).first()).toBeVisible({ timeout: 15000 });
    await page.getByRole("button", { name: "今天" }).click();
    await expect(page.getByRole("button", { name: "今天" })).toHaveAttribute("aria-pressed", "true");
    await page.locator("#rings-row button").first().focus();
    await expect(page.locator("#rings-name")).toContainText("Kubernetes");
    await page.locator(".board-table summary").click();
    await expect(page.locator("#board-table td").first()).toBeVisible();
    expect(await still(page)).toBeLessThanOrEqual(0);
    expect(errors).toEqual([]);
  } finally {
    await visitor.close();
  }
});

test("the front does not jump while the classification loads", async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { shifts: number[] }).shifts = [];
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) (window as unknown as { shifts: number[] }).shifts.push((entry as unknown as { value: number }).value);
    }).observe({ type: "layout-shift", buffered: true });
  });
  await page.route("**/api/**", async (route) => { await new Promise((resolve) => setTimeout(resolve, 250)); await route.continue(); });
  // The first page of a tab knows nothing yet; the second one keeps the place.
  for (const path of ["/articles/", "/articles/", "/articles/?topic=01"]) {
    await page.goto(path);
    await expect(page.locator("main .stage-art")).toHaveAttribute("data-ready", "", { timeout: 20000 });
    await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
    await page.waitForTimeout(400);
    expect(await page.evaluate(() => (window as unknown as { shifts: number[] }).shifts.reduce((sum, value) => sum + value, 0)), path).toBeLessThan(0.1);
  }
});

test("without WebGL the same rings are drawn flat", async ({ page }) => {
  test.slow();
  await page.addInitScript(() => {
    const real = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, ...rest: unknown[]) {
      return kind === "webgl2" ? null : Reflect.apply(real, this, [kind, ...rest]);
    } as typeof real;
  });
  for (const address of ["/articles/", "/articles/?topic=01"]) {
    await page.goto(address);
    const canvas = page.locator("main canvas.stage-art");
    await expect(canvas).toHaveAttribute("data-ready", "", { timeout: 20000 });
    expect(await canvas.evaluate((node: HTMLCanvasElement) => new Set(node.getContext("2d")!.getImageData(0, 0, node.width, node.height).data).size)).toBeGreaterThan(4);
  }
});

test("lists, search and routes say where the reader was", async ({ page, browser, baseURL }) => {
  test.slow();
  const visitor = await browser.newContext({ baseURL, ignoreHTTPSErrors: true, viewport: page.viewportSize()! });
  try {
    const guest = await visitor.newPage();
    // Emptying a search that came with the address brings the whole directory back.
    await ready(guest, "/blog/catalog/?q=Service");
    const field = guest.locator(".cat-head input[type=search]"), body = guest.locator("#cat-body");
    await expect(body.getByRole("link", { name: /Service 详解/ }).first()).toBeVisible();
    await field.fill("");
    await expect(body.locator(".lv-title:visible").first()).toBeVisible();
    await expect(guest).toHaveURL(/\/blog\/catalog\/$/);
    await expect(guest).toHaveTitle(/^技术目录/);
    await expect(guest.getByRole("heading", { level: 1 })).toHaveText("文章");
    // An answer that arrives after the field was emptied changes nothing.
    await guest.route("**/blog/catalog/?part=body**", async (route) => { await new Promise((resolve) => setTimeout(resolve, 700)); await route.continue().catch(() => undefined); });
    await field.fill("网关");
    await guest.waitForTimeout(350);
    await field.fill("");
    await guest.waitForTimeout(1200);
    await expect(body.locator(".lv-title:visible").first()).toBeVisible();
    await guest.unroute("**/blog/catalog/?part=body**");

    // The points of knowledge are narrowed where they stand; the button asks everywhere.
    await guest.goto("/blog/catalog/?view=components");
    const points = guest.getByLabel("在知识点里找");
    await points.fill("endpointslice");
    await expect(guest.locator(".points li:visible")).toHaveText(["EndpointSlice 怎么看"]);
    await points.fill("没有这个知识点");
    await expect(guest.locator(".points li:visible")).toHaveCount(0);
    await points.fill("Service");
    await guest.getByRole("button", { name: "搜全部文章" }).click();
    await expect(guest).toHaveURL(/\/blog\/catalog\/\?q=Service$/);
    await guest.goto("/blog/catalog/");

    // Back from a result: the same words, and the focus on the same row.
    await field.fill("网关");
    await body.locator(".cat-list a").first().click();
    await expect(guest).toHaveURL(/[a-f0-9]{32}/);
    await guest.goBack();
    await expect(field).toHaveValue("网关");
    await expect(body.locator(".cat-list a").first()).toBeFocused();
    await expect(body.locator(".is-last .last-read").first()).toBeVisible();

    // A wrong step is put right in the address, and an unknown route left out.
    await ready(guest, `/blog/${shelf.second.id}/?trail=service&step=deadbeef`);
    await expect(guest).toHaveURL(new RegExp(`step=${shelf.second.id.slice(0, 8)}$`));
    await ready(guest, `/blog/${shelf.second.id}/?trail=unknown&step=deadbeef`);
    await expect(guest).toHaveURL(new RegExp(`${shelf.second.id}/$`));

    // From the text back to its section: the row just read is marked and in sight.
    await guest.locator(".cat-side a, .place a").filter({ hasText: "对象与流量" }).or(guest.locator("a[data-catalog-panel]")).first().evaluate((link: HTMLAnchorElement) => { location.href = link.href; });
    await expect(guest).toHaveURL(/catalog\/01\//);
    await expect(guest.locator(".part .is-last")).toContainText("Service 详解");
    await expect(guest.locator(".part .is-last")).toBeInViewport();
  } finally {
    await visitor.close();
  }
});

test("a long category can be searched, and its sections chosen", async ({ page, browser, baseURL }) => {
  const visitor = await browser.newContext({ baseURL, ignoreHTTPSErrors: true, viewport: page.viewportSize()! });
  try {
    const guest = await visitor.newPage();
    // The shelf is small; the same page with forty more lessons stands in for a course.
    await guest.route("**/blog/catalog/01/", async (route) => {
      const answer = await route.fetch();
      const lessons = Array.from({ length: 40 }, (_, index) => `<li><a href="/blog/${shelf.first.id}/"><span class="part-number">${String(index + 1).padStart(3, "0")}</span><span>第 ${index + 1} 次练习</span></a></li>`).join("");
      const html = (await answer.text()).replace(/<div class="split-text"[^>]*>/, '$&<form class="bar split-tools" action="/blog/catalog/" data-name="Go"><div class="wrap in-page"><input type="search" name="q" aria-label="在「Go」里找"><button type="submit" data-everywhere>搜全部文章</button><select aria-label="跳到小节"><option>对象与流量</option><option>练习</option></select></div></form>')
        .replace("</section></div></div>", `</section><section class="part" id="01.99" tabindex="-1"><h2>练习</h2><ol class="list">${lessons}</ol></section></div></div>`);
      await route.fulfill({ response: answer, body: html });
    });
    await ready(guest, "/blog/catalog/01/");
    const field = guest.getByLabel("在「Go」里找"), shown = guest.locator(".part li:visible");
    await expect(field).toBeVisible();
    await field.fill("Go 37");
    await expect(shown).toHaveText(["037第 37 次练习"]);
    await field.fill("service");
    await expect(shown).toHaveCount(1);
    await field.fill("没有这一篇");
    await expect(guest.locator(".split-found a")).toHaveAttribute("href", /\/blog\/catalog\/\?q=/);
    await field.fill("");
    await expect(shown).toHaveCount(43);
    await guest.getByLabel("跳到小节").selectOption("练习");
    await expect.poll(async () => guest.locator('[id="01.99"] h2').evaluate((heading) => Math.round(heading.getBoundingClientRect().top))).toBeLessThan(260);
    await expect(field).toBeInViewport();
    expect(await still(guest)).toBeLessThanOrEqual(0);
    // The address follows the section that was chosen.
    await expect(guest).toHaveURL(/#01\.99$/);
    // One rule for words here and in the whole directory.
    await field.fill("svc详解");
    await expect(shown).toHaveCount(1);
    await expect(guest.getByLabel("跳到小节").locator("option:checked")).toHaveText("对象与流量");
    await field.fill("QA 目录");
    await expect(shown).toHaveCount(3);
    // Coming back finds the same words and the same row, even in a turned window.
    await shown.last().locator("a").click();
    await expect(guest).toHaveURL(/[a-f0-9]{32}/);
    const { width, height } = guest.viewportSize()!;
    if (width <= 860) await guest.setViewportSize({ width: height, height: width });
    await guest.goBack();
    await expect(field).toHaveValue("QA 目录");
    await expect(shown).toHaveCount(3);
    await expect(shown.last().locator("a")).toBeFocused();
    await expect(shown.last()).toBeInViewport();
  } finally {
    await visitor.close();
  }
});

test("the open menu of the space is plain", async ({ browser, baseURL }) => {
  test.slow();
  for (const colorScheme of ["light", "dark"] as const) {
    const own = await browser.newContext({ baseURL, ignoreHTTPSErrors: true, viewport: { width: 390, height: 844 }, colorScheme, storageState: await owner.storageState() });
    try {
      const page = await own.newPage();
      await page.goto("/articles/");
      await openMenu(page, "分类");
      // Nothing is painted over the names on a small window.
      expect(await page.locator(".menu-all .menu-panel").evaluate((panel) => getComputedStyle(panel, "::before").content)).toMatch(/^(none|normal)$/);
      await expect(page.locator(".site-nav").getByRole("link", { name: "技术目录", exact: true })).toBeInViewport();
      // The page of entries holds the focus. Closed with Escape it gives the focus to a button at the very top,
      // which takes a scrolled page up with it; the place in the text is not kept here.
      await page.goto(`/articles/${shelf.first.id}/`);
      await expect(page.locator("#article-body")).toContainText("正文。");
      await openMenu(page);
      for (let step = 0; step < 30; step++) {
        await page.keyboard.press("Tab");
        expect(await page.evaluate(() => document.activeElement === document.body || Boolean(document.activeElement?.closest(".site-header")))).toBe(true);
      }
      await page.keyboard.press("Escape");
      await expect(page.locator(".menu-button")).toBeFocused();
      // Opening the whole tree keeps the pressed button in sight.
      await page.setViewportSize({ width: 1440, height: 700 });
      await page.goto(`/articles/${shelf.first.id}/`);
      await page.locator(".cat-locate").focus();
      await page.keyboard.press("Enter");
      await page.waitForTimeout(600);
      await expect(page.locator(".cat-locate")).toBeFocused();
      await expect(page.locator(".cat-locate")).toBeInViewport();
    } finally {
      await own.close();
    }
  }
});

test("a public page has one bar for every window, and the contents follow the text", async ({ browser, baseURL }) => {
  test.slow();
  for (const colorScheme of ["light", "dark"] as const) {
    const visitor = await browser.newContext({ baseURL, ignoreHTTPSErrors: true, viewport: { width: 390, height: 844 }, colorScheme });
    try {
      const guest = await visitor.newPage();
      await ready(guest, "/blog/catalog/"); // Answers only once the directory is known.
      await guest.goto("/blog/");
      // Every entry is in the bar itself: nothing has to be opened first.
      for (const name of ["文章", "最近发布"]) await expect(guest.getByRole("navigation", { name: "主导航" }).getByRole("link", { name, exact: true })).toBeInViewport({ ratio: 1 });
      for (const button of [guest.locator("[data-find]"), guest.locator("[data-tone]")]) {
        await expect(button).toBeInViewport({ ratio: 1 });
        await expect(button).toHaveAccessibleName(/./);
      }
      expect(await still(guest)).toBeLessThanOrEqual(0);
      // The entry of the open page can be told from its ground.
      await ready(guest, "/blog/catalog/");
      const here = guest.locator(".site-header nav a[aria-current]");
      await expect(here).toHaveText("文章");
      const [ink, paper] = await here.evaluate((link) => [getComputedStyle(link).color, getComputedStyle(document.body).backgroundColor]
        .map((colour) => (/[\d.]+/g[Symbol.match](colour) || []).slice(0, 3).reduce((sum, part) => sum + Number(part), 0)));
      expect(Math.abs(ink - paper)).toBeGreaterThan(250);
      await guest.setViewportSize({ width: 1440, height: 700 });
      await ready(guest, `/blog/${shelf.first.id}/`);
      const contents = guest.locator(".contents-side a");
      if (await contents.count()) {
        await guest.evaluate(() => scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));
        await expect(contents.last()).toHaveAttribute("aria-current", "true");
      }
    } finally {
      await visitor.close();
    }
  }
});

test("what covers the page keeps the reader's place and focus", async ({ browser, baseURL }) => {
  test.slow();
  const wide = `| 项目 | ${Array.from({ length: 7 }, (_, index) => `第 ${index + 1} 轮的完整读数`).join(" | ")} |\n|${" --- |".repeat(8)}\n${Array.from({ length: 6 }, (_, row) => `| 机器 ${row + 1} |${" 443.57 GB/s 与 173.15 GB/s |".repeat(7)}`).join("\n")}`;
  const filler = (name: string) => Array.from({ length: 30 }, (_, index) => `${name}第 ${index + 1} 段。请求在排队、预填充和逐步生成之间花掉的时间并不相同，先把每一段分开记录，再比较两次运行。`).join("\n\n");
  const article = await shelf.content.action(await shelf.content.create({ ...sampleContent("旋转", `## 前文\n\n${filler("前")}\n\n## 表格\n\n${wide}\n\n## 后文\n\n${filler("后")}`), visibility: "public" }), "publish");
  const visitor = await browser.newContext({ baseURL, ignoreHTTPSErrors: true, viewport: { width: 390, height: 844 } });
  try {
    const guest = await visitor.newPage();
    await ready(guest, `/blog/${article.id}/`);
    const table = guest.locator(".table-box");
    await table.getByRole("button", { name: "查看全表" }).click();
    await expect(guest.locator("dialog.viewer")).toBeVisible();
    await guest.setViewportSize({ width: 844, height: 390 });
    await guest.keyboard.press("Escape");
    await expect(guest.locator("dialog.viewer")).toBeHidden();
    await expect(table).toBeInViewport();
    await guest.waitForTimeout(400);
    await expect(table).toBeInViewport();

    // The search over the page keeps the focus inside, and gives the place back.
    await guest.setViewportSize({ width: 390, height: 844 });
    await guest.evaluate(() => scrollTo({ top: 1500, behavior: "instant" }));
    await guest.keyboard.press("/");
    await expect(guest.locator("dialog.find-box input")).toBeFocused();
    for (let step = 0; step < 6; step++) {
      await guest.keyboard.press("Tab");
      expect(await guest.evaluate(() => document.activeElement === document.body || Boolean(document.activeElement?.closest("dialog")))).toBe(true);
    }
    await guest.keyboard.press("Escape");
    await expect(guest.locator("dialog.find-box")).toBeHidden();
    expect(Math.abs(await guest.evaluate(() => scrollY) - 1500)).toBeLessThan(3);

    // The panel follows the window as well.
    await guest.goto(`/blog/${shelf.third.id}/`);
    await guest.locator("[data-catalog-panel]").click();
    const here = guest.locator('.cat-panel [aria-current="page"]');
    await expect(here).toBeInViewport();
    await guest.setViewportSize({ width: 844, height: 390 });
    await expect(here).toBeInViewport();
  } finally {
    await visitor.close();
  }
});

test("a copied link says which one it is, and may name the part of the text", async ({ browser, baseURL }) => {
  const visitor = await browser.newContext({ baseURL, ignoreHTTPSErrors: true, viewport: { width: 1280, height: 800 }, permissions: ["clipboard-read", "clipboard-write"] });
  try {
    const guest = await visitor.newPage();
    const step = shelf.second.id.slice(0, 8);
    await ready(guest, `/blog/${shelf.second.id}/?trail=service&step=${step}`);
    const share = guest.locator(".pager-share button:visible");
    await expect(share).toHaveText(["复制文章链接", "分享当前路线"]);
    await guest.evaluate(() => { location.hash = document.querySelector(".prose [id]")!.id; });
    await expect(share).toHaveText(["复制文章链接", "分享当前路线", "分享当前段落"]);
    await share.nth(0).click();
    await share.nth(2).click();
    await expect(share).toHaveText(["复制文章链接", "分享当前路线", "已复制段落链接 ✓"]);
    expect(await guest.evaluate(() => navigator.clipboard.readText())).toMatch(new RegExp(`trail=service&step=${step}#.`));
  } finally {
    await visitor.close();
  }
});

test("what is shared is the part that is marked, not the one that was clicked", async ({ browser, context, baseURL }) => {
  test.slow();
  const content = new ContentHarness(context.request, baseURL!), part = "这一段够长，读的人会一直往下滚。".repeat(60);
  const visitor = await browser.newContext({ baseURL, ignoreHTTPSErrors: true, viewport: { width: 1280, height: 800 }, permissions: ["clipboard-read", "clipboard-write"] });
  try {
    const doc = await content.action(await content.create({ ...sampleContent("分享段落", ["第一节", "第二节", "第三节", "第四节"].map((name) => `## ${name}\n\n${part}`).join("\n\n")), visibility: "public" }), "publish");
    const guest = await visitor.newPage();
    await expect.poll(async () => (await guest.goto(`/blog/${doc.id}/`))?.status(), { timeout: 40000 }).toBe(200);
    await guest.evaluate(() => { location.hash = document.querySelector(".prose h2")!.id; });
    await guest.locator(".prose h2").nth(2).evaluate((node) => scrollBy({ top: node.getBoundingClientRect().top - 110, behavior: "instant" }));
    await guest.mouse.wheel(0, 30);
    await expect(guest.locator(".share-part")).toHaveText("第三节");
    await guest.getByRole("button", { name: "分享当前段落" }).evaluate((button: HTMLButtonElement) => button.click());
    const goal = await guest.locator(".prose h2").nth(2).getAttribute("id");
    await expect.poll(async () => decodeURIComponent(new URL(await guest.evaluate(() => navigator.clipboard.readText()) || baseURL!).hash)).toBe(`#${goal}`);
  } finally { await visitor.close(); await content.cleanup(); }
});

test("without scripts the directory is a page of links", async ({ context, baseURL, browser }) => {
  test.slow();
  const plain = await browser.newContext({ baseURL, ignoreHTTPSErrors: true, javaScriptEnabled: false });
  try {
    const page = await plain.newPage();
    await ready(page, `/blog/${shelf.first.id}/`);
    await expect(page.locator('a[rel="next"]')).toHaveAttribute("href", `/blog/${shelf.second.id}/`);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator("[data-catalog-panel]").click();
    await expect(page).toHaveURL(/\/blog\/catalog\/01\//);
    // The entries of the bar are plain links on any window, and so is the way to the search.
    await page.getByRole("navigation", { name: "主导航" }).getByRole("link", { name: "文章", exact: true }).click();
    await expect(page.locator("main").getByRole("link", { name: "Kubernetes", exact: true })).toBeVisible();
    await page.goto("/blog/");
    await expect(page.locator(".layers a").filter({ hasText: "Kubernetes" })).toHaveAttribute("href", "/blog/catalog/01/");
    await page.locator("[data-find]").click();
    await expect(page).toHaveURL(/\/blog\/catalog\/#cat-q$/);
    await page.locator("#cat-q").fill("Service");
    await page.keyboard.press("Enter");
    await expect(page.locator("main").getByRole("link", { name: /Service 详解/ }).first()).toBeVisible();
    await page.goto("/blog/catalog/?q=service");
    await expect(page.locator("main").getByRole("link", { name: /Service 详解/ }).first()).toBeVisible();
  } finally {
    await plain.close();
  }
});

test("the tab of the present part is a link like the others, also for a slow press", async ({ page }) => {
  await page.goto("/blog/catalog/?view=tags");
  const tab = page.getByRole("navigation", { name: "主导航" }).getByRole("link", { name: "文章", exact: true });
  await expect(tab).toHaveAttribute("aria-current", "page");
  const box = (await tab.boundingBox())!, x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.waitForTimeout(150);
  await page.mouse.move(x + 3, y + 1);
  await page.mouse.up();
  await expect(page).toHaveURL(/\/blog\/catalog\/$/);
});

test("no window is so narrow that the tabs stand on the name, the way back or the tools", async ({ page }) => {
  await page.goto("/blog/me/");
  for (const width of [1280, 1100, 1024, 940, 900]) {
    await page.setViewportSize({ width, height: 800 });
    const gaps = await page.evaluate(() => {
      const box = (what: string) => document.querySelector(what)!.getBoundingClientRect(), lead = [...document.querySelectorAll<HTMLElement>(".lead > :not(.inline-title)")].filter((one) => one.offsetWidth);
      return [box(".tabs").left - Math.max(...lead.map((one) => one.getBoundingClientRect().right)), box(".tools").left - box(".tabs").right, innerWidth - box(".tools").right];
    });
    expect(Math.min(...gaps), `at ${width}: ${gaps}`).toBeGreaterThanOrEqual(4);
  }
});
