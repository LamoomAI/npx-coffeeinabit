import { chromium } from 'playwright';
import fs from 'fs';

const state = JSON.parse(fs.readFileSync('./browser_state.json', 'utf8'));
const browser = await chromium.connectOverCDP(state.cdpEndpoint);
const context = browser.contexts()[0];
const page = context.pages()[0];

console.log('Navigating to notifications...');
await page.goto('https://www.linkedin.com/notifications/?filter=my_posts_all', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(5000);

console.log('Saving screenshot...');
await page.screenshot({ path: 'notifications_debug.png', fullPage: true });

console.log('Extracting HTML structure...');
const html = await page.content();
fs.writeFileSync('notifications_debug.html', html);

const structure = await page.evaluate(() => {
  const allElements = document.querySelectorAll('*');
  const classNames = new Set();

  allElements.forEach(el => {
    if (el.className && typeof el.className === 'string') {
      el.className.split(' ').forEach(cls => {
        if (cls.includes('notif') || cls.includes('card') || cls.includes('nt-')) {
          classNames.add(cls);
        }
      });
    }
  });

  // Find all data-test attributes
  const dataTestAttrs = new Set();
  document.querySelectorAll('*').forEach(el => {
    Array.from(el.attributes).forEach(attr => {
      if (attr.name.startsWith('data-test')) {
        dataTestAttrs.add(attr.name);
      }
    });
  });

  return {
    relevantClasses: Array.from(classNames).slice(0, 50),
    emberElements: document.querySelectorAll('[id^="ember"]').length,
    dataTestElements: Array.from(dataTestAttrs)
  };
});

console.log('Structure found:', JSON.stringify(structure, null, 2));

console.log('\nFiles saved:');
console.log('  - notifications_debug.png');
console.log('  - notifications_debug.html');
