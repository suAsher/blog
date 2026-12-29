import { test, expect, establishSession } from "./fixtures";

test.describe("visual system regressions", () => {
  test("the public login uses the same semantic theme tokens as the application", async ({
    page, context, baseURL,
  }) => {
    for (const theme of ["dark", "light"]) {
      // Leave the signed-in page first: once cookies are cleared, its pending
      // requests would redirect to the login page and race this navigation.
      await page.goto("about:blank");
      await context.clearCookies();
      await page.goto("/login/");
      await expect(page.locator("#login-title")).toBeVisible();
      await page.evaluate((value) => {
        localStorage.setItem("asher-theme", value);
        document.documentElement.dataset.theme = value;
      }, theme);
      const login = await page.evaluate(() => {
        const style = getComputedStyle(document.documentElement);
        return ["--bg", "--text", "--accent", "--violet", "--radius-lg"].map(
          (token) => style.getPropertyValue(token).trim(),
        );
      });
      await establishSession(context, baseURL);
      await page.goto("/about/");
      const application = await page.evaluate(() => {
        const style = getComputedStyle(document.documentElement);
        return ["--bg", "--text", "--accent", "--violet", "--radius-lg"].map(
          (token) => style.getPropertyValue(token).trim(),
        );
      });
      expect(login).toEqual(application);
      expect(login.every(Boolean)).toBe(true);
    }
  });

  test("the login cover stays beside or above a fully visible form", async ({
    page, context,
  }) => {
    await page.goto("about:blank");
    await context.clearCookies();
    for (const size of [{ width: 1440, height: 900 }, { width: 390, height: 844 }, { width: 320, height: 640 }]) {
      await page.setViewportSize(size);
      await page.goto("/login/");
      const cover = (await page.locator(".login-cover").boundingBox())!;
      const form = (await page.locator("#login-form").boundingBox())!;
      const beside = cover.x + cover.width <= form.x;
      expect(beside || cover.y + cover.height <= form.y).toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    }
    await expect(page.locator(".login-cover svg")).toHaveAttribute("aria-hidden", "true");
  });

  test("the drawing on the cover never runs through its text", async ({ page, context }) => {
    const sizes = [[320, 640], [360, 640], [375, 667], [390, 844], [430, 932], [620, 900], [667, 375], [844, 390], [760, 1000], [905, 700], [1024, 768], [1024, 1366], [1200, 741], [1280, 640], [1440, 900], [1920, 1080], [2560, 1300]];
    await page.goto("about:blank");
    await context.clearCookies();
    await page.goto("/login/");
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height });
      const hits = await page.evaluate(() => {
        const text = [...document.querySelectorAll(".cover-title, .cover-note")].flatMap((element) => {
          const range = document.createRange();
          range.selectNodeContents(element);
          return [...range.getClientRects()];
        });
        const parts = [...document.querySelectorAll(".cover-art :is(rect, .ca-net)")].map((part) => part.getBoundingClientRect()).filter((box) => box.width > 1);
        return parts.filter((part) => text.some((box) => part.left < box.right && part.right > box.left && part.top < box.bottom && part.bottom > box.top)).length;
      });
      expect.soft({ width, height, hits }).toEqual({ width, height, hits: 0 });
    }
  });

  test("the home page shows every way into the space", async ({ page }) => {
    await page.goto("/");
    const apps = page.getByRole("navigation", { name: "工作台快捷入口" });
    for (const [name, href] of [["写作空间", "/manage/"], ["学习路线", "/learn/"], ["研究专题", "/workspaces/"], ["案例卡片", "/field/"], ["我的书架", "/library/"], ["知识问答", "/ask/"], ["知识图谱", "/graph/"], ["大盘", "/board/"], ["公开博客", "/blog/"]])
      await expect(apps.getByRole("link", { name, exact: true })).toHaveAttribute("href", href);
    await expect(page.locator("#desk-pending")).toHaveText(/^待整理 · \d+$/);
    const size = page.viewportSize()!;
    for (const width of [1920, 1440, 1291, 1290, 1200, 1024, 801, 800, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      const rows = await apps.evaluate((nav) => {
        const at = new Map<number, number>();
        for (const link of nav.querySelectorAll("a")) if (link.offsetParent) at.set(Math.round(link.getBoundingClientRect().top), (at.get(Math.round(link.getBoundingClientRect().top)) || 0) + 1);
        return [...at.values()];
      });
      expect(new Set(rows).size, `${width}: ${rows}`).toBe(1);
    }
    await page.setViewportSize(size);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  });

  test("the image viewer occupies the complete viewport without inherited dialog offset", async ({
    page,
  }) => {
    await page.goto("/articles/build-a-learning-system/");
    await page
      .getByRole("button", { name: /^放大查看：/ })
      .first()
      .click();
    const viewer = page.getByRole("dialog", { name: "文章图片" });
    await expect(viewer).toBeVisible();
    const bounds = await viewer.boundingBox();
    expect(bounds).not.toBeNull();
    expect(Math.abs(bounds!.y)).toBeLessThan(1);
    expect(Math.abs(bounds!.height - page.viewportSize()!.height)).toBeLessThan(
      2,
    );
  });

  test("the floating note button never covers the footer", async ({ page }) => {
    await page.goto("/articles/build-a-learning-system/");
    const button = page.locator(".quick-capture-fab");
    for (const [width, height] of [[1024, 768], [1440, 900], [2560, 1305]]) {
      await page.setViewportSize({ width, height });
      await page.evaluate(() => scrollTo(0, 0));
      const top = (await button.boundingBox())!;
      expect(Math.round(top.y + top.height)).toBe(height - 22);
      await page.evaluate(() => scrollTo({ top: document.body.scrollHeight, behavior: "instant" }));
      await expect.poll(async () => {
        const box = (await button.boundingBox())!;
        const footer = (await page.locator(".site-footer").boundingBox())!;
        return box.y > 0 && box.y + box.height <= footer.y;
      }).toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    }
  });

  test("intermediate tablet widths keep one accessible table of contents", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 860, height: 1024 });
    await page.goto("/articles/build-a-learning-system/");
    await expect(page.locator(".toc-sidebar")).not.toBeVisible();
    await expect(page.locator(".mobile-toc")).toBeVisible();
  });

  test("the primary exploration action is visible before the mobile hero illustration", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    const action = page.locator(".hero-actions .button-primary");
    const bounds = await action.boundingBox();
    expect(bounds).not.toBeNull();
    expect(bounds!.y + bounds!.height).toBeLessThan(500);
    expect(bounds!.height).toBeGreaterThanOrEqual(44);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(390);
  });
});
