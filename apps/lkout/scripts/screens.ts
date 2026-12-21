import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

type ThemeMode = 'light' | 'dark';

interface ViewportSpec { readonly width: number; readonly height: number; }
interface ScreenSpec { readonly id: string; readonly label: string; readonly query: string; readonly navigate?: (page: PageLike) => Promise<void>; }
interface OverflowInfo { readonly scrollWidth: number; readonly innerWidth: number; readonly offenders: readonly string[]; }
interface CheckResult {
  readonly theme: ThemeMode; readonly width: number; readonly screenId: string; readonly filePath: string;
  readonly overflow: OverflowInfo | null; readonly consoleErrors: readonly string[]; readonly pageErrors: readonly string[];
}

interface LocatorLike { first(): LocatorLike; isVisible(): Promise<boolean>; click(): Promise<void>; }
interface PageLike {
  waitForLoadState(state: string): Promise<void>;
  evaluate<T, A = unknown>(fn: (arg: A) => T | Promise<T>, arg?: A): Promise<T>;
  locator(sel: string): LocatorLike;
  getByRole(role: string, opts?: { name?: RegExp | string }): LocatorLike;
  waitForTimeout(ms: number): Promise<void>;
  on(ev: string, cb: (arg: { type?: () => string; text?: () => string; message?: string }) => void): void;
  goto(url: string, opts?: { waitUntil?: string; timeout?: number }): Promise<unknown>;
  screenshot(opts: { path: string; fullPage?: boolean }): Promise<unknown>;
}
interface BrowserContextLike {
  addInitScript<A>(fn: (arg: A) => void, arg: A): Promise<void>;
  newPage(): Promise<PageLike>;
  close(): Promise<void>;
}
interface BrowserLike {
  newContext(opts: Record<string, unknown>): Promise<BrowserContextLike>;
  close(): Promise<void>;
}

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.resolve(SCRIPT_DIR, '..');
const OUT_DIR = path.resolve(APP_DIR, process.env.LKOUT_SCREENS_DIR ?? 'screens');
const BASE_URL = (process.env.LKOUT_URL ?? 'http://127.0.0.1:5173').replace(/\/+$/, '');
const BASE_PATH = (() => {
  const raw = (process.env.LKOUT_BASE_PATH ?? '/').trim();
  if (!raw || raw === '/') return '/';
  const s = raw.startsWith('/') ? raw : `/${raw}`;
  return s.endsWith('/') ? s : `${s}/`;
})();

const THEME_STORAGE_KEY = 'veza_cabinet_theme_v1';
const THEMES: readonly ThemeMode[] = ['light', 'dark'];
const VIEWPORTS: readonly ViewportSpec[] = [
  { width: 375, height: 812 }, { width: 768, height: 1024 },
  { width: 1280, height: 900 }, { width: 1920, height: 1080 },
];

async function settleUi(page: PageLike): Promise<void> {
  await page.waitForLoadState('networkidle').catch(() => undefined);
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
  });
}

async function openSection(page: PageLike, sectionKey: string, labelPattern: RegExp): Promise<void> {
  const byAttr = page.locator(`[data-section="${sectionKey}"], [data-nav="${sectionKey}"]`).first();
  if (await byAttr.isVisible().catch(() => false)) { await byAttr.click(); await settleUi(page); return; }
  const navBtn = page.getByRole('button', { name: labelPattern }).first();
  if (!(await navBtn.isVisible().catch(() => false))) {
    const menuTrigger = page.getByRole('button', { name: /раздел|меню|навигац/i }).first();
    if (await menuTrigger.isVisible().catch(() => false)) { await menuTrigger.click(); await page.waitForTimeout(150); }
  }
  if (await navBtn.isVisible().catch(() => false)) { await navBtn.click(); await settleUi(page); return; }
  const tab = page.getByRole('tab', { name: labelPattern }).first();
  if (await tab.isVisible().catch(() => false)) { await tab.click(); await settleUi(page); }
}

async function openFirstRequestCard(page: PageLike): Promise<void> {
  await openSection(page, 'requests', /заявк/i);
  const candidate = page.locator('[data-request-id], tbody tr, button:has-text("ЗВ-")').first();
  if (await candidate.isVisible().catch(() => false)) { await candidate.click(); await settleUi(page); }
}

const SCREENS: readonly ScreenSpec[] = [
  { id: 'auth', label: 'Вход', query: '?auth=1' },
  { id: 'projects', label: 'Проекты', query: '?autostart=1', navigate: (p) => openSection(p, 'projects', /проект/i) },
  { id: 'project-tabs', label: 'Проект (вкладки)', query: '?autostart=1', navigate: (p) => openSection(p, 'project_settings', /данные проекта|настройк/i) },
  { id: 'calculations', label: 'Расчёт', query: '?autostart=1', navigate: (p) => openSection(p, 'calculations', /расч[ёе]т/i) },
  { id: 'selection', label: 'Подбор', query: '?autostart=1', navigate: (p) => openSection(p, 'selection', /подбор/i) },
  { id: 'requests', label: 'Заявки', query: '?autostart=1', navigate: (p) => openSection(p, 'requests', /заявк/i) },
  { id: 'request-card', label: 'Карточка заявки', query: '?autostart=1', navigate: openFirstRequestCard },
  { id: 'messages', label: 'Сообщения', query: '?autostart=1', navigate: (p) => openSection(p, 'communication', /сообщен|чат/i) },
  { id: 'files', label: 'Файлы', query: '?autostart=1', navigate: (p) => openSection(p, 'summary', /файл|сводк/i) },
  { id: 'documents', label: 'Документы', query: '?autostart=1', navigate: (p) => openSection(p, 'equipment', /документ|оборудован|спецификац/i) },
  { id: 'profile', label: 'Профиль', query: '?autostart=1', navigate: (p) => openSection(p, 'profile', /профил/i) },
];

async function detectHorizontalOverflow(page: PageLike): Promise<OverflowInfo | null> {
  return page.evaluate(() => {
    const innerWidth = window.innerWidth;
    const scrollWidth = Math.max(document.documentElement.scrollWidth, document.body ? document.body.scrollWidth : 0);
    if (scrollWidth <= innerWidth + 1) return null;
    const offenders: string[] = [];
    const nodes = document.querySelectorAll<HTMLElement>('body *');
    for (const el of nodes) {
      if (offenders.length >= 5) break;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      if (rect.right > innerWidth + 1) {
        const tag = el.tagName.toLowerCase();
        const cls = typeof el.className === 'string' && el.className.trim() ? `.${el.className.trim().split(/\s+/).slice(0, 2).join('.')}` : '';
        offenders.push(`${tag}${cls} (right=${Math.round(rect.right)})`);
      }
    }
    return { scrollWidth, innerWidth, offenders };
  });
}

async function createThemedContext(browser: BrowserLike, theme: ThemeMode, viewport: ViewportSpec): Promise<BrowserContextLike> {
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    colorScheme: theme, reducedMotion: 'reduce', locale: 'ru-RU',
  });
  await context.addInitScript(
    ({ key, mode }: { key: string; mode: ThemeMode }) => {
      window.localStorage.setItem(key, mode);
      document.documentElement.setAttribute('data-theme', mode);
      document.documentElement.classList.toggle('dark', mode === 'dark');
    },
    { key: THEME_STORAGE_KEY, mode: theme },
  );
  return context;
}

async function runScreenCheck(browser: BrowserLike, theme: ThemeMode, viewport: ViewportSpec, screen: ScreenSpec): Promise<CheckResult> {
  const context = await createThemedContext(browser, theme, viewport);
  const page = await context.newPage();
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', (msg) => { if (msg.type?.() === 'error') consoleErrors.push(msg.text?.() ?? ''); });
  page.on('pageerror', (err) => { pageErrors.push(err.message ?? String(err)); });

  const targetUrl = `${BASE_URL}${BASE_PATH}${screen.query}`;
  const outDir = path.join(OUT_DIR, theme, String(viewport.width));
  await fs.mkdir(outDir, { recursive: true });
  const filePath = path.join(outDir, `${screen.id}.png`);

  try {
    await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    await settleUi(page);
    if (screen.navigate) await screen.navigate(page);
    const overflow = await detectHorizontalOverflow(page);
    await page.screenshot({ path: filePath, fullPage: true });
    return { theme, width: viewport.width, screenId: screen.id, filePath, overflow, consoleErrors, pageErrors };
  } finally {
    await context.close();
  }
}

async function main(): Promise<void> {
  await fs.mkdir(OUT_DIR, { recursive: true });
  const modName = 'playwright';
  const pw = (await import(modName)) as { chromium: { launch: (o: { headless: boolean }) => Promise<BrowserLike> } };
  const browser = await pw.chromium.launch({ headless: true });
  const results: CheckResult[] = [];
  try {
    for (const theme of THEMES) {
      for (const viewport of VIEWPORTS) {
        for (const screen of SCREENS) {
          const res = await runScreenCheck(browser, theme, viewport, screen);
          results.push(res);
          const hasErrors = res.overflow !== null || res.consoleErrors.length > 0 || res.pageErrors.length > 0;
          console.log(`[${hasErrors ? 'FAIL' : 'OK'}] ${theme}/${viewport.width}px/${screen.id}`);
          if (res.overflow) console.error(`  overflow: scrollWidth=${res.overflow.scrollWidth} > innerWidth=${res.overflow.innerWidth}`);
          for (const err of res.consoleErrors) console.error(`  console.error: ${err}`);
          for (const err of res.pageErrors) console.error(`  pageerror: ${err}`);
        }
      }
    }
  } finally {
    await browser.close();
  }
  const failed = results.filter((r) => r.overflow !== null || r.consoleErrors.length > 0 || r.pageErrors.length > 0);
  console.log(`\nГотово: ${results.length} снимков в ${path.relative(APP_DIR, OUT_DIR)}, ошибок: ${failed.length}.`);
  if (failed.length > 0) process.exitCode = 1;
}

void main();
