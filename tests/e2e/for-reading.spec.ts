import { expect, test } from "./fixtures";
import { ContentHarness, sampleContent } from "./content-helpers";

// Without an account the text is for reading on the site, and not for collecting.
test.skip(process.env.BLOG_TEST_LOCAL_AUTH !== "1", "Creates articles and changes settings.");
const text = (name: string) => `## ${name}\n\n${`这一段讲${name}。`.repeat(60)}\n\n`;

test("words are taken along only with an account; links always", async ({ page, browser, baseURL }) => {
  const content = new ContentHarness(page.request, baseURL!);
  const visitor = await browser.newContext({ baseURL, ignoreHTTPSErrors: true, viewport: page.viewportSize()!, reducedMotion: "reduce", permissions: ["clipboard-read", "clipboard-write"] });
  try {
    let article = await content.create({ ...sampleContent("QA 不能复制", `${text("开头")}\`\`\`go\nfunc main() {}\n\`\`\`\n\n$$x^2$$\n\n| 甲 | 乙 | 丙 |\n|---|---|---|\n| 1 | 2 | 3 |\n| 4 | 5 | 6 |\n| 7 | 8 | 9 |\n`), visibility: "public" } as never);
    article = await content.action(article, "publish");
    const guest = await visitor.newPage();
    await guest.goto(`/blog/${article.id}/`);
    await expect(guest.locator(".code-container [data-copies]").first()).toBeAttached();
    await expect(guest.locator("[data-copies]:visible")).toHaveCount(0);
    await guest.evaluate(() => navigator.clipboard.writeText("以前的"));
    await guest.locator(".prose p").first().dblclick();
    expect(await guest.evaluate(() => getSelection()!.toString())).toBe("");
    await guest.keyboard.press("ControlOrMeta+a");
    await guest.keyboard.press("ControlOrMeta+c");
    await expect(guest.locator(".snack")).toContainText("登录后可以复制");
    await expect(guest.locator(".snack a")).toHaveAttribute("href", `/login/?next=${encodeURIComponent(`/blog/${article.id}/`)}`);
    expect(await guest.evaluate(() => navigator.clipboard.readText())).toBe("以前的");
    // Chosen by a script or an extension, it is still not taken.
    expect(await guest.evaluate(() => { const event = new ClipboardEvent("copy", { bubbles: true, cancelable: true }); document.querySelector(".prose p")!.dispatchEvent(event); return event.defaultPrevented; })).toBe(true);
    await guest.emulateMedia({ media: "print" });
    await expect(guest.locator(".prose")).toBeHidden();

    await page.goto(`/blog/${article.id}/`);
    await expect(page.locator("html")).not.toHaveAttribute("data-guest");
    await expect(page.locator(".code-container").getByRole("button", { name: "复制代码" }).first()).toBeAttached();
    await page.locator(".prose p").first().dblclick();
    expect(await page.evaluate(() => getSelection()!.toString().length)).toBeGreaterThan(0);
  } finally { await visitor.close(); await content.cleanup(); }
});

test("programs are told to stay away, and get no text when they come", async ({ page, browser, baseURL }) => {
  const content = new ContentHarness(page.request, baseURL!);
  const visitor = await browser.newContext({ baseURL, ignoreHTTPSErrors: true });
  const collector = await browser.newContext({ baseURL, ignoreHTTPSErrors: true, userAgent: "GPTBot/1.2 (+https://openai.com/gptbot)" });
  try {
    let article = await content.create({ ...sampleContent("QA 不给爬", text("正文")), visibility: "public" } as never);
    article = await content.action(article, "publish");
    const address = `/blog/${article.id}/`;
    await expect.poll(async () => (await visitor.request.get(address)).status(), { timeout: 30000 }).toBe(200);
    const seen = await visitor.request.get(address, { headers: { "User-Agent": "Mozilla/5.0 (Macintosh) AppleWebKit/537.36 Chrome/143.0 Safari/537.36" } });
    expect(await seen.text()).toContain("这一段讲正文");
    expect(seen.headers()["x-robots-tag"]).toContain("noindex");
    const taken = await (await collector.request.get(address)).text();
    expect(taken).toContain("QA 不给爬"); expect(taken.match(/这一段讲正文/g)?.length || 0).toBeLessThan(20);
    expect(await (await visitor.request.get("/robots.txt")).text()).toBe("User-agent: *\nDisallow: /\n");
    expect(await (await visitor.request.get("/feed.xml")).text()).not.toContain("content:encoded");
  } finally { await visitor.close(); await collector.close(); await content.cleanup(); }
});

test("the administrator may close the articles a reader is sent to first", async ({ page, baseURL }) => {
  const origin = { Origin: new URL(baseURL!).origin }, now = async () => (await (await page.request.get("/api/visitor")).json()).data as { doors: string; groups: { name: string; state: string }[] };
  const content = new ContentHarness(page.request, baseURL!);
  try {
    // The settings list the categories there are.
    await content.action(await content.create({ ...sampleContent("QA 入口设置"), visibility: "public" } as never), "publish");
    await page.goto("/account/");
    const box = page.locator("#visitor-doors");
    await expect(box).toBeChecked();
    await box.uncheck();
    await page.locator("#visitor-save").click();
    await expect(page.locator("#visitor-status")).toContainText("已保存");
    expect((await now()).doors).toBe("title");
    await page.reload();
    await expect(box).not.toBeChecked();
  } finally {
    const { groups } = await now();
    await page.request.put("/api/visitor", { headers: origin, data: { groups: Object.fromEntries(groups.map((g) => [g.name, g.state])), doors: "open" } });
    expect((await now()).doors).toBe("open");
    await content.cleanup();
  }
});
