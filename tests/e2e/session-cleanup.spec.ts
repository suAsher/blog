import { test, expect, openAccountMenu } from './fixtures';

test('a failed device purge remains visible after the session has ended', async ({ page }) => {
  test.skip(!process.env.BLOG_TEST_SSH_TARGET && process.env.BLOG_TEST_LOCAL_AUTH !== '1', 'Requires the private session service.');
  await page.goto('/');
  await page.evaluate(() => {
    document.addEventListener('auth:clear', event => {
      const cleanup = (event as CustomEvent).detail;
      cleanup.waitUntil(Promise.reject(new Error('QA device storage unavailable')));
    }, { once: true });
  });
  await openAccountMenu(page);
  await page.getByRole('button', { name: '退出登录', exact: true }).click();
  await expect(page).toHaveURL(/\/login\/\?reason=logout&cleanup=incomplete/);
  await expect(page.locator('#cleanup-warning')).toBeVisible();
  await expect(page.locator('#cleanup-warning')).toContainText('本机存储清理未完成');
  await expect(page.locator('#login-form')).toBeVisible();
});

test('the installed quick-note shortcut opens capture without publishing content', async ({ page }) => {
  await page.goto('/?capture=1');
  const capture = page.getByRole('dialog', { name: /^新建随手记/ });
  await expect(capture).toBeVisible();
  await expect(capture.getByLabel('随手记内容', { exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(capture).not.toBeVisible();
});

test('a sign-out the server does not answer is not pretended', async ({ page }) => {
  test.skip(!process.env.BLOG_TEST_SSH_TARGET && process.env.BLOG_TEST_LOCAL_AUTH !== '1', 'Requires the private session service.');
  await page.goto('/library/');
  await page.route('**/auth/logout', route => route.abort('connectionfailed'));
  await openAccountMenu(page);
  await page.getByRole('button', { name: '退出登录', exact: true }).click();
  const ask = page.getByRole('dialog', { name: '服务器没有回应，还没有退出' });
  await expect(ask).toBeVisible({ timeout: 15000 });
  await ask.getByRole('button', { name: '不退出' }).click();
  await expect(page.locator('#library-results, #library-empty').first()).toBeAttached();
  await openAccountMenu(page);
  await page.getByRole('button', { name: '退出登录', exact: true }).click();
  await ask.getByRole('button', { name: '先锁定这台设备' }).click();
  await expect(page.getByRole('heading', { name: '已锁定' })).toBeVisible();
  await expect(page.locator('#library-results')).toHaveCount(0);
  // The next page finishes it, before it shows anything.
  await page.unroute('**/auth/logout');
  await page.goto('/library/');
  await expect(page).toHaveURL(/\/login\//, { timeout: 15000 });
  expect((await (await page.request.get('/auth/session')).json()).authenticated).toBe(false);
});
