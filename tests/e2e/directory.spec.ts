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
    if (await guest.locator(".header-search input").isVisible()) {
      await guest.goto("/blog/");
      await guest.locator(".header-search input").fill("网关");
      await guest.keyboard.press("Enter");
      await expect(guest).toHaveURL(/\/blog\/catalog\/\?q=/);
    }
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

    // With room, the tree stands beside the text and says where the reader is.
    await page.setViewportSize({ width: 1440, height: 900 });
    await ready(page, `${root}${shelf.first.id}/`);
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
    const shown = guest.locator(".field-card").filter({ hasText: "QA 目录甲" });
    await expect(shown).toContainText("只测了一种长度");
    await expect(shown).toContainText("记录时间：未注明");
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

test("the navigation is the classification, and every list stands by it", async ({ page, browser, baseURL }) => {
  test.slow();
  await page.goto("/articles/");
  await openMenu(page, "技术专题");
  const entries = page.locator(".site-header .menu-item[open]");
  await expect(entries.getByRole("link", { name: "Kubernetes", exact: true })).toBeVisible({ timeout: 20000 });
  await page.keyboard.press("Escape");
  await expect(entries).toHaveCount(0);

  await expect(page.locator(".band-title")).toHaveText(["技术专题"]);
  await expect(page.locator("#result-count")).toHaveText("");
  await openMenu(page, "技术专题");
  await entries.getByRole("link", { name: "Kubernetes", exact: true }).click();
  await expect(page).toHaveURL(/topic=01/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Kubernetes");
  await expect(page.locator("#article-results h3")).toHaveText(["QA 目录甲：先认识对象", "QA 目录乙：Service 详解", "QA 目录丙：最后看网关"]);
  await expect(page.locator(".list-section")).toHaveText("对象与流量");
  await expect(page.locator('.menu-item[data-division="技术专题"]')).toHaveAttribute("data-current", "");
  expect(await still(page)).toBeLessThanOrEqual(0);

  await page.goto("/articles/");
  await page.locator("#article-view").getByRole("link", { name: "最新" }).click();
  await expect(page).toHaveURL(/view=latest/);
  await expect(page.locator(".article-card").first()).toBeVisible();
  // Indexes and guides lead to articles; the latest list holds the articles.
  await expect(page.locator("#article-results").getByRole("link", { name: /^技术(?:栈索引|目录)/ })).toHaveCount(0);

  const visitor = await browser.newContext({ baseURL, ignoreHTTPSErrors: true, viewport: page.viewportSize()! });
  try {
    const guest = await visitor.newPage();
    await guest.goto("/blog/");
    await openMenu(guest, "技术专题");
    await guest.locator(".menu-item[open]").getByRole("link", { name: "技术专题总览" }).click();
    await expect(guest.locator(".shelf li")).toHaveText(["QA 目录甲：先认识对象", "QA 目录乙：Service 详解", "QA 目录丙：最后看网关"]);
    expect(await still(guest)).toBeLessThanOrEqual(0);
  } finally {
    await visitor.close();
  }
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
    // The entries of the bar are plain disclosures, reachable on any window.
    await page.locator(".menu-item > summary").first().click();
    await expect(page.locator(".menu-item[open]").getByRole("link", { name: "Kubernetes", exact: true })).toBeVisible();
    await page.goto("/blog/catalog/?q=service");
    await expect(page.locator("main").getByRole("link", { name: /Service 详解/ }).first()).toBeVisible();
  } finally {
    await plain.close();
  }
});
