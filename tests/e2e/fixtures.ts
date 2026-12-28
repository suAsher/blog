import { test as base, expect, type BrowserContext, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';

interface DeploymentCredentials { origin: string; username: string; password: string; certificateSPKI?: string }
let cached: DeploymentCredentials | undefined;

export function loadDeploymentCredentials(baseURL: string | undefined): DeploymentCredentials | undefined {
  if (process.env.BLOG_TEST_LOCAL_AUTH === '1') {
    try {
      const origin = new URL(baseURL || '');
      const path = process.env.BLOG_TEST_LOCAL_FIXTURE || '';
      if (origin.protocol !== 'https:' || origin.hostname !== '127.0.0.1' || origin.pathname !== '/' ||
          origin.username || origin.password || origin.search || origin.hash || !/^\/tmp\/[^/]+\.json$/.test(path)) throw new Error();
      const stat = lstatSync(path);
      if (!stat.isFile() || stat.isSymbolicLink() || (stat.mode & 0o077) || stat.uid !== process.getuid?.()) throw new Error();
      const value = JSON.parse(readFileSync(path, 'utf8')) as DeploymentCredentials;
      if (value.origin !== origin.origin || typeof value.username !== 'string' || !value.username.trim() ||
          /[:\r\n]/.test(value.username) || typeof value.password !== 'string' || !value.password.trim()) throw new Error();
      return value;
    } catch { throw new Error('Unable to load local QA credentials for the configured HTTPS origin.'); }
  }
  const target = process.env.BLOG_TEST_SSH_TARGET;
  if (target === undefined) return undefined;
  try {
    const origin = new URL(baseURL || '');
    if (origin.protocol !== 'https:' || origin.username || origin.password ||
        origin.pathname !== '/' || origin.search || origin.hash ||
        !/^[A-Za-z0-9][A-Za-z0-9_.@-]*$/.test(target)) throw new Error();
    if (cached) {
      if (cached.origin !== origin.origin) throw new Error();
      return cached;
    }
    // Explicit opt-in; credentials remain in this process, never in report/config files.
    const raw = execFileSync('ssh', [
      '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes', target,
      'cat /srv/asher-knowledge/secrets/access.json',
    ], { encoding: 'utf8', timeout: 15000, stdio: ['ignore', 'pipe', 'pipe'] });
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
    const record = value as Record<string, unknown>;
    if (typeof record.url !== 'string' || typeof record.username !== 'string' ||
        typeof record.password !== 'string' || !record.username.trim() ||
        !record.password.trim() || /[:\r\n]/.test(record.username)) throw new Error();
    const address = new URL(record.url);
    if (address.origin !== origin.origin || address.protocol !== 'https:' ||
        address.username || address.password || address.search || address.hash ||
        address.pathname !== '/') throw new Error();
    cached = { origin: origin.origin, username: record.username, password: record.password };
    return cached;
  } catch {
    throw new Error('Unable to load deployment credentials for the configured HTTPS origin.');
  }
}

export async function establishSession(context: BrowserContext, baseURL: string | undefined, remember = false, next = '/') {
  const credentials = loadDeploymentCredentials(baseURL);
  if (!credentials) return;
  try {
    const response = await context.request.post(credentials.origin + '/auth/login', {
      headers: { Origin: credentials.origin },
      data: { username: credentials.username, password: credentials.password, remember, next },
    });
    if (response.status() !== 200) throw new Error();
    const result = await response.json();
    if (result.ok !== true) throw new Error();
    const cookies = await context.cookies(credentials.origin);
    if (!cookies.some(cookie => cookie.name === '__Host-asher_session' && cookie.httpOnly && cookie.secure)) throw new Error();
    return result as { ok: true; redirect: string };
  } catch {
    throw new Error('Unable to establish the deployment test session.');
  }
}

export async function submitRealLogin(page: Page, baseURL: string | undefined, remember = false) {
  const credentials = loadDeploymentCredentials(baseURL);
  if (!credentials) throw new Error('Login requires an explicit local QA mode or deployment SSH target.');
  try {
    await page.locator('#username').evaluate((element, value) => {
      (element as HTMLInputElement).value = value;
      element.dispatchEvent(new Event('input', { bubbles: true }));
    }, credentials.username);
    await page.locator('#password').evaluate((element, value) => {
      (element as HTMLInputElement).value = value;
      element.dispatchEvent(new Event('input', { bubbles: true }));
    }, credentials.password);
    await page.locator('#remember').setChecked(remember);
    await page.getByRole('button', { name: '登录', exact: true }).click();
  } catch {
    // Never expose locator evaluation arguments or request bodies in test errors.
    throw new Error('Unable to submit the deployment login form.');
  }
}

export const test = base.extend({
  launchOptions: [async ({ launchOptions }, use) => {
    if (process.env.BLOG_TEST_LOCAL_AUTH !== '1') return use(launchOptions);
    const origin = `https://127.0.0.1:${Number(process.env.BLOG_TEST_LOCAL_PORT || 4443)}`;
    const pin = loadDeploymentCredentials(origin)?.certificateSPKI;
    if (!pin || !/^[A-Za-z0-9+/]{43}=$/.test(pin)) throw new Error('The temporary local QA certificate pin is unavailable.');
    await use({ ...launchOptions, args: [...(launchOptions.args || []), `--ignore-certificate-errors-spki-list=${pin}`] });
  }, { scope: 'worker' }],
  context: async ({ context, baseURL }, use) => {
    await establishSession(context, baseURL);
    await use(context);
  },
});
export { expect, type Page };

/** Picks an appearance the way a reader does: open the menu, then choose. */
export async function chooseTheme(page: Page, name: '亮色' | '暗色' | '跟随系统') {
  await page.locator('[data-theme-menu] > summary').click();
  await page.locator('[data-theme-menu]').getByRole('button', { name, exact: true }).click();
}

/** Switches through the application without touching the page's focus or menus. */
export async function setTheme(page: Page, theme: string) {
  await page.evaluate(mode => document.dispatchEvent(new CustomEvent('asher:choose-theme', { detail: mode })), theme);
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
}

/** The article toolbar keeps the less common actions in its own menu. */
export async function moreOnArticle(page: Page) {
  const menu = page.locator('details.reader-more');
  if (!await menu.evaluate((node: HTMLDetailsElement) => node.open)) await menu.locator('summary').click();
}

/** Signing out sits in the account menu. */
export async function openAccountMenu(page: Page) {
  await page.locator('[data-theme-menu] > summary').click();
}

/** On a small window the main navigation stands behind one button. */
export async function openMenu(page: Page, entry?: string) {
  await page.locator('.site-header.has-menu').waitFor();
  const button = page.locator('.site-header .menu-button');
  if (await button.isVisible() && await button.getAttribute('aria-expanded') !== 'true') await button.click();
  if (!entry) return;
  const item = page.locator('.site-header .menu-item').filter({ has: page.locator('summary', { hasText: entry }) });
  if (!await item.evaluate((node: HTMLDetailsElement) => node.open)) await item.locator('summary').click();
}
