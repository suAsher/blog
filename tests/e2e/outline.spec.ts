import { test, expect } from "./fixtures";
import { ContentHarness, sampleContent } from "./content-helpers";

test("outline drag, keyboard, cancel and undo preserve the published copy in reference mode", async ({
  page,
  context,
  baseURL,
  hasTouch,
}) => {
  test.skip(
    process.env.BLOG_TEST_LOCAL_AUTH !== "1",
    "isolated workspace only",
  );
  const content = new ContentHarness(context.request, baseURL || "");
  const intro = "一份实验记录。\n\n";
  const a =
    "## 实验条件\n\n硬件配置。\n\n### 网络拓扑\n\n~~~md\n## 代码里的标题\n~~~";
  const b = "## 吞吐量测试\n\n### 单节点基线\n\n第一轮。";
  const reordered = intro + b + "\n\n" + a;
  try {
    const doc = await content.action(
      await content.create(sampleContent("大纲", intro + a + "\n\n" + b)),
      "publish",
    );
    await page.goto("/manage/?id=" + doc.id);
    const source = page.locator("#document-source");
    await expect(source).toHaveValue(doc.source);
    await page.locator('[data-mode="reference"]').first().click();
    await page.locator("#open-outline").click();
    const names = page.locator(".outline-name");
    const titles = ["实验条件", "网络拓扑", "吞吐量测试", "单节点基线"];
    await expect(names).toHaveText(titles);
    await names.nth(2).press("Alt+ArrowUp");
    await expect(names.first()).toHaveText(titles[2]);
    await names.first().press("Control+z");
    await expect(names).toHaveText(titles);
    await page.locator("#outline-redo").click();
    await page.locator("#outline-cancel").click();
    await expect(source).toHaveValue(doc.source);

    await page.locator("#open-outline").click();
    await expect(page.locator(".outline-grip").first()).toBeVisible();
    const handle = (await page.locator(".outline-grip").first().boundingBox())!;
    const target = (await names.last().boundingBox())!;
    const x = handle.x + handle.width / 2;
    const y = handle.y + handle.height / 2;
    const endY = target.y + target.height / 2;
    if (hasTouch) {
      const cdp = await context.newCDPSession(page);
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [{ x, y }],
      });
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x, y: endY }],
      });
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchEnd",
        touchPoints: [],
      });
      await cdp.detach();
    } else {
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x, endY, { steps: 4 });
      await page.mouse.up();
    }
    await expect(names).toHaveText([...titles.slice(2), ...titles.slice(0, 2)]);
    expect(
      await page
        .locator("#outline-dialog")
        .evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
    await page.locator("#outline-apply").click();
    await expect(source).toHaveValue(reordered);
    await expect(page.locator("#reference-pane")).toBeVisible();
    await expect
      .poll(async () => (await content.get(doc.id)).source)
      .toBe(reordered);
    expect((await content.get(doc.id, true)).source).toBe(doc.source);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - innerWidth,
      ),
    ).toBeLessThanOrEqual(1);
    await page.locator("#undo-outline").click();
    await expect
      .poll(async () => (await content.get(doc.id)).source)
      .toBe(doc.source);
  } finally {
    await content.cleanup();
  }
});

test("outline changes use version checks and preserve local text on conflicts", async ({
  page,
  context,
  baseURL,
}) => {
  test.skip(
    process.env.BLOG_TEST_LOCAL_AUTH !== "1",
    "isolated workspace only",
  );
  const content = new ContentHarness(context.request, baseURL || "");
  try {
    const doc = await content.create(sampleContent("冲突", "## 甲\n\n## 乙"));
    await page.goto("/manage/?id=" + doc.id);
    const source = page.locator("#document-source");
    await expect(source).toHaveValue(doc.source);
    await page.locator("#open-outline").click();
    await page.getByRole("button", { name: "上移乙" }).click();
    await content.save(doc, { source: "另一台设备的正文" });
    await page.locator("#outline-apply").click();
    await expect(page.locator("#save-status")).toContainText("版本冲突");
    await expect(source).toHaveValue("## 乙\n\n## 甲");
    await expect(page.locator("#open-outline")).toBeDisabled();
    expect((await content.get(doc.id)).source).toBe("另一台设备的正文");
  } finally {
    await content.cleanup();
  }
});

test("outline preview refreshes and an outdated dialog cannot replace newer local edits", async ({
  page,
  context,
  baseURL,
}) => {
  test.skip(
    process.env.BLOG_TEST_LOCAL_AUTH !== "1",
    "isolated workspace only",
  );
  const content = new ContentHarness(context.request, baseURL || "");
  try {
    const doc = await content.create(
      sampleContent("预览", "## 开头\n\n## 结尾"),
    );
    await page.goto("/manage/?id=" + doc.id);
    const source = page.locator("#document-source");
    await expect(source).toHaveValue(doc.source);
    await page.locator('[data-mode="preview"]').first().click();
    await page.locator("#open-outline").click();
    await page.getByRole("button", { name: "下移开头" }).click();
    await page.locator("#outline-apply").click();
    await expect(page.locator("#document-preview h2").first()).toContainText(
      "结尾",
    );
    await expect
      .poll(async () => (await content.get(doc.id)).source)
      .toBe("## 结尾\n\n## 开头");
    await expect(page.locator("#source-toolbar")).toBeHidden();
    await page.locator('[data-mode="write"]').first().click();
    await page.locator("#open-outline").click();
    await page.getByRole("button", { name: "下移结尾" }).click();
    await source.evaluate((el: HTMLTextAreaElement) => {
      el.value = "新插入的段落";
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await expect(page.locator("#outline-apply")).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(source).toHaveValue("新插入的段落");
    await expect(page.locator("#undo-outline")).toBeHidden();
    await page.locator("#open-outline").click();
    await expect(page.locator("#outline-empty")).toBeVisible();
    await expect
      .poll(async () => (await content.get(doc.id)).source)
      .toBe("新插入的段落");
  } finally {
    await content.cleanup();
  }
});
