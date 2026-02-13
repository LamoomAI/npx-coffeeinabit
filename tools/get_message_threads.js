import { safeGoto } from './navigation.js';
import { waitRandom, humanLikeClick } from './human_mouse.js';

/**
 * Parse conversation participants from API response.
 * Returns a map of conversationUrn -> { participants, lastActivityAt }
 */
function parseConversations(data, threadsMap) {
  const conversations = data?.data?.messengerConversationsBySyncToken?.elements;
  if (!conversations) return;

  for (const conv of conversations) {
    const convUrn = conv.backendUrn;
    if (!convUrn) continue;

    const participants = (conv.conversationParticipants || []).map(p => {
      const member = p.participantType?.member;
      const hostIdentityUrn = p.hostIdentityUrn || '';
      const uniqId = hostIdentityUrn.includes('urn:li:fsd_profile:')
        ? hostIdentityUrn.split('urn:li:fsd_profile:')[1]
        : '';
      const name = member
        ? `${member.firstName?.text || ''} ${member.lastName?.text || ''}`.trim()
        : 'Unknown';
      const isSelf = member?.distance === 'SELF';
      return { name, uniqId, isSelf };
    });

    if (!threadsMap.has(convUrn)) {
      threadsMap.set(convUrn, {
        conversationId: convUrn,
        participants,
        messages: [],
        lastActivityAt: conv.lastActivityAt || 0
      });
    } else {
      // Update participants if we got better data
      const existing = threadsMap.get(convUrn);
      if (participants.length > 0) {
        existing.participants = participants;
      }
      if (conv.lastActivityAt) {
        existing.lastActivityAt = conv.lastActivityAt;
      }
    }
  }
}

/**
 * Parse messages from API response into threadsMap
 */
function parseMessages(data, threadsMap, processedMessageKeys) {
  const elements = data?.data?.messengerMessagesBySyncToken?.elements
    || data?.data?.messengerMessagesByAnchorTimestamp?.elements;
  if (!elements) return 0;

  let addedCount = 0;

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

    if (!messageText || !deliveredAt || !conversationId) continue;

    const messageKey = `${conversationId}-${deliveredAt}-${messageText}`;
    if (processedMessageKeys.has(messageKey)) continue;
    processedMessageKeys.add(messageKey);

    // Ensure thread entry exists
    if (!threadsMap.has(conversationId)) {
      threadsMap.set(conversationId, {
        conversationId,
        participants: [],
        messages: [],
        lastActivityAt: 0
      });
    }

    threadsMap.get(conversationId).messages.push({
      authorName,
      authorUrl,
      isSelf,
      messageText,
      deliveredAt,
      networkTimestamp: new Date().toISOString()
    });
    addedCount++;
  }

  return addedCount;
}

/**
 * Create a route handler that intercepts voyagerMessagingGraphQL calls
 * and feeds data into threadsMap
 */
function createRouteHandler(threadsMap, processedMessageKeys) {
  return async (route) => {
    const url = route.request().url();

    if (url.includes('messengerConversations')) {
      const response = await route.fetch();
      try {
        const body = await response.text();
        const data = JSON.parse(body);
        parseConversations(data, threadsMap);
        console.log(`[GetMessageThreads] [${new Date().toISOString()}] Parsed conversations, threads now: ${threadsMap.size}`);
      } catch (error) {
        console.error('[GetMessageThreads] Error parsing conversations:', error.message);
      }
      try { await route.fulfill({ response }); } catch (e) { /* ignore */ }
      return;
    }

    if (url.includes('messengerMessages')) {
      const response = await route.fetch();
      try {
        const body = await response.text();
        const data = JSON.parse(body);
        const added = parseMessages(data, threadsMap, processedMessageKeys);
        console.log(`[GetMessageThreads] [${new Date().toISOString()}] Parsed ${added} messages`);
      } catch (error) {
        console.error('[GetMessageThreads] Error parsing messages:', error.message);
      }
      try { await route.fulfill({ response }); } catch (e) { /* ignore */ }
      return;
    }

    await route.continue();
  };
}

/**
 * Scroll the conversation list sidebar until the oldest loaded thread
 * is older than cutoffTimestamp (data-driven, not fixed count)
 */
async function scrollConversationList(page, threadsMap, cutoffTimestamp) {
  const listContainer = page.locator('.msg-conversations-container__conversations-list').first();
  const exists = await listContainer.count();
  if (!exists) return;

  let previousSize = threadsMap.size;
  let noNewRetries = 0;
  const maxScrolls = 50; // safety limit

  for (let i = 0; i < maxScrolls; i++) {
    // Check if oldest loaded thread is already past the cutoff
    const oldestActivity = getOldestActivity(threadsMap);
    if (oldestActivity > 0 && oldestActivity < cutoffTimestamp) {
      console.log(`[GetMessageThreads] Oldest thread activity ${new Date(oldestActivity).toISOString()} is before cutoff ${new Date(cutoffTimestamp).toISOString()}, done scrolling`);
      break;
    }

    await listContainer.evaluate(el => {
      el.scrollBy({ top: 600, behavior: 'smooth' });
    });
    await new Promise(resolve => setTimeout(resolve, 2000));

    if (threadsMap.size > previousSize) {
      console.log(`[GetMessageThreads] Scroll ${i + 1}: ${threadsMap.size} threads (${threadsMap.size - previousSize} new), oldest: ${new Date(getOldestActivity(threadsMap)).toISOString()}`);
      previousSize = threadsMap.size;
      noNewRetries = 0;
    } else {
      noNewRetries++;
      if (noNewRetries >= 3) {
        console.log('[GetMessageThreads] No new threads after 3 scroll attempts, stopping');
        break;
      }
    }
  }
}

function getOldestActivity(threadsMap) {
  let oldest = Infinity;
  for (const [, thread] of threadsMap) {
    if (thread.lastActivityAt > 0 && thread.lastActivityAt < oldest) {
      oldest = thread.lastActivityAt;
    }
  }
  return oldest === Infinity ? 0 : oldest;
}

/**
 * Click only on conversations whose lastActivityAt (from network data) >= cutoffTimestamp.
 * Sidebar is sorted by most recent first, so we stop once we hit old threads.
 */
async function clickConversationsToLoadMessages(page, threadsMap, cutoffTimestamp) {
  // Build ordered list of recent thread IDs from network data
  const recentThreads = [...threadsMap.values()]
    .filter(t => t.lastActivityAt >= cutoffTimestamp)
    .sort((a, b) => b.lastActivityAt - a.lastActivityAt);

  console.log(`[GetMessageThreads] ${recentThreads.length} threads with activity since ${new Date(cutoffTimestamp).toISOString()}`);

  const conversationItems = await page.locator('li.msg-conversation-listitem .msg-conversation-listitem__link').all();
  console.log(`[GetMessageThreads] ${conversationItems.length} conversation items in sidebar`);

  // Click only as many items as there are recent threads (sidebar is sorted same as API)
  const clickCount = Math.min(recentThreads.length, conversationItems.length);

  for (let i = 0; i < clickCount; i++) {
    const item = conversationItems[i];

    try {
      await item.scrollIntoViewIfNeeded();
      await waitRandom(200, 400);

      const clicked = await humanLikeClick(page, item, {
        timeout: 10000,
        postClickDelay: [800, 1500],
        fallback: { force: true }
      });

      if (!clicked) {
        console.log(`[GetMessageThreads] Could not click conversation ${i + 1}, skipping`);
        continue;
      }

      await new Promise(resolve => setTimeout(resolve, 2000));
      console.log(`[GetMessageThreads] Clicked ${i + 1}/${clickCount}`);

    } catch (error) {
      console.error(`[GetMessageThreads] Error clicking conversation ${i + 1}:`, error.message);
    }
  }
}

/**
 * Filter threads to only include messages from the last 24 hours
 * and build the final result structure
 */
function buildResult(threadsMap, cutoffTimestamp) {
  const result = [];

  for (const [, thread] of threadsMap) {
    const recentMessages = thread.messages
      .filter(m => m.deliveredAt >= cutoffTimestamp)
      .sort((a, b) => a.deliveredAt - b.deliveredAt);

    if (recentMessages.length === 0) continue;

    result.push({
      thread_id: thread.conversationId,
      participants: thread.participants.map(p => ({
        name: p.name,
        uniq_id: p.uniqId,
        is_self: p.isSelf
      })),
      last_activity_at: thread.lastActivityAt,
      last_activity_at_iso: thread.lastActivityAt ? new Date(thread.lastActivityAt).toISOString() : null,
      messages: recentMessages.map(m => ({
        author: m.authorName,
        author_id: m.authorUrl,
        is_self: m.isSelf,
        text: m.messageText,
        timestamp: m.deliveredAt,
        timestamp_iso: new Date(m.deliveredAt).toISOString(),
        network_intercepted_at: m.networkTimestamp
      })),
      message_count: recentMessages.length
    });
  }

  // Sort threads by most recent message first
  result.sort((a, b) => {
    const aLatest = a.messages[a.messages.length - 1]?.timestamp || 0;
    const bLatest = b.messages[b.messages.length - 1]?.timestamp || 0;
    return bLatest - aLatest;
  });

  return result;
}

/**
 * Main function: Get message threads since a given timestamp using network interception.
 *
 * action.parameters.last_updated_timestamp - UTC timestamp (ms) or ISO string.
 *   Retrieves all conversations with activity since this time.
 *   Defaults to 24 hours ago if not provided.
 */
export async function executeGetMessageThreads(page, action) {
  let cutoffTimestamp;
  const param = action.parameters?.last_updated_timestamp;
  if (param) {
    cutoffTimestamp = typeof param === 'string' ? new Date(param).getTime() : param;
  } else {
    const hoursBack = action.parameters?.hours_back || 24;
    cutoffTimestamp = Date.now() - (hoursBack * 60 * 60 * 1000);
  }

  const threadsMap = new Map();
  const processedMessageKeys = new Set();

  const routeHandler = createRouteHandler(threadsMap, processedMessageKeys);

  try {
    await page.route('**/voyagerMessagingGraphQL/**', routeHandler);

    // Navigate to messaging page
    console.log('[GetMessageThreads] Navigating to messaging page...');
    await safeGoto(page, 'https://www.linkedin.com/messaging/', {
      waitUntil: 'domcontentloaded',
      timeout: 60000
    });
    await page.waitForLoadState('domcontentloaded');
    await new Promise(resolve => setTimeout(resolve, 3000));

    // Wait for conversations list
    console.log('[GetMessageThreads] Waiting for conversations list...');
    try {
      await page.waitForSelector('.msg-conversations-container__conversations-list', {
        timeout: 30000,
        state: 'visible'
      });
    } catch (error) {
      console.log('[GetMessageThreads] Timeout waiting for conversations list');
      await cleanupRoute(page, routeHandler);
      return { threads: [], thread_count: 0, total_messages: 0 };
    }
    await new Promise(resolve => setTimeout(resolve, 2000));

    console.log(`[GetMessageThreads] Initial threads from page load: ${threadsMap.size}`);

    // Scroll conversation list until we pass the cutoff timestamp
    console.log(`[GetMessageThreads] Scrolling until threads older than ${new Date(cutoffTimestamp).toISOString()}...`);
    await scrollConversationList(page, threadsMap, cutoffTimestamp);
    console.log(`[GetMessageThreads] Threads after scrolling: ${threadsMap.size}`);

    // Click on conversations to trigger message loading
    console.log('[GetMessageThreads] Clicking conversations to load messages...');
    await clickConversationsToLoadMessages(page, threadsMap, cutoffTimestamp);

    // Final wait for any pending API calls
    await new Promise(resolve => setTimeout(resolve, 2000));

    // Cleanup route handler
    await cleanupRoute(page, routeHandler);

    // Build result
    const threads = buildResult(threadsMap, cutoffTimestamp);

    let totalMessages = 0;
    for (const t of threads) totalMessages += t.message_count;

    console.log(`[GetMessageThreads] ===== RESULTS (since ${new Date(cutoffTimestamp).toISOString()}) =====`);
    console.log(`[GetMessageThreads] Threads: ${threads.length} | Messages: ${totalMessages}`);
    for (const t of threads) {
      const others = t.participants.filter(p => !p.is_self);
      const participantStr = others.map(p => `${p.name} (${p.uniq_id})`).join(', ');
      console.log(`[GetMessageThreads] --- Thread: ${t.thread_id}`);
      console.log(`[GetMessageThreads]     Participants: ${participantStr}`);
      console.log(`[GetMessageThreads]     Last activity: ${t.last_activity_at_iso}`);
      console.log(`[GetMessageThreads]     Messages (${t.message_count}):`);
      for (const m of t.messages) {
        const who = m.is_self ? 'ME' : m.author;
        const preview = m.text.length > 80 ? m.text.substring(0, 80) + '...' : m.text;
        console.log(`[GetMessageThreads]       [${m.timestamp_iso}] ${who}: "${preview}"`);
      }
    }
    console.log(`[GetMessageThreads] ===== END =====`);

    return {
      threads,
      thread_count: threads.length,
      total_messages: totalMessages
    };

  } catch (error) {
    console.error('[GetMessageThreads] Error:', error.message);
    await cleanupRoute(page, routeHandler);
    throw error;
  }
}

async function cleanupRoute(page, routeHandler) {
  try {
    await page.unroute('**/voyagerMessagingGraphQL/**', routeHandler);
  } catch (error) {
    console.log('[GetMessageThreads] Error unrouting (non-critical):', error.message);
  }
}
