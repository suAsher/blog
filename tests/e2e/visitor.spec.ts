import { expect, test } from "./fixtures";
import { ContentHarness, sampleContent } from "./content-helpers";

// What somebody without an account sees, how to ask for one, and who is told.
test.skip(process.env.BLOG_TEST_LOCAL_AUTH !== "1", "Creates accounts and changes settings.");
const part = (name: string) => `## ${name}\n\n${`这一段讲${name}。`.repeat(60)}\n\n`;

test("a visitor reads the beginning, asks for an account, and reads on once let in", async ({ page, browser, baseURL }) => {
  const content = new ContentHarness(page.request, baseURL!), origin = { Origin: content.origin };
  const admin = page.request, before = (await (await admin.get("/api/visitor")).json()).data.groups;
  const visitor = await browser.newContext({ baseURL, ignoreHTTPSErrors: true, viewport: page.viewportSize()!, reducedMotion: "reduce" });
  const name = `读者${Date.now()}`, password = "a-long-password";
  try {
    const category = `QA${Date.now()}`;
    let article = await content.create({ ...sampleContent("QA 访客限制", part("开头") + part("中间") + part("后来") + part("结尾") + "最后一句。"), category, visibility: "public" } as never);
    article = await content.action(article, "publish");
    const say = async (state: string) => expect((await admin.put("/api/visitor", { headers: origin, data: { groups: { [category]: state }, other: "whole" } })).ok()).toBe(true);
    const guest = await visitor.newPage(), errors: string[] = [];
    guest.on("pageerror", (error) => errors.push(error.message));

    await say("part");
    await guest.goto(`/blog/${article.id}/`);
    await expect(guest.locator(".prose")).toContainText("这一段讲开头");
    await expect(guest.locator("body")).not.toContainText("最后一句");
    await expect(guest.locator("#more")).toContainText("结尾");
    await expect(guest.getByText(/约 \d+ 分钟/)).toHaveCount(0);
    await say("none");
    expect((await guest.request.get(`/blog/${article.id}/`)).status()).toBe(404);
    await say("title");
    await guest.goto(`/blog/${article.id}/`);
    await expect(guest.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(guest.locator("body")).not.toContainText("这一段讲中间");

    // From the gate to the form, and the wrong way first.
    await guest.locator("#more").getByRole("link", { name: "申请账号" }).click();
    await expect(guest.getByRole("heading", { name: "申请账号" })).toBeVisible();
    await guest.getByLabel("账号名").fill(name);
    await guest.getByLabel(/^密码，至少/).fill("short");
    await guest.getByRole("button", { name: "提交申请" }).click();
    await expect(guest.locator("#join-error")).toContainText("至少 10 个字符");
    await guest.getByLabel(/^密码，至少/).fill(password);
    await guest.getByLabel("联系方式").fill("qa@example.com");
    await guest.getByRole("button", { name: "提交申请" }).click();
    await expect(guest.locator("#join-done")).toBeVisible();
    const signIn = async () => {
      await guest.getByLabel("账号", { exact: true }).fill(name);
      await guest.getByLabel("密码", { exact: true }).fill(password);
      await guest.getByRole("button", { name: "登录", exact: true }).click();
    };
    await guest.getByRole("button", { name: "已有账号，去登录" }).click();
    await signIn();
    await expect(guest.locator("#login-error")).toContainText("还在等管理员通过");

    // The administrator is told on any page, and lets the person in.
    await page.goto("/account/#requests");
    await expect(page.locator(".theme-menu.has-waiting")).toBeAttached();
    const row = page.locator("#request-rows li").filter({ hasText: name });
    await expect(row).toContainText("qa@example.com");
    await row.getByRole("button", { name: "通过", exact: true }).click();
    await expect(page.locator("#request-status")).toContainText(`${name} 现在可以登录了`);

    await guest.reload();
    await signIn();
    await expect(guest).toHaveURL(new RegExp(`/blog/${article.id}/$`));
    await expect(guest.locator(".prose")).toContainText("最后一句。");
    await expect(guest.locator("#more")).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    await admin.put("/api/visitor", { headers: origin, data: { groups: Object.fromEntries(before.map((g: { name: string; state: string }) => [g.name, g.state])), other: "whole" } });
    const accounts = (await (await admin.get("/api/users")).json()).data.accounts as { id: string; username: string }[];
    for (const account of accounts.filter((a) => a.username === name)) await admin.delete(`/api/users/${account.id}`, { headers: origin });
    await visitor.close();
    await content.cleanup();
  }
});

test("an administrator chooses what is open, and finds the edit button on both sites", async ({ page, baseURL }) => {
  const content = new ContentHarness(page.request, baseURL!), category = `QA${Date.now()}`;
  try {
    let article = await content.create({ ...sampleContent("QA 编辑入口"), category, visibility: "public" } as never);
    article = await content.action(article, "publish");
    await page.goto("/account/");
    const row = page.locator("#visitor-rows li").filter({ hasText: category });
    await row.getByRole("radio", { name: "只看标题" }).check();
    await page.locator("#visitor-save").click();
    await expect(page.locator("#visitor-status")).toContainText("已保存");
    await page.reload();
    await expect(page.locator("#visitor-rows li").filter({ hasText: category }).getByRole("radio", { name: "只看标题" })).toBeChecked();
    await page.goto(`/articles/${article.id}/`);
    await expect(page.locator("#live-edit")).toHaveAttribute("href", `/manage/?id=${article.id}`);
    await expect(page.locator("#live-edit")).toBeVisible();
    await page.goto(`/blog/${article.id}/`);
    await expect(page.locator("[data-edit]")).toBeVisible();
    await expect(page.locator("[data-edit]")).toHaveAttribute("href", `/manage/?id=${article.id}`);
    await expect(page.locator("#more")).toHaveCount(0);
  } finally {
    await page.request.put("/api/visitor", { headers: { Origin: content.origin }, data: { groups: {}, other: "whole" } });
    await content.cleanup();
  }
});
