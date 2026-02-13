/**
 * Browser Runner - Keep browser open for manual testing
 *
 * Usage: node browser_runner.js
 */

import { chromium } from 'playwright';

const CONFIG = {
    userDataPath: process.env.STORAGE_STATE_PATH || './context/storage_state.json',
    headless: false
};

async function runBrowser() {
    console.log('🌐 Launching browser for manual testing...');
    console.log('   Press Ctrl+C to close\n');

    const browser = await chromium.launch({
        headless: CONFIG.headless,
        args: ['--no-sandbox']
    });

    const context = await browser.newContext({
        storageState: CONFIG.userDataPath,
        viewport: { width: 1280, height: 720 }
    });

    const page = await context.newPage();

    console.log('✅ Browser ready!');
    console.log('📍 Navigate to: https://www.linkedin.com/');

    await page.goto('https://www.linkedin.com/feed/');

    // Keep browser open
    await new Promise(() => {});
}

runBrowser().catch(console.error);
