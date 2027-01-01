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
    await guest.getByRole("link", { name: "先看看公开的部分" }).click();
    await expect(guest).toHaveURL(/\/blog\/$/);
    await guest.goto("/blog/catalog/");
    await expect(guest.getByRole("heading", { level: 1 })).toBeVisible();
    expect(await still(guest)).toBeLessThanOrEqual(0);

    // Enter works from any page, not only while results appear.
    await guest.goto("/blog/catalog/");
    await guest.locator(".cat-head input[type=search]").fill("Service");
    await guest.keyboard.press("Enter");
    await expect(guest).toHaveURL(/\/blog\/catalog\/\?q=Service$/);
    // The search over the page opens anywhere, answers while typing, and gives the focus back.
    await guest.goto("/blog/");
    const opener = guest.locator(".top [data-find]"), layer = guest.locator("dialog.find-box");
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

test("every subject is in sight on the front, and one step from its articles", async ({ browser, page, baseURL }) => {
  const guest = await browser.newContext({ baseURL, ignoreHTTPSErrors: true, viewport: page.viewportSize()!, reducedMotion: "reduce" });
  try {
    const at = await guest.newPage(), errors: string[] = [];
    at.on("pageerror", (error) => errors.push(error.message));
    await ready(at, "/blog/");
    const wall = at.locator("main .board-all"), kubernetes = wall.getByRole("link", { name: /Kubernetes/ });
    // Nothing has to be opened first, and it begins on the first screen.
    await expect(kubernetes).toBeVisible();
    expect((await wall.boundingBox())!.y).toBeLessThan(at.viewportSize()!.height * 0.6);
    await expect(at.locator("main")).not.toContainText(/[一二三]级/);
    // The field on the front is the search over the page.
    await at.locator(".home-find").click();
    await expect(at.locator("dialog.find-box input")).toBeFocused();
    await at.keyboard.press("Escape");
    // The page of the subject leads straight to texts.
    const subject = wall.locator("h2 a").first(), name = (await subject.textContent())!.trim();
    await subject.click();
    await expect(at.getByRole("heading", { level: 1 })).toHaveText(name);
    await expect(at.locator(".gl h2")).toHaveText(["Kubernetes"]);
    await at.locator(".gl-secs li li a").first().click();
    await expect(at).toHaveURL(/\/blog\/[0-9a-f]{32}\//);
    await at.goto("/blog/");
    await kubernetes.click();
    await expect(at).toHaveURL(/\/blog\/catalog\/01\/$/);
    await expect(at.locator(".part ol a").first()).toBeInViewport();
    expect(errors).toEqual([]);
  } finally { await guest.close(); }
});

test("the menu of the public site unfolds in three columns, by mouse and by keyboard", async ({ browser, page, baseURL }) => {
  const guest = await browser.newContext({ baseURL, ignoreHTTPSErrors: true, viewport: page.viewportSize()!, reducedMotion: "reduce" });
  try {
    const at = await guest.newPage(), bar = at.getByRole("navigation", { name: "主导航" });
    await ready(at, `/blog/${shelf.first.id}/`);
    if (at.viewportSize()!.width < 900) {
      // A small window has the ways at its lower edge instead.
      for (const name of ["主题", "学习", "最近", "我的"]) await expect(bar.getByRole("link", { name, exact: true })).toBeInViewport({ ratio: 1 });
      await bar.getByRole("link", { name: "主题" }).click();
      await expect(at.locator("main .board-all")).toBeVisible();
      return;
    }
    const entry = bar.locator(".menu-all > summary"), panel = bar.locator(".menu-all > .menu-panel"), name = panel.locator(".cs-names").getByRole("link", { name: "Kubernetes" });
    const away = () => at.mouse.move(4, at.viewportSize()!.height - 4);
    // Resting on the entry is enough. It opens at the chapter and the section of the article.
    await entry.hover();
    await expect(name).toHaveAttribute("aria-expanded", "true");
    const section = panel.locator("a[data-s]").filter({ hasText: "对象与流量" });
    await expect(section).toHaveAttribute("aria-expanded", "true");
    await expect(section).toHaveAttribute("href", "/blog/catalog/01/#01.01");
    await expect(panel.locator(".cs-texts:visible")).toHaveCount(1);
    const article = panel.locator(".cs-texts:visible a").first();
    const [a, b, c] = [(await name.boundingBox())!, (await section.boundingBox())!, (await article.boundingBox())!];
    expect(b.x).toBeGreaterThanOrEqual(a.x + a.width);
    expect(c.x).toBeGreaterThanOrEqual(b.x + b.width);
    await away();
    await expect(panel).toBeHidden();
    // Pressed, it stays; pressed again, it closes.
    await entry.click();
    await away();
    await at.waitForTimeout(450);
    await expect(panel).toBeVisible();
    await bar.locator(".nav-more > summary").hover();
    await expect(bar.getByRole("link", { name: /知识星图/ })).toBeVisible();
    await expect(panel).toBeHidden();
    await away();
    await expect(bar.getByRole("link", { name: /知识星图/ })).toBeHidden();
    await entry.focus();
    await at.keyboard.press("Enter");
    await expect(section).toBeVisible();
    await name.focus();
    await at.keyboard.press("ArrowRight");
    await expect(section).toBeFocused();
    await at.keyboard.press("ArrowRight");
    await expect(article).toBeFocused();
    await at.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await expect(entry).toBeFocused();
    // The name itself is a link to all of it.
    await entry.click();
    await name.click();
    await expect(at).toHaveURL(/\/blog\/catalog\/01\/$/);
  } finally { await guest.close(); }
});

test("a drop-down opens as a card of the site, and still works like any other", async ({ page }) => {
  await page.goto("/articles/?view=latest");
  const sort = page.locator("#article-sort"), last = sort.locator("option").last();
  await expect(sort).toBeVisible();
  const own = await page.evaluate(() => CSS.supports("appearance", "base-select") && matchMedia("(hover: hover) and (pointer: fine)").matches);
  test.skip(!own, "This window uses the list of its system.");
  await sort.click();
  await expect(last).toBeVisible();
  const [button, option] = [(await sort.boundingBox())!, (await last.boundingBox())!];
  expect(button.height).toBeGreaterThanOrEqual(44);
  expect(option.height).toBeGreaterThanOrEqual(40);
  await last.click();
  await expect(last).toBeHidden();
  const value = await last.getAttribute("value");
  await expect(sort).toHaveValue(value!);
  // By keyboard: open, up to the first, choose.
  await sort.focus();
  await page.keyboard.press("Space");
  await expect(last).toBeVisible();
  await page.keyboard.press("Home");
  await page.keyboard.press("Enter");
  await expect(last).toBeHidden();
  await expect(sort).toHaveValue((await sort.locator("option").first().getAttribute("value"))!);
  await sort.click();
  await page.keyboard.press("Escape");
  await expect(last).toBeHidden();
});

test("the menu of the space unfolds in three columns", async ({ page }) => {
  await page.goto("/articles/");
  await openMenu(page, "主题");
  const names = page.locator(".cs-names"), name = names.getByRole("link", { name: "Kubernetes" });
  await expect(name).toBeVisible({ timeout: 20000 });
  if (page.viewportSize()!.width > 860) {
    await name.hover();
    const section = page.locator(".cs-part a[data-s]").filter({ hasText: "对象与流量" });
    await section.hover();
    const article = page.locator(".cs-part .cs-texts:visible a").first();
    await expect(article).toHaveAttribute("href", /^\/articles\/[0-9a-f]{32}\/$/);
    const [a, b, c] = [(await name.boundingBox())!, (await section.boundingBox())!, (await article.boundingBox())!];
    expect(b.x).toBeGreaterThanOrEqual(a.x + a.width);
    expect(c.x).toBeGreaterThanOrEqual(b.x + b.width);
    await name.focus();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await expect(article).toBeFocused();
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowLeft");
    await expect(name).toBeFocused();
  }
  await name.click();
  await expect(page).toHaveURL(/chapter=01/);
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
    // A title that only stands outside the drawing follows the count at once, clear of the bars.
    await at.route("**/blog/me/titles.json", (route) => route.fulfill({ json: { [point(1).id]: ["QA 第 1 点", "甲"], ["c".repeat(32)]: ["队列清空以后", ""] } }));
    await at.reload();
    await expect(at.locator(".g-list a")).toHaveCount(3);
    await at.locator("#g-q").fill("队列清空以后");
    const found = at.locator(".g-others a");
    await expect(found).toHaveCount(1);
    await expect(at.locator(".g-list")).toBeHidden();
    const box = (await found.boundingBox())!;
    expect(await at.evaluate(([x, y]) => Boolean(document.elementFromPoint(x, y)?.closest(".g-others")), [box.x + box.width / 2, box.y + box.height / 2])).toBe(true);
    await at.locator("#g-q").fill("");
    await expect(at.locator(".g-list a:visible")).toHaveCount(3);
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
  await openMenu(page, "主题");
  const entries = page.locator(".site-header .menu-item[open]");
  await expect(entries.locator(".cs-names a", { hasText: "Kubernetes" })).toBeVisible({ timeout: 20000 });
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
  await expect(page.locator(".ch")).toHaveCount(0);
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
      await guest.locator("main section:has(.plates) header, main .machine header").first().evaluate((node) => { (node as HTMLElement).tabIndex = -1; (node as HTMLElement).focus(); });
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
    await expect(page.locator(path.includes("topic") ? "main .ch" : "main .stage-art")).toHaveAttribute("data-ready", "", { timeout: 20000 });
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
  await page.goto("/articles/");
  const canvas = page.locator("main canvas.stage-art");
  await expect(canvas).toHaveAttribute("data-ready", "", { timeout: 20000 });
  expect(await canvas.evaluate((node: HTMLCanvasElement) => new Set(node.getContext("2d")!.getImageData(0, 0, node.width, node.height).data).size)).toBeGreaterThan(4);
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
    await expect(body.locator(".board-all h2").first()).toBeVisible();
    await expect(guest).toHaveURL(/\/blog\/catalog\/$/);
    await expect(guest).toHaveTitle(/^技术目录/);
    await expect(guest.getByRole("heading", { level: 1 })).toHaveText("全部主题");
    // An answer that arrives after the field was emptied changes nothing.
    await guest.route("**/blog/catalog/?part=body**", async (route) => { await new Promise((resolve) => setTimeout(resolve, 700)); await route.continue().catch(() => undefined); });
    await field.fill("网关");
    await guest.waitForTimeout(350);
    await field.fill("");
    await guest.waitForTimeout(1200);
    await expect(body.locator(".board-all h2").first()).toBeVisible();
    await guest.unroute("**/blog/catalog/?part=body**");

    // The points of knowledge are narrowed where they stand; the button asks everywhere.
    await guest.goto("/blog/catalog/?view=components");
    const points = guest.getByLabel("在知识点里找");
    await points.fill("endpointslice");
    await expect(guest.locator(".ch-points li:visible")).toHaveText(["EndpointSlice 怎么看"]);
    await points.fill("没有这个知识点");
    await expect(guest.locator(".ch-points li:visible")).toHaveCount(0);
    await points.fill("Service");
    await guest.getByRole("link", { name: "搜全部文章" }).click();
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

test("a chapter tells what each article is about, and goes on where one stopped", async ({ page, browser, baseURL }) => {
  const visitor = await browser.newContext({ baseURL, ignoreHTTPSErrors: true, viewport: page.viewportSize()!, reducedMotion: "reduce" });
  try {
    const guest = await visitor.newPage(), errors: string[] = [];
    guest.on("pageerror", (error) => errors.push(error.message));
    await ready(guest, "/blog/catalog/01/");
    const rows = guest.locator(".ch-list > li"), start = guest.locator("[data-start]");
    await expect(rows).toHaveCount(3);
    for (let at = 0; at < 3; at++) {
      await expect(rows.nth(at).locator("p")).not.toBeEmpty();
      await expect(rows.nth(at).locator(".ch-cut")).toBeVisible();
    }
    await expect(start).toHaveText("从第一篇读起");
    await expect(guest.getByRole("button", { name: "只看没读过的" })).toHaveCount(0);
    // What this browser remembers is marked on the rows, and the button leads on.
    const [first, second] = await rows.locator("a").evaluateAll((links) => links.map((link) => (link as HTMLAnchorElement).pathname.split("/")[2]));
    await guest.evaluate((id) => localStorage.setItem("asher-visitor-v1", JSON.stringify({ [id]: { title: "一", at: Date.now(), progress: 100, read: Date.now() } })), first);
    await guest.reload();
    await expect(rows.first().locator(".part-state")).toHaveText("已读");
    await expect(start).toHaveText(/^接着读：/);
    await expect(start).toHaveAttribute("href", `/blog/${second}/`);
    if (guest.viewportSize()!.width > 760) {
      await guest.getByRole("button", { name: "只看没读过的" }).click();
      await expect(guest.locator(".ch-list > li:visible")).toHaveCount(2);
      await guest.getByRole("button", { name: "只看没读过的" }).click();
    }
    // The whole row opens the article, not only its title.
    const box = (await rows.nth(1).boundingBox())!;
    await rows.nth(1).click({ position: { x: box.width / 2, y: box.height - 8 } });
    await expect(guest).toHaveURL(new RegExp(`/blog/${second}/`));
    expect(errors).toEqual([]);
  } finally { await visitor.close(); }
});

test("a link to a section shows that section, and still does after the smallest move", async ({ page, browser, baseURL }) => {
  const visitor = await browser.newContext({ baseURL, ignoreHTTPSErrors: true, viewport: page.viewportSize()!, reducedMotion: "reduce" });
  try {
    const guest = await visitor.newPage(), on = guest.locator(".ch-secs a[aria-current]");
    await ready(guest, "/blog/catalog/01/");
    const names = await guest.locator(".ch-parts .part").evaluateAll((parts) => parts.map((part) => part.id));
    for (const name of names) {
      await guest.goto("/blog/"); await guest.goto(`/blog/catalog/01/#${name}`);
      await expect(on).toHaveAttribute("data-s", name);
      const at = await guest.locator(`[id="${name}"]`).evaluate((part) => part.getBoundingClientRect().top);
      if (at > 200) continue; // the page ends before it can reach the top
      await guest.mouse.move(200, 400); await guest.mouse.wheel(0, 4); await guest.waitForTimeout(200);
      await expect(on).toHaveAttribute("data-s", name);
    }
  } finally { await visitor.close(); }
});

test("a long category can be searched, and its sections chosen", async ({ page, browser, baseURL }) => {
  const visitor = await browser.newContext({ baseURL, ignoreHTTPSErrors: true, viewport: page.viewportSize()! });
  try {
    const guest = await visitor.newPage();
    // The shelf is small; the same page with forty more lessons stands in for a course.
    await guest.route("**/blog/catalog/01/", async (route) => {
      const answer = await route.fetch();
      const lessons = Array.from({ length: 40 }, (_, index) => `<li><a href="/blog/${shelf.first.id}/"><span class="part-number">${String(index + 1).padStart(3, "0")}</span><span>第 ${index + 1} 次练习</span></a></li>`).join("");
      const html = (await answer.text()).replace(/data-name="[^"]*" data-unit="篇">/, 'data-name="Go" data-unit="篇"><label class="ch-find"><span class="vh">在「Go」里找</span><input name="q" type="search"></label>')
        .replace("</ul></nav></div>", '<li><a href="#01.99" data-s="01.99"><span>练习</span><small>40</small></a></li></ul></nav></div>')
        .replace("</section>\n</div></div>", `</section><section class="part" id="01.99" tabindex="-1"><header><h2>练习</h2></header><ol class="ch-list">${lessons}</ol></section></div></div>`);
      await route.fulfill({ response: answer, body: html });
    });
    await ready(guest, "/blog/catalog/01/");
    const field = guest.getByLabel("在「Go」里找"), shown = guest.locator(".part ol > li:visible"), sections = guest.getByRole("navigation", { name: "小节" }), pick = guest.locator("[data-pick]");
    const small = guest.viewportSize()!.width <= 1080, open = async () => { if (small) await pick.click(); };
    await expect(field).toBeVisible();
    await field.fill("Go 37");
    await expect(shown).toHaveText(["037第 37 次练习"]);
    await field.fill("service");
    await expect(shown).toHaveCount(1);
    await field.fill("没有这一篇");
    await expect(guest.getByRole("link", { name: "搜全部文章" })).toHaveAttribute("href", /\/blog\/catalog\/\?q=/);
    await field.fill("");
    await expect(shown).toHaveCount(43);
    // The sections stand beside the articles; a small window folds them into one button.
    await open();
    await expect(sections).toBeVisible();
    await sections.getByRole("link", { name: /^练习/ }).click();
    if (small) { await expect(sections).toBeHidden(); await expect(pick).toContainText("练习"); await expect(pick).toContainText("2 / 2"); }
    await expect(guest.locator('.ch-secs [aria-current="true"]')).toContainText("练习");
    await expect.poll(async () => guest.locator('[id="01.99"] h2').evaluate((heading) => Math.round(heading.getBoundingClientRect().top))).toBeLessThan(260);
    await expect(field).toBeInViewport();
    expect(await still(guest)).toBeLessThanOrEqual(0);
    // The address follows the section that was chosen.
    await expect(guest).toHaveURL(/#01\.99$/);
    // One rule for words here and in the whole directory.
    await field.fill("svc详解");
    await expect(shown).toHaveCount(1);
    await expect(guest.locator('.ch-secs [aria-current="true"]')).toContainText("对象与流量");
    await expect(guest.locator(".ch-secs li:not([hidden]) small")).toHaveText(["1"]);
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
      await openMenu(page, "主题");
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
      for (const name of ["主题", "最近"]) await expect(guest.getByRole("navigation", { name: "主导航" }).getByRole("link", { name, exact: true })).toBeInViewport({ ratio: 1 });
      for (const button of [guest.locator(".top [data-find]"), guest.locator("[data-tone]")]) {
        await expect(button).toBeInViewport({ ratio: 1 });
        await expect(button).toHaveAccessibleName(/./);
      }
      expect(await still(guest)).toBeLessThanOrEqual(0);
      // The entry of the open page can be told from its ground.
      await ready(guest, "/blog/catalog/");
      const here = guest.locator(".site-header nav a[aria-current]:visible");
      await expect(here).toHaveText("主题");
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

    // Refused by the browser, the link itself stands there to be taken: the address bar says another part.
    const address = guest.locator(".pager-share .line-address");
    await expect(address).toBeHidden();
    await guest.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new DOMException("no", "NotAllowedError")); });
    await expect(guest.getByRole("button", { name: "分享当前段落" })).toBeAttached();
    await guest.getByRole("button", { name: "分享当前段落" }).evaluate((button: HTMLButtonElement) => button.click());
    await expect(address).toBeVisible();
    expect(decodeURIComponent(new URL((await address.textContent())!).hash)).toBe(`#${goal}`);
    expect(await guest.evaluate(() => getSelection()!.toString())).toContain("#");
    await guest.getByRole("button", { name: "复制文章链接" }).evaluate((button: HTMLButtonElement) => button.click());
    await expect(address).toHaveText(new RegExp(`/blog/${doc.id}/$`));
  } finally { await visitor.close(); await content.cleanup(); }
});

test("who is shown a part shares a part that was read, never the way in", async ({ browser, context, baseURL }) => {
  test.skip(process.env.BLOG_TEST_LOCAL_AUTH !== "1", "Changes what visitors see.");
  test.slow();
  const content = new ContentHarness(context.request, baseURL!), origin = { Origin: content.origin }, category = `QA${Date.now()}`;
  const before = (await (await context.request.get("/api/visitor")).json()).data.groups as { name: string; state: string }[];
  const say = (groups: Record<string, string>) => context.request.put("/api/visitor", { headers: origin, data: { groups, other: "whole" } });
  const visitor = await browser.newContext({ baseURL, ignoreHTTPSErrors: true, viewport: { width: 1280, height: 800 }, permissions: ["clipboard-read", "clipboard-write"] });
  try {
    const part = "这一段够长，读的人会一直往下滚。".repeat(40);
    const doc = await content.action(await content.create({ ...sampleContent("只分享读到的", ["甲节", "乙节", "丙节", "丁节", "戊节", "己节"].map((name) => `## ${name}\n\n${part}`).join("\n\n")), category, visibility: "public" } as never), "publish");
    const guest = await visitor.newPage();
    await say({ [category]: "part" });
    await expect.poll(async () => { await guest.goto(`/blog/${doc.id}/`); return guest.locator("#more").count(); }, { timeout: 40000 }).toBe(1);
    await guest.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    const last = guest.locator(".prose > h2").last();
    await expect(guest.locator(".share-part")).toHaveText((await last.textContent())!);
    await guest.getByRole("button", { name: "分享当前段落" }).click();
    expect(decodeURIComponent(new URL(await guest.evaluate(() => navigator.clipboard.readText())).hash)).toBe(`#${await last.getAttribute("id")}`);
    await say({ [category]: "title" });
    await guest.goto(`/blog/${doc.id}/`);
    await expect(guest.getByRole("button", { name: "复制文章链接" })).toBeVisible();
    await expect(guest.getByRole("button", { name: "分享当前段落" })).toBeHidden();
  } finally { await say(Object.fromEntries(before.map((g) => [g.name, g.state]))); await visitor.close(); await content.cleanup(); }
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
    await page.getByRole("navigation", { name: "主导航" }).getByRole("link", { name: "主题", exact: true }).click();
    await expect(page.locator("main .bd").getByRole("link", { name: /^Kubernetes/ })).toBeVisible();
    await page.goto("/blog/");
    await expect(page.locator(".layers a").filter({ hasText: "Kubernetes" })).toHaveAttribute("href", "/blog/catalog/01/");
    await page.locator(".top [data-find]").click();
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
  const tab = page.getByRole("navigation", { name: "主导航" }).getByRole("link", { name: page.viewportSize()!.width < 900 ? "主题" : "技术目录", exact: true });
  await expect(tab).toHaveAttribute("aria-current", "page");
  const box = (await tab.boundingBox())!, x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.waitForTimeout(150);
  await page.mouse.move(x + 3, y + 1);
  await page.mouse.up();
  await expect(page).toHaveURL(/\/blog\/catalog\/$/);
});

test("no window is so narrow that the entries stand on the mark, the way back or the tools", async ({ page }) => {
  await page.goto("/blog/me/");
  for (const width of [1680, 1440, 1400, 1280, 1100, 1024, 940, 900]) {
    await page.setViewportSize({ width, height: 800 });
    const met = await page.evaluate(() => {
      const row = document.querySelector(".topics")!.getBoundingClientRect();
      const others = [...document.querySelectorAll<HTMLElement>(".lead > :not(.inline-title), .tools > *")].filter((one) => one.offsetWidth).map((one) => one.getBoundingClientRect());
      return { inside: row.left >= 8 && row.right <= innerWidth - 8, met: others.filter((one) => one.right > row.left - 4 && one.left < row.right + 4 && one.bottom > row.top && one.top < row.bottom).length };
    });
    expect(met, `at ${width}`).toEqual({ inside: true, met: 0 });
  }
});
