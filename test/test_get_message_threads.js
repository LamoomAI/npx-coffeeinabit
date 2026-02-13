/**
 * Discovery test for get_message_threads tool
 *
 * Sets up a broad network listener for ALL voyagerMessagingGraphQL API calls,
 * navigates to messaging, clicks on conversations, and logs intercepted data
 * to understand LinkedIn's API response structure.
 *
 * Usage: node test/test_get_message_threads.js
 */

import { chromium } from 'playwright';
import fs from 'fs';

const CONFIG = {
    userDataPath: process.env.STORAGE_STATE_PATH || './context/storage_state.json',
    headless: false,
    stateFile: './browser_state.json',
    useExistingBrowser: true
};

let browser, context, page;

// Stores all intercepted API calls for analysis
const interceptedCalls = [];

// Live thread tracking from network data (for data-driven scrolling)
const threads = new Map();

function getOldestThreadActivity(threadsMap) {
    let oldest = Infinity;
    for (const [, thread] of threadsMap) {
        if (thread.lastActivityAt > 0 && thread.lastActivityAt < oldest) {
            oldest = thread.lastActivityAt;
        }
    }
    return oldest === Infinity ? 0 : oldest;
}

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

function setupNetworkListener() {
    console.log('Setting up broad network listener for voyagerMessagingGraphQL calls...\n');

    page.on('response', async (response) => {
        const url = response.url();
        if (!url.includes('voyagerMessagingGraphQL')) return;

        const entry = {
            url,
            status: response.status(),
            timestamp: new Date().toISOString(),
            requestMethod: response.request().method(),
            requestPostData: null,
            responseData: null,
            type: 'unknown'
        };

        // Classify the call type
        if (url.includes('messengerConversations')) {
            entry.type = 'messengerConversations';
        } else if (url.includes('messengerMessages')) {
            entry.type = 'messengerMessages';
        } else {
            // Try to parse queryId from request body
            try {
                const postData = response.request().postData();
                if (postData) {
                    const parsed = JSON.parse(postData);
                    entry.type = parsed.queryId || 'graphql';
                    entry.requestPostData = parsed;
                }
            } catch (e) {
                // ignore
            }
        }

        // Try to read response body
        try {
            const body = await response.text();
            entry.responseData = JSON.parse(body);
        } catch (e) {
            console.log(`  [${entry.type}] Could not read response body: ${e.message}`);
        }

        interceptedCalls.push(entry);
        console.log(`  Intercepted: ${entry.type} (${entry.status}) - ${url.substring(0, 120)}...`);

        // Live-track threads from conversation API responses for data-driven scrolling
        if (entry.type === 'messengerConversations' && entry.responseData) {
            const conversations = entry.responseData?.data?.messengerConversationsBySyncToken?.elements || [];
            for (const conv of conversations) {
                const convUrn = conv.backendUrn;
                if (!convUrn) continue;
                if (!threads.has(convUrn)) {
                    threads.set(convUrn, {
                        conversationId: convUrn,
                        participants: [],
                        messages: [],
                        lastActivityAt: conv.lastActivityAt || 0
                    });
                } else if (conv.lastActivityAt) {
                    threads.get(convUrn).lastActivityAt = conv.lastActivityAt;
                }
            }
        }
    });
}

function extractThreadsFromIntercepted() {
    // Uses global `threads` map (populated live by network listener)
    const processedMessageKeys = new Set();
    const now = Date.now();
    const twentyFourHoursAgo = now - (24 * 60 * 60 * 1000);

    console.log('\n' + '='.repeat(70));
    console.log('ANALYZING INTERCEPTED DATA');
    console.log('='.repeat(70));

    // Process conversation calls
    const conversationCalls = interceptedCalls.filter(c => c.type === 'messengerConversations');
    console.log(`\nConversation API calls: ${conversationCalls.length}`);

    for (const call of conversationCalls) {
        const data = call.responseData;
        if (!data) continue;

        // Log the top-level structure
        console.log('\n--- Conversation Response Structure ---');
        console.log('Top-level keys:', Object.keys(data));
        if (data.data) {
            console.log('data keys:', Object.keys(data.data));
        }

        const conversations = data?.data?.messengerConversationsBySyncToken?.elements || [];
        console.log(`Conversations in this response: ${conversations.length}`);

        for (const conv of conversations) {
            const convUrn = conv.backendUrn || 'unknown';
            const participants = conv.conversationParticipants || [];

            console.log(`\n  Conversation: ${convUrn}`);
            console.log(`  Participants: ${participants.length}`);
            console.log(`  Conv keys: ${Object.keys(conv).join(', ')}`);

            const participantInfo = [];
            for (const p of participants) {
                const member = p.participantType?.member;
                const hostIdentityUrn = p.hostIdentityUrn || '';
                const uniqId = hostIdentityUrn.includes('urn:li:fsd_profile:')
                    ? hostIdentityUrn.split('urn:li:fsd_profile:')[1]
                    : '';
                const name = member
                    ? `${member.firstName?.text || ''} ${member.lastName?.text || ''}`.trim()
                    : 'Unknown';
                const isSelf = member?.distance === 'SELF';

                participantInfo.push({ name, uniqId, isSelf, hostIdentityUrn });
                console.log(`    - ${name} | uniq_id: ${uniqId} | self: ${isSelf}`);
            }

            if (!threads.has(convUrn)) {
                threads.set(convUrn, {
                    conversationId: convUrn,
                    participants: participantInfo,
                    messages: [],
                    lastActivityAt: conv.lastActivityAt || 0
                });
            } else {
                threads.get(convUrn).participants = participantInfo;
            }
        }
    }

    // Process message calls
    const messageCalls = interceptedCalls.filter(c => c.type === 'messengerMessages');
    console.log(`\nMessage API calls: ${messageCalls.length}`);

    for (const call of messageCalls) {
        const data = call.responseData;
        if (!data) continue;

        console.log('\n--- Message Response Structure ---');
        console.log('Top-level keys:', Object.keys(data));
        if (data.data) {
            console.log('data keys:', Object.keys(data.data));
        }

        const elements = data?.data?.messengerMessagesBySyncToken?.elements || [];
        console.log(`Messages in this response: ${elements.length}`);

        for (const msg of elements) {
            const senderInfo = msg.sender || msg.actor;
            const senderMember = senderInfo?.participantType?.member;
            const hostIdentityUrn = senderInfo?.hostIdentityUrn || '';
            const authorUrl = hostIdentityUrn.includes('urn:li:fsd_profile:')
                ? hostIdentityUrn.split('urn:li:fsd_profile:')[1]
                : '';
            const authorName = senderMember
                ? `${senderMember.firstName?.text || ''} ${senderMember.lastName?.text || ''}`.trim()
                : 'Unknown';
            const isSelf = senderMember?.distance === 'SELF';
            const messageText = msg.body?.text || '';
            const deliveredAt = msg.deliveredAt;
            const conversationId = msg.backendConversationUrn || '';

            if (deliveredAt >= twentyFourHoursAgo) {
                const messageKey = `${conversationId}-${deliveredAt}-${messageText}`;
                if (processedMessageKeys.has(messageKey)) continue;
                processedMessageKeys.add(messageKey);

                const thread = threads.get(conversationId);
                if (thread) {
                    thread.messages.push({
                        authorName,
                        authorUrl,
                        isSelf,
                        messageText: messageText.substring(0, 100),
                        deliveredAt,
                        deliveredAtHuman: new Date(deliveredAt).toISOString()
                    });
                }
            }

            // Log first few messages for structure analysis
            if (elements.indexOf(msg) < 3) {
                console.log(`\n  Message keys: ${Object.keys(msg).join(', ')}`);
                console.log(`  Author: ${authorName} (${authorUrl}) self=${isSelf}`);
                console.log(`  Text: "${messageText.substring(0, 80)}..."`);
                console.log(`  DeliveredAt: ${deliveredAt} (${new Date(deliveredAt).toISOString()})`);
                console.log(`  ConversationUrn: ${conversationId}`);
            }
        }
    }

    // Also log any other GraphQL calls we intercepted
    const otherCalls = interceptedCalls.filter(c => c.type !== 'messengerConversations' && c.type !== 'messengerMessages');
    if (otherCalls.length > 0) {
        console.log(`\nOther GraphQL calls: ${otherCalls.length}`);
        for (const call of otherCalls) {
            console.log(`  Type: ${call.type} | URL: ${call.url.substring(0, 120)}`);
        }
    }

    return threads;
}

async function runTest() {
    console.log('\n' + '='.repeat(70));
    console.log('Testing get_message_threads - Network Discovery');
    console.log('='.repeat(70) + '\n');

    await setupBrowser();
    setupNetworkListener();

    // Step 1: Navigate to messaging
    console.log('\n--- Step 1: Navigating to messaging page ---');
    await page.goto('https://www.linkedin.com/messaging/', {
        waitUntil: 'domcontentloaded',
        timeout: 60000
    });
    await page.waitForLoadState('domcontentloaded');
    await new Promise(resolve => setTimeout(resolve, 3000));
    console.log(`Intercepted so far: ${interceptedCalls.length} calls`);

    // Step 2: Wait for conversation list
    console.log('\n--- Step 2: Waiting for conversations list ---');
    try {
        await page.waitForSelector('.msg-conversations-container__conversations-list', {
            timeout: 15000,
            state: 'visible'
        });
        console.log('Conversations list loaded');
    } catch (e) {
        console.log('Conversations list not found, trying alternative selectors...');
        try {
            await page.waitForSelector('[class*="msg-conversations"]', {
                timeout: 10000,
                state: 'visible'
            });
            console.log('Found alternative conversations container');
        } catch (e2) {
            console.log('No conversations container found at all');
        }
    }
    await new Promise(resolve => setTimeout(resolve, 2000));
    console.log(`Intercepted so far: ${interceptedCalls.length} calls`);

    // Step 3: Scroll sidebar until oldest thread is older than cutoff (data-driven)
    const cutoffTimestamp = Date.now() - (24 * 60 * 60 * 1000);
    console.log(`\n--- Step 3: Scrolling until threads older than ${new Date(cutoffTimestamp).toISOString()} ---`);
    const listContainer = page.locator('.msg-conversations-container__conversations-list').first();
    let previousCount = 0;
    let noNewRetries = 0;
    for (let scroll = 0; scroll < 50; scroll++) {
        // Check if oldest thread from network data is past cutoff
        const oldestActivity = getOldestThreadActivity(threads);
        if (oldestActivity > 0 && oldestActivity < cutoffTimestamp) {
            console.log(`Oldest thread activity ${new Date(oldestActivity).toISOString()} is before cutoff, done scrolling`);
            break;
        }

        await listContainer.evaluate(el => el.scrollBy({ top: 600, behavior: 'smooth' }));
        await new Promise(resolve => setTimeout(resolve, 2000));
        const currentCount = await page.locator('li.msg-conversation-listitem').count();
        const currentOldest = getOldestThreadActivity(threads);
        console.log(`Scroll ${scroll + 1}: ${currentCount} items, ${threads.size} threads from network, oldest: ${currentOldest > 0 ? new Date(currentOldest).toISOString() : 'N/A'}`);
        if (currentCount > previousCount) {
            previousCount = currentCount;
            noNewRetries = 0;
        } else {
            noNewRetries++;
            if (noNewRetries >= 3) {
                console.log('No new items after 3 scroll attempts, stopping');
                break;
            }
        }
    }

    // Step 4: Click conversations until we pass the cutoff (sidebar sorted by most recent)
    const recentThreadCount = [...threads.values()].filter(t => t.lastActivityAt >= cutoffTimestamp).length;
    console.log(`\n--- Step 4: Clicking conversations (${recentThreadCount} threads within cutoff) ---`);
    const conversationLinks = await page.locator('li.msg-conversation-listitem .msg-conversation-listitem__link').all();
    console.log(`Found ${conversationLinks.length} conversation items after scrolling`);

    let consecutiveOld = 0;
    for (let i = 0; i < conversationLinks.length; i++) {
        try {
            const msgCountBefore = interceptedCalls.filter(c => c.type === 'messengerMessages').length;
            console.log(`\nClicking conversation ${i + 1}/${conversationLinks.length}...`);
            await conversationLinks[i].scrollIntoViewIfNeeded();
            await new Promise(resolve => setTimeout(resolve, 300));
            await conversationLinks[i].click({ timeout: 10000 });
            await new Promise(resolve => setTimeout(resolve, 3000));

            const msgCountAfter = interceptedCalls.filter(c => c.type === 'messengerMessages').length;
            const newMsgCalls = msgCountAfter - msgCountBefore;

            // Check if any new messages from this click are within cutoff
            let hasRecent = false;
            if (newMsgCalls > 0) {
                const recentCalls = interceptedCalls.slice(-newMsgCalls * 3); // check recent calls
                for (const call of recentCalls) {
                    if (call.type !== 'messengerMessages' || !call.responseData) continue;
                    const elements = call.responseData?.data?.messengerMessagesBySyncToken?.elements
                        || call.responseData?.data?.messengerMessagesByAnchorTimestamp?.elements || [];
                    for (const msg of elements) {
                        if (msg.deliveredAt >= cutoffTimestamp) hasRecent = true;
                    }
                }
            }

            if (!hasRecent && newMsgCalls === 0) {
                consecutiveOld++;
            } else {
                consecutiveOld = 0;
            }

            console.log(`Intercepted so far: ${interceptedCalls.length} calls (+${newMsgCalls} msg calls, recent: ${hasRecent})`);

            if (consecutiveOld >= 3) {
                console.log('3 consecutive conversations with no recent messages, stopping clicks');
                break;
            }
        } catch (e) {
            console.log(`Failed to click conversation ${i + 1}: ${e.message}`);
        }
    }

    // Step 5: Final wait for any pending API calls
    console.log('\n--- Step 5: Final wait for pending API calls ---');
    await new Promise(resolve => setTimeout(resolve, 3000));
    console.log(`Total intercepted calls: ${interceptedCalls.length}`);

    // Step 6: Analyze all intercepted data (populates global `threads` with messages)
    extractThreadsFromIntercepted();

    // Step 7: Print summary
    console.log('\n' + '='.repeat(70));
    console.log('SUMMARY');
    console.log('='.repeat(70));

    console.log(`\nTotal API calls intercepted: ${interceptedCalls.length}`);
    console.log(`  - messengerConversations: ${interceptedCalls.filter(c => c.type === 'messengerConversations').length}`);
    console.log(`  - messengerMessages: ${interceptedCalls.filter(c => c.type === 'messengerMessages').length}`);
    console.log(`  - other: ${interceptedCalls.filter(c => c.type !== 'messengerConversations' && c.type !== 'messengerMessages').length}`);

    console.log(`\nThreads found: ${threads.size}`);
    const now = Date.now();
    const twentyFourHoursAgo = now - (24 * 60 * 60 * 1000);

    let threadsWithRecentMessages = 0;
    for (const [convId, thread] of threads) {
        const recentMessages = thread.messages.filter(m => m.deliveredAt >= twentyFourHoursAgo);
        if (recentMessages.length > 0) {
            threadsWithRecentMessages++;
            const otherParticipant = thread.participants.find(p => !p.isSelf);
            console.log(`\n  Thread: ${convId}`);
            console.log(`    Other person: ${otherParticipant?.name || 'Unknown'} (uniq_id: ${otherParticipant?.uniqId || 'N/A'})`);
            console.log(`    Messages in last 24h: ${recentMessages.length}`);
            for (const msg of recentMessages.slice(0, 3)) {
                console.log(`      [${msg.deliveredAtHuman}] ${msg.isSelf ? 'ME' : msg.authorName}: "${msg.messageText}"`);
            }
            if (recentMessages.length > 3) {
                console.log(`      ... and ${recentMessages.length - 3} more`);
            }
        }
    }
    console.log(`\nThreads with messages in last 24h: ${threadsWithRecentMessages}`);

    // Save raw intercepted data for offline analysis
    const outputPath = './test/test_output_message_threads.json';
    const outputData = {
        timestamp: new Date().toISOString(),
        totalCalls: interceptedCalls.length,
        calls: interceptedCalls.map(c => ({
            type: c.type,
            url: c.url,
            status: c.status,
            timestamp: c.timestamp,
            // Include response structure keys only (not full data to keep file manageable)
            responseKeys: c.responseData ? Object.keys(c.responseData) : null,
            responseDataKeys: c.responseData?.data ? Object.keys(c.responseData.data) : null
        }))
    };
    fs.writeFileSync(outputPath, JSON.stringify(outputData, null, 2));
    console.log(`\nRaw call metadata saved to: ${outputPath}`);

    console.log('\n' + '='.repeat(70) + '\n');
    console.log('Test complete.\n');
    process.exit(0);
}

runTest().catch(error => {
    console.error('Fatal error:', error);
    process.exit(1);
});
