import { logger } from '../utils/logger.js';

// Flow sometimes opens a "what's new" / changelog dialog over the project grid.
// It swallows every click (tile menus, prompt box), so close it first.
const CLOSE_LABELS = /^(get started|got it|dismiss|close|no thanks|skip|maybe later|done)$/i;

export async function dismissAnnouncements(page, { rounds = 3 } = {}) {
  let closed = 0;
  for (let i = 0; i < rounds; i++) {
    const hit = await page.evaluate((src) => {
      const re = new RegExp(src, 'i');
      const visible = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
      const dialogs = [...document.querySelectorAll('[role="dialog"], [aria-modal="true"], dialog[open]')].filter(visible);
      for (const d of dialogs) {
        const text = d.innerText || '';
        // Only announcement-style dialogs; never a confirm/delete dialog.
        if (!/changelog|what'?s new|now live|get started|introducing/i.test(text)) continue;
        const btn = [...d.querySelectorAll('button, a, [role="button"]')].filter(visible)
          .find(b => re.test((b.innerText || b.getAttribute('aria-label') || '').trim()));
        if (btn) { btn.click(); return (btn.innerText || btn.getAttribute('aria-label') || '').trim(); }
      }
      return null;
    }, CLOSE_LABELS.source).catch(() => null);
    if (!hit) break;
    closed++;
    logger.info('Closed Flow announcement dialog', { button: hit });
    await page.waitForTimeout(800);
  }
  if (!closed) {
    // A modal with no matching button: Escape usually closes it.
    const open = await page.evaluate(() => [...document.querySelectorAll('[role="dialog"], [aria-modal="true"]')]
      .some(d => /changelog|what'?s new|get started/i.test(d.innerText || ''))).catch(() => false);
    if (open) { await page.keyboard.press('Escape').catch(() => {}); await page.waitForTimeout(500); closed++; }
  }
  return closed;
}
