import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';

export async function browse({ origin, root, save }) {
  // Reuse the checker's Playwright installation without changing the workspaces.
  const { chromium } = createRequire(import.meta.url)(process.env.QA_PLAYWRIGHT || 'playwright');
  const browser = await chromium.launch({ channel: process.env.QA_CHANNEL || 'chrome', args: ['--mute-audio'] });
  const page = await browser.newPage({ viewport: { width: 1366, height: 830 } });
  page.setDefaultTimeout(10000);
  const evidence = { browser: browser.version(), errors: [] };
  page.on('pageerror', err => evidence.errors.push(err.name + ': ' + err.message.split('?')[0]));
  const shot = name => page.screenshot({ path: join(root, name + '.png') });
  const button = name => page.getByRole('button', { name, exact: true });
  const press = key => page.keyboard.press(key);
  try {
    await page.goto(origin);
    const link = page.locator('a[href="/watch/1"]').first();
    await link.waitFor();
    for (let i = 0; i < 40; i++) {
      await press('Tab');
      if (await page.evaluate(() => document.activeElement?.getAttribute('href') === '/watch/1')) break;
    }
    assert(await page.evaluate(() => document.activeElement?.getAttribute('href') === '/watch/1'), 'Tab did not reach Play');
    await shot('home');
    const start = performance.now();
    await press('Enter');
    await page.waitForFunction(() => {
      const video = document.querySelector('video');
      return video?.currentTime > 0 && video.videoWidth > 0;
    });
    evidence.playingMs = performance.now() - start;
    await press('k');
    await page.waitForFunction(() => document.querySelector('video').paused);
    await button('Subtitles').press('Enter');
    await page.getByRole('menuitemradio', { name: /English/i }).first().press('Enter');
    await page.locator('video').evaluate(v => { v.currentTime = 3; });
    await page.waitForFunction(() => Array.from(document.querySelector('video').textTracks)
      .some(track => track.mode !== 'disabled' && Array.from(track.activeCues ?? []).some(cue => cue.text.includes('Atlas 星'))));
    await page.getByText('Atlas 星', { exact: true }).first().waitFor();
    evidence.activeCaption = 'Atlas 星';
    await shot('caption');
    await button('Back').press('Enter');
    await page.waitForFunction(() => !location.pathname.startsWith('/watch/') && !document.querySelector('video'));
    await page.getByText('Atlas QA', { exact: false }).first().waitFor();
    await page.waitForFunction(() => document.activeElement?.getAttribute('href') === '/watch/1');
    evidence.restoredPlayFocus = true;
    await shot('back');
    await page.setViewportSize({ width: 320, height: 720 });
    const checkWidth = async () => assert(await page.evaluate(() =>
      document.documentElement.scrollWidth <= innerWidth), 'Unexpected horizontal page scroll');
    await checkWidth();
    await page.locator('article[data-card-id]').first().waitFor();
    assert.equal(await page.getByText('Customize Home', { exact: true }).count(), 0);
    await page.locator('button[aria-haspopup=menu]').first().click();
    await page.getByRole('menuitem', { name: 'Customize Home' }).click();
    await button('Reset row order and visibility').waitFor();
    await checkWidth();
    await shot('customize');
    await page.getByRole('navigation', { name: 'Sections' }).getByText('Home', { exact: true }).click();
    await page.locator('article[data-card-id]').first().waitFor();
    await shot('compact-home');
    assert.deepEqual(evidence.errors, []);
  } catch (error) {
    await shot('failure').catch(() => {});
    throw error;
  } finally {
    save('web', evidence);
    console.log(evidence);
    await browser.close();
  }
}
