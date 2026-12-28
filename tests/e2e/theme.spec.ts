import AxeBuilder from '@axe-core/playwright';
import { test, expect, chooseTheme } from './fixtures';

const html = 'html';

test.describe('appearance', () => {
  test('follows the device until a choice is made, then keeps the choice', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.goto('/');
    await expect(page.locator(html)).toHaveAttribute('data-theme-mode', 'system');
    await expect(page.locator(html)).toHaveAttribute('data-theme', 'dark');
    await page.emulateMedia({ colorScheme: 'light' });
    await expect(page.locator(html)).toHaveAttribute('data-theme', 'light');
    await expect(page.locator(html)).not.toHaveAttribute('data-theme-switching');

    await chooseTheme(page, '暗色');
    await expect(page.locator(html)).toHaveAttribute('data-theme', 'dark');
    await expect(page.locator('[data-theme-menu]')).not.toHaveAttribute('open');
    await expect(page.locator('[data-theme-menu] > summary')).toHaveAccessibleName('外观：暗色');
    await page.goto('/articles/?examples=1');
    await page.reload();
    await expect(page.locator(html)).toHaveAttribute('data-theme', 'dark');

    await chooseTheme(page, '跟随系统');
    await expect(page.locator(html)).toHaveAttribute('data-theme', 'light');
    expect(await page.evaluate(() => localStorage.getItem('asher-theme'))).toBeNull();
  });

  test('the menu closes with Escape and an outside click, and works from the keyboard', async ({ page }) => {
    await page.goto('/about/');
    const menu = page.locator('[data-theme-menu]');
    const opener = menu.locator('summary');
    await opener.focus();
    await page.keyboard.press('Enter');
    await expect(menu).toHaveAttribute('open', '');
    await page.keyboard.press('Escape');
    await expect(menu).not.toHaveAttribute('open');
    await expect(opener).toBeFocused();
    await opener.click();
    await page.locator('h1').click({ position: { x: 6, y: 6 } });
    await expect(menu).not.toHaveAttribute('open');
  });

  test('one choice covers open tabs, the login page and the public blog', async ({ page, context }) => {
    test.skip(process.env.BLOG_TEST_LOCAL_AUTH !== '1', 'Requires the local Go service.');
    const errors: string[] = [];
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    await page.goto('/blog/');
    const peer = await context.newPage();
    await peer.goto('/about/');
    await chooseTheme(page, '暗色');
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(18, 21, 30)');
    await expect(peer.locator(html)).toHaveAttribute('data-theme', 'dark');
    await expect(peer.locator('body')).toHaveCSS('background-color', 'rgb(18, 21, 30)');
    await peer.close();
    await context.clearCookies();
    await page.goto('/login/');
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(18, 21, 30)');
    expect(errors).toEqual([]);
  });

  for (const theme of ['light', 'dark']) {
    test(`every section keeps readable contrast in ${theme}`, async ({ page }) => {
      await page.addInitScript(value => localStorage.setItem('asher-theme', value), theme);
      const low: unknown[] = [];
      for (const path of ['/', '/learn/', '/lab/', '/library/', '/inbox/', '/workspaces/', '/ask/', '/search/', '/account/', '/about/', '/offline/', '/board/', '/blog/']) {
        await page.goto(path);
        await expect(page.locator('h1').first()).toBeVisible();
        const result = await new AxeBuilder({ page }).withRules(['color-contrast']).analyze();
        low.push(...result.violations.flatMap(item => item.nodes.map(node => ({ path, target: node.target, why: node.any[0]?.message }))));
      }
      expect(low).toEqual([]);
    });
  }

  test('diagrams are redrawn in the chosen appearance', async ({ page }) => {
    await page.goto('/lab/');
    await page.locator('#lab-diagram').scrollIntoViewIfNeeded();
    const drawing = page.locator('#lab-diagram .diagram-stage svg');
    await expect(drawing).toBeVisible({ timeout: 15_000 });
    const first = await drawing.getAttribute('id');
    await chooseTheme(page, '暗色');
    await expect.poll(() => drawing.getAttribute('id')).not.toBe(first);
  });
});
