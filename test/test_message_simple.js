/**
 * Simple message tester - keeps browser open, no page reloads
 *
 * Usage: node test_message_simple.js
 */

import { chromium } from 'playwright';
import readline from 'readline';
import fs from 'fs';
import { sendMessageInConversation, openMessageWindow } from './tools/send_linkedin_message.js';

const CONFIG = {
    userDataPath: process.env.STORAGE_STATE_PATH || './context/storage_state.json',
    targetProfile: 'alena-borykava',
    headless: false,
    dryRun: true,
    stateFile: './browser_state.json',
    useExistingBrowser: true  // Try to connect to existing browser first
};

let browser, context, page;
let isSetup = false;
let isConnectedToExisting = false;

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

async function connectToExistingBrowser() {
    /**
     * Try to connect to existing browser server
     * Returns: true if connected, false if not available
     */
    if (!CONFIG.useExistingBrowser) {
        return false;
    }

    try {
        // Check if browser state file exists
        if (!fs.existsSync(CONFIG.stateFile)) {
            return false;
        }

        // Read browser connection info
        const state = JSON.parse(fs.readFileSync(CONFIG.stateFile, 'utf8'));

        console.log('🔌 Connecting to existing browser...');
        console.log(`   CDP Endpoint: ${state.cdpEndpoint}`);

        // Connect to existing browser
        browser = await chromium.connectOverCDP(state.cdpEndpoint);

        // Get existing context
        const contexts = browser.contexts();
        if (contexts.length === 0) {
            console.log('⚠️  No contexts in existing browser');
            return false;
        }

        context = contexts[0];
        const pages = context.pages();

        if (pages.length === 0) {
            console.log('⚠️  No pages in existing browser');
            return false;
        }

        page = pages[0];

        console.log('✅ Connected to existing browser!');
        console.log(`   Pages open: ${pages.length}`);
        isConnectedToExisting = true;
        return true;

    } catch (error) {
        console.log(`⚠️  Could not connect to existing browser: ${error.message}`);
        return false;
    }
}

async function setupBrowser() {
    if (isSetup) {
        console.log('✅ Browser already setup');
        return;
    }

    // Try to connect to existing browser first
    const connected = await connectToExistingBrowser();

    if (!connected) {
        // Launch new browser
        console.log('🌐 Launching new browser...');
        browser = await chromium.launch({
            headless: CONFIG.headless,
            args: ['--no-sandbox']
        });

        context = await browser.newContext({
            storageState: CONFIG.userDataPath,
            viewport: { width: 1280, height: 720 }
        });

        page = await context.newPage();
        isConnectedToExisting = false;
    }

    // Navigate to profile messaging page
    const profileUrl = `https://www.linkedin.com/in/${CONFIG.targetProfile}/`;
    console.log(`📍 Navigating to: ${profileUrl}`);
    await page.goto(profileUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(2000);

    // Use shared module to open message window
    console.log('📤 Opening message window...');
    await openMessageWindow(page);

    console.log('✅ Browser setup complete\n');
    isSetup = true;
}

async function sendMessage(message) {
    console.log(`\n${'='.repeat(60)}`);
    console.log(`📝 Testing message: "${message}"`);
    console.log('='.repeat(60));

    try {
        // Use shared module that's also used by the actual application
        const result = await sendMessageInConversation(page, message, CONFIG.dryRun);

        if (result.success) {
            console.log('✅ Message ready!');
            if (result.dryRun) {
                console.log('🔶 DRY RUN - Not sending\n');
            } else {
                console.log('✅ Message SENT!\n');
            }
            return true;
        } else {
            throw new Error(result.error);
        }

    } catch (error) {
        console.error(`❌ Error: ${error.message}\n`);
        return false;
    }
}

// ============================================================================
// INTERACTIVE MODE
// ============================================================================

async function interactiveMode() {
    const rl = readline.createInterface({
        input: process.stdin,
        output: process.stdout
    });

    const question = (prompt) => new Promise((resolve) => rl.question(prompt, resolve));

    console.log('\n' + '='.repeat(60));
    console.log('🚀 Interactive Message Tester');
    console.log('='.repeat(60));
    console.log(`Target: ${CONFIG.targetProfile}`);
    console.log(`Dry Run: ${CONFIG.dryRun ? 'YES (safe)' : 'NO (will send!)'}`);
    console.log('\nCommands:');
    console.log('  - Type a message to test it');
    console.log('  - "quit" or "exit" to close');
    console.log('  - "live" to enable live sending');
    console.log('  - "dry" to enable dry-run mode');
    console.log('='.repeat(60) + '\n');

    await setupBrowser();

    while (true) {
        const input = await question('Message > ');
        const cmd = input.trim();

        if (cmd === 'quit' || cmd === 'exit') {
            console.log('👋 Closing browser...');
            if (browser) await browser.close();
            rl.close();
            process.exit(0);
        } else if (cmd === 'live') {
            CONFIG.dryRun = false;
            console.log('⚠️  LIVE MODE - Messages will be sent!\n');
        } else if (cmd === 'dry') {
            CONFIG.dryRun = true;
            console.log('🔶 DRY RUN MODE - Messages will NOT be sent\n');
        } else if (cmd.length > 0) {
            await sendMessage(cmd);
        }
    }
}

// ============================================================================
// SINGLE MESSAGE MODE
// ============================================================================

async function singleMessageMode(message) {
    await setupBrowser();
    const success = await sendMessage(message);

    if (isConnectedToExisting) {
        console.log('\n💡 Test complete. Browser server still running.');
        // Don't close - browser server owns the browser
    } else {
        console.log('\n💡 Browser staying open. Press Ctrl+C to close.');
        await new Promise(() => {}); // Keep alive
    }
}

// ============================================================================
// MAIN
// ============================================================================

const args = process.argv.slice(2);

if (args.length > 0 && args[0] !== 'interactive') {
    // Single message mode
    const message = args.join(' ');
    singleMessageMode(message).catch(console.error);
} else {
    // Interactive mode
    interactiveMode().catch(console.error);
}
