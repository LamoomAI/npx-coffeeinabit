/**
 * Test script for get_new_engagers action
 * Tests retrieving people who engaged with your posts in last 24 hours
 *
 * Usage: node test_get_new_engagers.js
 */

import { chromium } from 'playwright';
import fs from 'fs';
import { executeGetNewEngagers } from './tools/get_new_engagers.js';

const CONFIG = {
    userDataPath: process.env.STORAGE_STATE_PATH || './context/storage_state.json',
    headless: false,
    stateFile: './browser_state.json',
    useExistingBrowser: true
};

let browser, context, page;

async function connectToExistingBrowser() {
    if (!CONFIG.useExistingBrowser) {
        return false;
    }

    try {
        if (!fs.existsSync(CONFIG.stateFile)) {
            return false;
        }

        const state = JSON.parse(fs.readFileSync(CONFIG.stateFile, 'utf8'));

        console.log('🔌 Connecting to existing browser...');
        console.log(`   CDP Endpoint: ${state.cdpEndpoint}`);

        browser = await chromium.connectOverCDP(state.cdpEndpoint);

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
        return true;

    } catch (error) {
        console.log(`⚠️  Could not connect to existing browser: ${error.message}`);
        return false;
    }
}

async function setupBrowser() {
    const connected = await connectToExistingBrowser();

    if (!connected) {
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
    }

    console.log('✅ Browser ready\n');
}

async function runTest() {
    console.log('\n' + '='.repeat(70));
    console.log('🧪 Testing get_new_engagers action');
    console.log('='.repeat(70) + '\n');

    await setupBrowser();

    // Create action object like the backend would send
    const action = {
        action: 'get_new_engagers',
        action_id: 'test_' + Date.now(),
        parameters: {}
    };

    console.log('📊 Executing get_new_engagers...\n');

    try {
        const result = await executeGetNewEngagers(page, action);

        console.log('\n' + '='.repeat(70));
        console.log('📋 RESULTS');
        console.log('='.repeat(70));

        console.log('Status:', result.status);
        console.log('Action:', result.action);

        if (result.status === 'success') {
            console.log('\n✅ SUCCESS!');
            console.log(`\n📊 Statistics:`);
            console.log(`   Total engagers: ${result.result.newEngagersCount}`);
            console.log(`   Posts visited: ${result.result.postsProcessed}`);

            if (result.result.newEngagers.length > 0) {
                console.log(`\n👥 Sample engagers (first 5):`);
                result.result.newEngagers.slice(0, 5).forEach((engager, index) => {
                    console.log(`\n   ${index + 1}. ${engager.name || 'Unknown'}`);
                    console.log(`      Username: ${engager.username}`);
                    console.log(`      Type: ${engager.engagementType}`);
                    console.log(`      Profile: ${engager.profileUrl}`);
                    if (engager.postUrl) {
                        console.log(`      Post: ${engager.postUrl}`);
                    }
                });

                console.log(`\n💾 Full results:`);
                console.log(JSON.stringify(result.result, null, 2));
            } else {
                console.log('\n   No engagers found in last 24 hours');
            }
        } else {
            console.log('\n❌ FAILED');
            console.log('Error:', result.result.error || 'Unknown error');
        }

        console.log('\n' + '='.repeat(70) + '\n');

    } catch (error) {
        console.error('\n❌ Test failed with error:', error.message);
        console.error('Stack trace:', error.stack);
    }

    console.log('💡 Test complete.\n');
    process.exit(0);
}

// Run test
runTest().catch(error => {
    console.error('Fatal error:', error);
    process.exit(1);
});
