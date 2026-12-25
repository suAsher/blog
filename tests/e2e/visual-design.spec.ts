import { test, expect, establishSession } from "./fixtures";
import { ContentHarness, sampleContent } from "./content-helpers";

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

  test("coloured arcs never run through the cover text", async ({ page, context, baseURL }) => {
    const collisions = (copy: string, art: string) => page.evaluate(([copy, art]) => {
      const boxes = [...document.querySelectorAll(copy)].flatMap((element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        return [...range.getClientRects()];
      });
      const visible = document.querySelector(art)!.parentElement!.getBoundingClientRect();
      const inside = (x: number, y: number, box: DOMRect) =>
        x > box.left - 4 && x < box.right + 4 && y > box.top - 4 && y < box.bottom + 4;
      const hits = new Set<string>();
      if (!boxes.length) hits.add("no text found");
      for (const mark of document.querySelectorAll(`${art} .ring-mark`)) {
        const path = mark.querySelector("path")!;
        const matrix = path.getScreenCTM()!;
        for (let step = 0; step <= 60; step++) {
          const { x, y } = path.getPointAtLength(path.getTotalLength() * step / 60).matrixTransform(matrix);
          if (inside(x, y, visible) && boxes.some((box) => inside(x, y, box))) hits.add(mark.getAttribute("data-mark")!);
        }
        const label = mark.querySelector("text")?.getBoundingClientRect();
        if (label?.width && boxes.some((box) => label.left < box.right && label.right > box.left && label.top < box.bottom && label.bottom > box.top))
          hits.add(`label ${mark.textContent}`);
      }
      return [...hits];
    }, [copy, art]);
    const sizes = [[320, 640], [360, 640], [375, 667], [390, 844], [430, 932], [620, 900], [667, 375], [844, 390], [760, 1000], [905, 700], [1024, 768], [1024, 1366], [1200, 741], [1280, 640], [1440, 900], [1920, 1080], [2560, 1300]];
    await page.goto("about:blank");
    await context.clearCookies();
    await page.goto("/login/");
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height });
      expect.soft({ width, height, hits: await collisions(".cover-title, .cover-note", ".login-cover > svg") })
        .toEqual({ width, height, hits: [] });
    }
    await establishSession(context, baseURL);
    // The banner is shorter once the space holds a document, so both need checking.
    const content = new ContentHarness(context.request, baseURL || "");
    try {
      for (const used of [false, true]) {
        if (used) await content.create(sampleContent("横幅"));
        await page.goto("/");
        if (used) await expect(page.locator(".hero.desk-active")).toBeVisible();
        for (const [width, height] of sizes) {
          await page.setViewportSize({ width, height });
          expect.soft({ used, width, height, hits: await collisions(".hero h1, .hero-actions a", ".hero > svg") })
            .toEqual({ used, width, height, hits: [] });
        }
      }
    } finally {
      await content.cleanup();
    }
  });

  test("the image viewer occupies the complete viewport without inherited dialog offset", async ({
    page,
  }) => {
    await page.goto("/articles/build-a-learning-system/");
    await page
      .getByRole("button", { name: /^放大图片：/ })
      .first()
      .click();
    const viewer = page.getByRole("dialog", { name: "文章图片预览" });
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
