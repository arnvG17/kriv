import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright-core';

const origin = process.argv[2] ?? 'http://127.0.0.1:3100';
const out = path.resolve('.kriv/landing-verification');
await fs.mkdir(out, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.SCROLLCRAFT_CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
const results = [];
try {
  for (const variant of [
    { name: 'desktop', width: 1440, height: 1000 },
    { name: 'mobile', width: 390, height: 844 },
    { name: 'compact', width: 360, height: 640 },
    { name: 'reduced', width: 1440, height: 1000, reducedMotion: 'reduce' },
    { name: 'no-js', width: 390, height: 844, javaScriptEnabled: false },
  ]) {
    const context = await browser.newContext({ viewport: { width: variant.width, height: variant.height }, reducedMotion: variant.reducedMotion, javaScriptEnabled: variant.javaScriptEnabled });
    // No native pointer capture/lock in any automated context.
    await context.addInitScript(() => {
      Element.prototype.requestPointerLock = () => Promise.resolve();
      Element.prototype.setPointerCapture = () => {};
      Element.prototype.releasePointerCapture = () => {};
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', message => { if (message.type() === 'error' || (message.type() === 'warning' && message.text().includes('scrollcraft'))) errors.push(`${message.text()} ${JSON.stringify(message.location())}`); });
    page.on('response', response => { if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`); });
    await page.goto(new URL('/about', origin).href, { waitUntil: 'networkidle' });
    if (variant.javaScriptEnabled !== false) {
      await page.locator('.craft-site[data-motion-ready="true"]').waitFor();
      await page.evaluate(() => document.fonts.ready);
    }
    await page.screenshot({ path: path.join(out, `${variant.name}-opening.png`) });
    assert.equal(await page.getByRole('heading', { level: 1 }).innerText(), 'Big ideas.\nBetter cuts.');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert.ok(overflow <= 1, `${variant.name}: horizontal overflow ${overflow}`);

    if (variant.javaScriptEnabled !== false) {
      await page.getByRole('button', { name: 'Short & punchy', exact: true }).click();
      await page.getByRole('heading', { name: 'Make an entrance.' }).waitFor();
      assert.equal(await page.getByRole('button', { name: 'Short & punchy', exact: true }).getAttribute('aria-pressed'), 'true');
      await page.getByRole('button', { name: 'The full picture', exact: true }).click();
      await page.getByRole('heading', { name: 'Take the long way.' }).waitFor();
      assert.equal(await page.getByRole('link', { name: 'Find your editor', exact: true }).first().getAttribute('href'), '/app?view=editors');
      await page.evaluate(() => scrollTo(0, 0));
      if (variant.width <= 800) {
        await page.getByRole('button', { name: 'Open navigation' }).click();
        await page.getByRole('navigation').getByRole('link', { name: 'How it works' }).click();
        assert.equal(await page.getByRole('button', { name: 'Open navigation' }).getAttribute('aria-expanded'), 'false');
      }
    }

    const samples = [];
    for (const selector of ['.craft-hero', '#styles', '#how-it-works', '#the-cut', '.craft-close']) {
      const box = await page.locator(selector).boundingBox();
      const top = await page.locator(selector).evaluate(el => el.getBoundingClientRect().top + scrollY);
      const span = selector === '.craft-hero' ? Math.min(box.height, variant.height) * .8 : selector === '#the-cut' && variant.javaScriptEnabled !== false && !variant.reducedMotion ? box.height - variant.height : Math.max(box.height - variant.height, 0);
      for (const fraction of selector === '#the-cut' || selector === '.craft-hero' ? [0, .25, .5, .75, 1] : [0, .5]) {
        const y = Math.round(top + span * fraction);
        await page.evaluate(y => scrollTo({ top: y, behavior: 'instant' }), y);
        await page.waitForTimeout(700);
        const label = selector.replace(/^[.#]/, '').replace('craft-', '');
        const filename = `${variant.name}-${label}-${fraction}.png`;
        await page.screenshot({ path: path.join(out, filename) });
        if (selector === '.craft-hero') {
          const clearance = await page.evaluate(() => {
            const photo = document.querySelector('.craft-print-front figure').getBoundingClientRect();
            const note = document.querySelector('.craft-collage-caption').getBoundingClientRect();
            return note.top < innerHeight && photo.bottom > 0 ? note.top - photo.bottom : 100;
          });
          assert.ok(clearance >= 3, `${variant.name}: moving print collides with caption (${clearance}px)`);
        }
        samples.push({ selector, fraction, y, filename });
      }
    }
    await page.evaluate(() => scrollTo({ top: document.body.scrollHeight, behavior: 'instant' }));
    await page.screenshot({ path: path.join(out, `${variant.name}-ending.png`) });
    const brokenImages = await page.locator('img').evaluateAll(images => images.filter(img => !img.complete || img.naturalWidth === 0).map(img => img.src));
    assert.deepEqual(brokenImages, [], `${variant.name}: broken images`);
    assert.deepEqual(errors, [], `${variant.name}: browser errors`);
    if (variant.reducedMotion) assert.ok(await page.locator('#the-cut').evaluate(el => el.offsetHeight) < 1500, 'Reduced motion should remove pinned travel');
    results.push({ ...variant, overflow, errors, samples });
    await context.close();
    console.log(`PASS ${variant.name}: layout, images, motion states${variant.javaScriptEnabled === false ? ', static fallback' : ', style controls and workspace links'}`);
  }
  await fs.writeFile(path.join(out, 'results.json'), JSON.stringify(results, null, 2));
} finally { await browser.close(); }
