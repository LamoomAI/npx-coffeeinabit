/**
 * Test script for get_content_search_posts action
 * Tests scraping LinkedIn content search results (posts about a topic)
 *
 * This is a DRY-RUN test — it only scrapes and logs, does NOT post any comments.
 * The company_name parameter shows what would be passed to the backend for
 * "commenting on behalf of company" flow.
 *
 * Usage: node test/test_get_content_search_posts.js [search_url]
 */

import { chromium } from 'playwright';
import fs from 'fs';
import { executeGetContentSearchPosts } from '../tools/get_content_search_posts.js';

const CONFIG = {
    userDataPath: process.env.STORAGE_STATE_PATH || './context/storage_state.json',
    headless: false,
    stateFile: './browser_state.json',
    useExistingBrowser: true,
    // Default content search URL for testing
    searchUrl: process.argv[2] || 'https://www.linkedin.com/search/results/content/?keywords=AI%20SDR&origin=SWITCH_SEARCH_VERTICAL',
    // Company name for "comment on behalf of company" flow
    companyName: 'coffeeinabit'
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

        console.log('Connecting to existing browser...');
        console.log(`   CDP Endpoint: ${state.cdpEndpoint}`);

        browser = await chromium.connectOverCDP(state.cdpEndpoint);

        const contexts = browser.contexts();
        if (contexts.length === 0) {
            console.log('No contexts in existing browser');
            return false;
        }

        context = contexts[0];
        const pages = context.pages();

        if (pages.length === 0) {
            console.log('No pages in existing browser');
            return false;
        }

        page = pages[0];

        console.log('Connected to existing browser!');
        console.log(`   Pages open: ${pages.length}`);
        return true;

    } catch (error) {
        console.log(`Could not connect to existing browser: ${error.message}`);
        return false;
    }
}

async function setupBrowser() {
    const connected = await connectToExistingBrowser();

    if (!connected) {
        console.log('Launching new browser...');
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

    console.log('Browser ready\n');
}

async function runTest() {
    console.log('\n' + '='.repeat(70));
    console.log('DRY-RUN: Testing get_content_search_posts action');
    console.log(`Company: ${CONFIG.companyName} (comments would be on behalf of this company)`);
    console.log('='.repeat(70) + '\n');

    await setupBrowser();

    // Create action object like the backend would send
    // company_name is passed in parameters — backend uses it for LLM prompt context
    const action = {
        action: 'get_content_search_posts',
        action_id: 'test_' + Date.now(),
        parameters: {
            url: CONFIG.searchUrl,
            company_name: CONFIG.companyName
        }
    };

    console.log(`Search URL: ${CONFIG.searchUrl}`);
    console.log(`Company: ${CONFIG.companyName} (dry-run, no comments will be posted)\n`);
    console.log('Executing get_content_search_posts...\n');

    try {
        const result = await executeGetContentSearchPosts(page, action);

        console.log('\n' + '='.repeat(70));
        console.log('DRY-RUN RESULTS (no comments posted)');
        console.log('='.repeat(70));

        console.log('Status:', result.status);
        console.log('Action:', result.action);

        if (result.status === 'success') {
            console.log('\nSUCCESS!');
            console.log(`\nStatistics:`);
            console.log(`   Total posts scraped: ${result.result.postsCount}`);
            console.log(`   Pages processed: ${result.result.pagesProcessed}`);
            console.log(`   Search URL: ${result.result.url}`);
            console.log(`   Company for comments: ${CONFIG.companyName}`);

            if (result.result.posts.length > 0) {
                console.log(`\nScraped posts (first 5):`);
                result.result.posts.slice(0, 5).forEach((post, index) => {
                    console.log(`\n   ${index + 1}. ${post.authorName || 'Unknown Author'} (@${post.authorUsername || '???'})`);
                    console.log(`      Headline: ${post.authorHeadline || 'N/A'}`);
                    console.log(`      Text: ${(post.postText || '').substring(0, 120)}...`);
                    console.log(`      Reactions: ${post.reactionCount} | Comments: ${post.commentCount}`);
                    console.log(`      URL: ${post.postUrl}`);
                    console.log(`      [DRY-RUN] Would send to backend for ${CONFIG.companyName} comment generation`);
                });

                console.log(`\nFull results:`);
                console.log(JSON.stringify(result.result, null, 2));
            } else {
                console.log('\n   No posts found for this search query');
            }
        } else {
            console.log('\nFAILED');
            console.log('Error:', result.result.error || 'Unknown error');
        }

        console.log('\n' + '='.repeat(70) + '\n');

    } catch (error) {
        console.error('\nTest failed with error:', error.message);
        console.error('Stack trace:', error.stack);
    }

    console.log('DRY-RUN test complete. No comments were posted.\n');
    process.exit(0);
}

// Run test
runTest().catch(error => {
    console.error('Fatal error:', error);
    process.exit(1);
});
