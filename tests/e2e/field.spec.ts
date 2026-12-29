import AxeBuilder from "@axe-core/playwright";
import type { BrowserContext, Page } from "@playwright/test";
import { test, expect, establishSession } from "./fixtures";
import { ContentHarness, sampleContent, unwrap } from "./content-helpers";

// One bench of public cards serves every test here.
test.describe.configure({ mode: "serial" });

const card = (project: string, more: Record<string, unknown> = {}) => ({ kinds: ["实测记录"], project, components: ["RDMA"], evidence: ["真机实测"], origin: "作者亲历", date: "", conditions: "64 KiB 消息", result: "写平均 445.14 Gb/s，约为标称的 55.6%", cost: "", limits: "多 QP 没有测", status: "待验证", anchor: "#heading", related: "", pick: false, ...more });
const bars = { part: "网口", layer: "net", charts: [{ title: "64 KiB 消息", unit: "Gb/s", rows: [{ name: "标称", value: "800", role: "ref" }, { name: "写", value: "445.14", role: "main" }] }], calc: [{ of: "写", text: "约为标称的 55.6%" }] };

let owner: BrowserContext, content: ContentHarness, ids: string[];
const put = (path: string, data: unknown) => owner.request.put(`/api/field/${path}`, { headers: { Origin: content.origin }, data });
test.beforeAll(async ({ browser, baseURL }) => {
  test.setTimeout(120000);
  owner = await browser.newContext({ baseURL, ignoreHTTPSErrors: true });
  await establishSession(owner, baseURL);
  content = new ContentHarness(owner.request, baseURL!);
  ids = [];
  for (const [title, facts] of [
    ["QA 实测 01｜800 Gb/s 的端口，写到多少", card("B300")],
    ["QA 实测 02｜72 张卡，32 项里通过了 13 项", card("GB300", { result: "32 项里通过 13 项，7 项未测", cost: "多用了一天", components: ["NCCL"] })],
    ["QA 实测 03｜没有数字的一张", card("GB300", { result: "映射对得上，顺序对不上", components: ["NCCL"], status: "已复测" })],
    ["QA 实测 04｜再写一遍", card("B300")], ["QA 实测 05｜换一个口", card("B300")],
  ] as const) {
    const { id } = await content.action(await content.create({ ...sampleContent("field", "正文。\n\n## 小节\n\n原始记录。"), title, visibility: "public" }), "publish");
    await unwrap(await put(id, { version: 0, facts, note: "" }));
    await unwrap(await owner.request.post(`/api/field/${id}/show`, { headers: { Origin: content.origin }, data: { version: 1 } }));
    ids.push(id);
  }
  await unwrap(await put(`${ids[0]}/chart`, bars));
  await unwrap(await put(`${ids[1]}/chart`, { part: "整机验收与交付", read: [{ value: "13", unit: "项", note: "32 项里通过的" }], blank: { value: "7", unit: "项", note: "未测" } }));
  expect((await put(`${ids[2]}/chart`, bars)).status(), "a number the card does not say").toBe(422);
  // The public pages remember their cards for a while.
  const guest = await browser.newContext({ baseURL, ignoreHTTPSErrors: true });
  await expect.poll(async () => (await (await guest.request.get("/blog/field/")).text()).includes('class="bars"'), { timeout: 45000, intervals: [3000] }).toBe(true);
  await guest.close();
});
test.afterAll(async () => { await content?.cleanup(); await owner?.close(); });

const at = (page: Page, i: number) => page.locator(`#m-${ids[i].slice(0, 8)}`);
const still = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
const listen = (page: Page) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  return errors;
};

test("each card opens with what it knows, and a machine is one step away", async ({ page }) => {
  const errors = listen(page);
  await page.goto("/blog/field/");
  await expect(page.locator(".domains svg")).toHaveCount(2);
  await expect(at(page, 0).getByRole("img")).toHaveAccessibleName("单位 Gb/s。标称 800，写 445.14");
  await expect(at(page, 0).locator(".calc")).toHaveText("算得 写约为标称的 55.6%");
  await expect(at(page, 1).locator(".rd-1 b")).toHaveText("13");
  await expect(at(page, 1).locator(".rd-0")).toContainText("未测");
  await expect(at(page, 2).locator(".sentence")).toContainText("顺序对不上");
  for (const text of ["没有覆盖", "这张卡没有写", "记录时间：未注明", "来源：作者亲历", "待验证"]) await expect(at(page, 0)).toContainText(text);
  await expect(at(page, 0).getByRole("link", { name: "核对原始记录" })).toHaveAttribute("href", `/blog/${ids[0]}/#heading`);
  await expect(page.locator(".jump a")).toHaveText(["网口 1", "整机验收与交付 1", "其他 3"]);

  const machine = page.getByRole("link", { name: "GB300 2" });
  await machine.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\?project=GB300$/);
  await expect(page.locator(".card")).toHaveCount(2);
  await expect(machine).toHaveAttribute("aria-current", "true");
  await expect(machine).toBeFocused();
  await expect(page.locator(".jump a")).toHaveText(["整机验收与交付 1", "其他 1"]);
  expect(errors).toEqual([]);
});

test("a condition shows its result at once and can be taken back", async ({ page }) => {
  await page.goto("/blog/field/");
  await page.getByText("按内容、组件和证据筛选").click();
  await page.getByRole("checkbox", { name: /^NCCL/ }).check();
  await page.getByRole("checkbox", { name: /^已复测/ }).check();
  await expect(page).toHaveURL(/component=NCCL&status=/);
  await expect(page.locator(".card")).toHaveCount(1);
  await expect(page.locator(".field-chosen [role=status]")).toHaveText("符合条件的 1 张，共 5 张");
  await page.getByRole("link", { name: "去掉条件 已复测" }).click();
  await expect(page.locator(".card")).toHaveCount(2);
  await expect(page.getByRole("checkbox", { name: /^已复测/ })).not.toBeChecked();
  await page.getByRole("link", { name: "B300 0", exact: true }).click();
  await expect(page.locator(".field-none")).toBeVisible();
  await page.getByRole("link", { name: "清空筛选" }).click();
  await expect(page).toHaveURL(/\/blog\/field\/$/);
  await expect(page.locator(".card")).toHaveCount(5);
});

test("the strip and the result stay in sight while the page moves under them", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/blog/field/");
  await page.getByRole("link", { name: "GB300 2" }).click();
  await expect(page.locator(".w-head .sub")).toContainText("共 5 张卡，按现在的条件是 2 张");
  await page.getByText("按内容、组件和证据筛选").click();
  await page.evaluate(() => { const box = document.querySelector(".field-filters")!.getBoundingClientRect(); scrollBy(0, box.top + 40); });
  await expect(page.locator("html")).toHaveClass(/is-stuck/);
  // The melting edge belongs to the strip, behind its links; the one of the header would cover them.
  const edge = (what: string) => page.evaluate((what) => getComputedStyle(document.querySelector(what)!, "::before").opacity, what);
  await expect.poll(() => edge(".top")).toBe("0");
  expect(await edge(".bar")).toBe("1");
  const strip = (await page.locator(".w-bar .pick-m").boundingBox())!, apply = (await page.locator(".field-apply").boundingBox())!;
  expect(apply.y).toBeGreaterThanOrEqual(strip.y + strip.height);
  // It is a row of its own: whatever it covers it covers whole.
  const panel = (await page.locator(".field-filters").boundingBox())!;
  expect(Math.abs(apply.width - panel.width)).toBeLessThanOrEqual(1);
});

test("two to four cards stand side by side", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" }); // colours are measured, so nothing may be on its way
  await page.goto("/blog/field/");
  const tray = page.getByRole("region", { name: "挑好的实测卡" }), open = tray.getByRole("button", { name: "并排看" });
  const pick = (i: number) => at(page, i).getByRole("checkbox", { name: "放进并排" });
  await expect(tray).toBeHidden();
  await pick(0).check();
  await expect(tray.getByRole("button", { name: "再挑一张就能并排" })).toBeDisabled();
  await pick(2).check();
  // A card stays chosen when a filter takes it off the page.
  await page.getByRole("link", { name: "GB300 2" }).click();
  await expect(at(page, 0)).toHaveCount(0);
  await expect(pick(2)).toBeChecked();
  await expect(at(page, 2)).toHaveClass(/is-picked/);
  await open.click();
  const dialog = page.getByRole("dialog", { name: "并排看" });
  await expect(dialog.getByRole("columnheader")).toHaveCount(2);
  await expect(dialog.getByRole("rowheader")).toHaveText(["读数", "没有覆盖", "条件", "代价", "状态"]);
  await expect(dialog.locator(".bars")).toHaveCount(1);
  const found = await new AxeBuilder({ page }).include(".side-by").analyze();
  expect(found.violations.map((v) => v.id)).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(open).toBeFocused();
  // So it does while an article is read, together with the filter and the order.
  const names = (await tray.locator("p").textContent())!;
  await at(page, 2).locator("h3 a").click();
  await expect(page).toHaveURL(/\/blog\/[0-9a-f]{32}\//);
  await page.goBack();
  await expect(page).toHaveURL(/project=GB300/);
  await expect(tray.locator("p")).toHaveText(names);
  await open.click();
  await expect(dialog.getByRole("columnheader")).toHaveCount(2);
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: "全部 5" }).click();
  await pick(1).check();
  await pick(3).check();
  await expect(pick(4)).toBeDisabled();
  await tray.getByRole("button", { name: "清空" }).click();
  await expect(tray).toBeHidden();
  await expect(pick(0)).toBeFocused();
});

test("without a script everything but the comparison is there", async ({ browser, baseURL }) => {
  const guest = await browser.newContext({ baseURL, ignoreHTTPSErrors: true, javaScriptEnabled: false }), page = await guest.newPage();
  try {
    await page.goto("/blog/field/");
    await expect(page.getByText("放进并排").first()).toBeHidden();
    await page.getByRole("link", { name: "GB300 2" }).click();
    await page.getByText("按内容、组件和证据筛选").click();
    await page.getByRole("checkbox", { name: /^已复测/ }).check();
    await page.getByRole("button", { name: /^查看/ }).click();
    await expect(page).toHaveURL(/project=GB300&status=/);
    await expect(page.locator(".card")).toHaveCount(1);
    await page.getByRole("link", { name: "去掉条件 已复测" }).click();
    await expect(page.locator(".card")).toHaveCount(2);
  } finally { await guest.close(); }
});

test("it reads well in either appearance and at every width", async ({ page }) => {
  test.slow();
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await page.goto("/blog/field/");
    await page.getByText("按内容、组件和证据筛选").click();
    const found = await new AxeBuilder({ page }).analyze();
    expect(found.violations.map((v) => `${v.id} ${v.nodes[0].target}`), colorScheme).toEqual([]);
  }
  for (const width of [320, 390, 640, 900, 1100, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await still(page), `${width}`).toBeLessThanOrEqual(0);
  }
});
