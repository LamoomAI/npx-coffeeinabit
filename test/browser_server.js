/**
 * Browser Server - Keeps browser running in background
 * Runs for hours, test scripts connect to it
 *
 * Usage: node browser_server.js
 */

import { chromium } from 'playwright';
import fs from 'fs';

const CONFIG = {
    userDataPath: process.env.STORAGE_STATE_PATH || './context/storage_state.json',
    debugPort: 9222,
    stateFile: './browser_state.json'
};

async function startBrowserServer() {
    console.log('=' .repeat(70));
    console.log('🌐 Starting Browser Server (Ghost Mode)');
    console.log('='.repeat(70));

    // Launch browser with remote debugging
    const browser = await chromium.launch({
        headless: false,
        args: [
            '--no-sandbox',
            `--remote-debugging-port=${CONFIG.debugPort}`,
            '--disable-blink-features=AutomationControlled'  // Hide automation
        ]
    });

    console.log(`✅ Browser launched with remote debugging on port ${CONFIG.debugPort}`);

    const context = await browser.newContext({
        storageState: CONFIG.userDataPath,
        viewport: { width: 1280, height: 720 }
    });

    const page = await context.newPage();

    // Navigate to LinkedIn feed to keep session active
    console.log('📍 Navigating to LinkedIn...');
    await page.goto('https://www.linkedin.com/feed/', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(2000);

    console.log('✅ Browser ready and logged in');

    // Save connection info (use CDP endpoint instead of wsEndpoint)
    const cdpEndpoint = `http://localhost:${CONFIG.debugPort}`;
    const state = {
        cdpEndpoint,
        debugPort: CONFIG.debugPort,
        startTime: new Date().toISOString(),
        pid: process.pid
    };

    fs.writeFileSync(CONFIG.stateFile, JSON.stringify(state, null, 2));
    console.log(`💾 Connection info saved to: ${CONFIG.stateFile}`);

    console.log('\n' + '='.repeat(70));
    console.log('🎯 Browser Server Running');
    console.log('='.repeat(70));
    console.log(`CDP Endpoint: ${cdpEndpoint}`);
    console.log(`Debug Port: ${CONFIG.debugPort}`);
    console.log(`Process ID: ${process.pid}`);
    console.log('\n💡 To connect from test script:');
    console.log('   node test_message_simple.js "Your message"');
    console.log('\n💡 To stop:');
    console.log(`   kill ${process.pid}`);
    console.log('   or press Ctrl+C');
    console.log('='.repeat(70) + '\n');

    // Keep alive
    console.log('⏳ Browser will stay open... (Ctrl+C to stop)\n');

    // Periodic health check
    setInterval(async () => {
        const time = new Date().toLocaleTimeString();
        const pages = context.pages().length;
        console.log(`[${time}] 💚 Browser alive - ${pages} page(s) open`);
    }, 60000); // Every minute

    // Keep process alive
    await new Promise(() => {});
}

// Handle cleanup
process.on('SIGINT', async () => {
    console.log('\n\n👋 Shutting down browser server...');
    if (fs.existsSync(CONFIG.stateFile)) {
        fs.unlinkSync(CONFIG.stateFile);
    }
    process.exit(0);
});

process.on('SIGTERM', async () => {
    console.log('\n\n👋 Shutting down browser server...');
    if (fs.existsSync(CONFIG.stateFile)) {
        fs.unlinkSync(CONFIG.stateFile);
    }
    process.exit(0);
});

startBrowserServer().catch(error => {
    console.error('❌ Browser server error:', error);
    process.exit(1);
});
