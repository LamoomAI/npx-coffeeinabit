import { safeGoto } from './navigation.js';
import { humanLikeClick, waitRandom, randomBetween } from './human_mouse.js';

export async function executeGetMessages(page, action) {
  console.log('[get_messages] Starting executeGetMessages');
  const username = action.parameters?.username || action.username;
  
  console.log('[get_messages] Username:', username);
  
  if (!username) {
    console.error('[get_messages] Missing username');
    throw new Error('Missing username for get_messages');
  }
  
  const profileUrl = `https://www.linkedin.com/in/${username}`;
  console.log('[get_messages] Navigating to profile:', profileUrl);
  console.log('[get_messages] Will wait up to 60 seconds for page load');
  try {
    await safeGoto(page, profileUrl, {
      waitUntil: 'load',
      timeout: Math.floor(randomBetween(40000, 60000))
    });
    console.log('[get_messages] Page loaded successfully, URL:', page.url());
  } catch (error) {
    console.error('[get_messages] Navigation error:', error.message);
    if (error.message.includes('timeout') || error.message.includes('Timeout')) {
      console.error('[get_messages] Network timeout during profile navigation');
      throw new Error(`Network timeout while navigating to profile: ${error.message}`);
    }
    throw error;
  }
  
  await page.waitForLoadState('domcontentloaded');
  await waitRandom(900, 1400, page);
  await waitRandom(1600, 2600, page);
  
  await page.evaluate('window.scrollTo(0, 0);');
  await waitRandom(400, 650, page);
  await page.evaluate('window.scrollTo(0, 300);');
  await waitRandom(900, 1500, page);

  console.log('[get_messages] Closing all conversation bubbles');
  await closeAllConversationBubbles(page);

  console.log('[get_messages] Waiting for message button to appear');
  try {
    await page.waitForSelector('button[aria-label^="Message"], main button.artdeco-button--primary', { 
      timeout: 5000,
      state: 'attached'
    });
    console.log('[get_messages] Message button selector found');
  } catch (error) {
    console.warn('[get_messages] Message button selector not found immediately, will continue searching');
    if (error.message.includes('timeout')) {
      console.warn('[get_messages] Timeout waiting for message button selector');
    }
  }

  await waitRandom(400, 650, page);
  
  console.log('[get_messages] Checking for pending connection request');
  const pendingButton = await getButtonByText(page, 'Pending', true);
  if (pendingButton) {
    console.log('[get_messages] Connection request is pending');
    return {
      action: 'get_messages',
      result: { status: 'connection_request_pending', message: `Connection request pending for ${username}. Not connected` },
      status: 'pending'
    };
  }

  console.log('[get_messages] Trying to find and click Message button');
  let clicked = false;
  
  const checkOverlayAppeared = async (page) => {
    const overlaySelectors = [
      '.msg-overlay-conversation-bubble__content-wrapper',
      '.msg-overlay',
      '[class*="msg-overlay"]',
      '[class*="conversation-bubble"]'
    ];
    
    for (let attempt = 0; attempt < 10; attempt++) {
      try {
        const currentUrl = page.url();
        if (currentUrl.includes('/messaging')) {
          return true;
        }
      } catch (e) {}
      for (const selector of overlaySelectors) {
        try {
          const count = await page.locator(selector).count();
          if (count > 0) {
            return true;
          }
        } catch (error) {
        }
      }
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    
    try {
      await page.waitForSelector('.msg-overlay-conversation-bubble__content-wrapper', { 
        timeout: 5000,
        state: 'attached'
      });
      return true;
    } catch (error) {
    }
    
    return false;
  };
  
  const clickStrategies = [
    async () => {
      try {
        const btn = page.locator('button:has-text("Message")').first();
        if (await btn.isVisible().catch(() => false)) {
          await btn.scrollIntoViewIfNeeded();
          await new Promise(resolve => setTimeout(resolve, 300));
          await btn.click({ timeout: 5000 });
          await new Promise(resolve => setTimeout(resolve, 800));
          return await checkOverlayAppeared(page);
        }
      } catch (error) {}
      return false;
    },
    async () => {
      try {
        const btn = page.locator('button:has(svg[data-test-icon="send-privately-small"])').first();
        if (await btn.isVisible().catch(() => false)) {
          await btn.scrollIntoViewIfNeeded();
          await new Promise(resolve => setTimeout(resolve, 300));
          await btn.click({ timeout: 5000 });
          await new Promise(resolve => setTimeout(resolve, 800));
          return await checkOverlayAppeared(page);
        }
      } catch (error) {}
      return false;
    },
    async () => {
      try {
        const classToken = 'DhBcSsKzUnyKdEOWwBJmWavDjlHFWuqygdMVO';
        const candidates = await page.locator(`button.artdeco-button--primary.${classToken}`).all();
        for (const btn of candidates.slice(0, 3)) {
          const v = await btn.isVisible().catch(() => false);
          if (!v) continue;
          await btn.scrollIntoViewIfNeeded();
          await new Promise(resolve => setTimeout(resolve, 200));
          await btn.click({ timeout: 5000 });
          await new Promise(resolve => setTimeout(resolve, 800));
          if (await checkOverlayAppeared(page)) return true;
        }
      } catch (error) {}
      return false;
    },
    async () => {
      try {
        const buttons = await page.locator('button[aria-label^="Message"]').all();
        for (const btn of buttons) {
          const isVisible = await btn.isVisible().catch(() => false);
          if (!isVisible) continue;
          await btn.scrollIntoViewIfNeeded();
          await new Promise(resolve => setTimeout(resolve, 300));
          await btn.click({ timeout: 5000 });
          await new Promise(resolve => setTimeout(resolve, 800));
          if (await checkOverlayAppeared(page)) return true;
        }
      } catch (error) {}
      return false;
    }
  ];
  
  for (let i = 0; i < clickStrategies.length; i++) {
    console.log('[get_messages] Trying strategy', i + 1);
    try {
      clicked = await clickStrategies[i]();
      if (clicked) {
        console.log('[get_messages] Strategy', i + 1, 'succeeded, conversation opened');
        break;
      }
    } catch (error) {
      console.log('[get_messages] Strategy', i + 1, 'error:', error.message);
      continue;
    }
  }

  if (!clicked) {
    console.error('[get_messages] Failed to open conversation - could not find Message button');
    return {
      action: 'get_messages',
      result: { status: 'not_found_message_btn', message: `Could not find Message button on ${username}'s profile. Assume no messages or escalate_case_ask_user_to_provide_message_history` },
      status: 'failed'
    };
  }
  
  console.log('[get_messages] Conversation opened successfully');
  
  await new Promise(resolve => setTimeout(resolve, Math.floor(Math.random() * 2000) + 1000));

  console.log('[get_messages] Looking for message input by aria-label');
  const messageData = await extractMessageData(page);

  if (!messageData.found) {
    console.log('[get_messages] Fallback: trying to find message list directly');
    const fallbackData = await extractMessageDataFallback(page);

    if (fallbackData.found) {
      if (fallbackData.noHistory) {
        return {
          action: 'get_messages',
          result: { status: 'no_history', message: 'No previous messages found in conversation.', items: [] },
          status: 'success'
        };
      }
      return {
        action: 'get_messages',
        result: { status: 'success', message: fallbackData.content, items: fallbackData.items },
        status: 'success'
      };
    }

    return {
      action: 'get_messages',
      result: { status: 'error', message: `Could not find message container for ${username}` },
      status: 'failed'
    };
  }

  if (messageData.noHistory) {
    console.log('[get_messages] No previous messages detected, returning no_history status');
    return {
      action: 'get_messages',
      result: { status: 'no_history', message: 'No previous messages found in conversation.', items: [] },
      status: 'success'
    };
  }

  console.log('[get_messages] Successfully extracted messages');

  console.log('[get_messages] Closing all conversation bubbles');
  await closeAllConversationBubbles(page);

  return {
    action: 'get_messages',
    result: { status: 'success', message: messageData.content, items: messageData.items },
    status: 'success'
  };
}

async function getButtonByText(page, text, inMain = false) {
  try {
    let buttons = [];
    if (inMain) {
      buttons = await page.locator('main button').all();
    } else {
      buttons = await page.locator('button').all();
    }
    
    for (const button of buttons) {
      try {
        const buttonText = await button.textContent().catch(() => '');
        const ariaLabel = await button.getAttribute('aria-label').catch(() => '');
        const isVisible = await button.isVisible().catch(() => false);
        
        if (isVisible && ((buttonText && buttonText.trim().includes(text)) || 
            (ariaLabel && ariaLabel.includes(text)))) {
          const boundingBox = await button.boundingBox().catch(() => null);
          if (boundingBox && boundingBox.width > 0 && boundingBox.height > 0) {
            return button;
          }
        }
      } catch (error) {
        continue;
      }
    }
  } catch (error) {
  }
  
  return null;
}

async function extractMessageData(page) {
  try {
    const messageInput = page.locator('[aria-label="Write a message…"]').first();
    const inputExists = await messageInput.count();
    
    if (inputExists === 0) {
      console.log('[get_messages] Message input not found');
      return { found: false, content: '', items: [], noHistory: false };
    }

    const messageListContainer = page.locator('.msg-s-message-list-container').first();
    const containerExists = await messageListContainer.count();
    
    if (containerExists === 0) {
      console.log('[get_messages] No message list container found, treating as no history');
      return { found: true, content: '', items: [], noHistory: true };
    }

    const messageItems = messageListContainer.locator('ul.msg-s-message-list-content li');
    const itemCount = await messageItems.count();
    
    if (itemCount === 0) {
      console.log('[get_messages] Message list container found but contains no items');
      return { found: true, content: '', items: [], noHistory: true };
    }

    const content = await messageListContainer.innerText().catch(() => '');
    const items = [];
    
    for (let i = 0; i < itemCount; i++) {
      try {
        const itemText = await messageItems.nth(i).innerText().catch(() => '');
        if (itemText.trim()) {
          items.push(itemText.trim());
        }
      } catch (error) {
      }
    }

    return { found: true, content: content.trim(), items: items, noHistory: items.length === 0 };
  } catch (error) {
    console.warn('[get_messages] Error extracting message data:', error.message);
    return { found: false, content: '', items: [], noHistory: false };
  }
}

async function extractMessageDataFallback(page) {
  try {
    const messageList = page.locator('.msg-s-message-list-container').first();
    const listExists = await messageList.count();
    
    if (listExists > 0) {
      const content = await messageList.innerText().catch(() => '');
      const messageItems = messageList.locator('ul.msg-s-message-list-content li');
      const itemCount = await messageItems.count();
      const items = [];
      
      for (let i = 0; i < itemCount; i++) {
        try {
          const itemText = await messageItems.nth(i).innerText().catch(() => '');
          if (itemText.trim()) {
            items.push(itemText.trim());
          }
        } catch (error) {
        }
      }
      
      return { found: true, content: content.trim(), items: items, noHistory: items.length === 0 };
    }
    
    const messageInput = page.locator('[aria-label="Write a message…"]').first();
    const inputExists = await messageInput.count();
    if (inputExists > 0) {
      return { found: true, content: '', items: [], noHistory: true };
    }
    
    return { found: false, content: '', items: [], noHistory: false };
  } catch (error) {
    console.warn('[get_messages] Error in fallback extraction:', error.message);
    return { found: false, content: '', items: [], noHistory: false };
  }
}

export async function closeAllConversationBubbles(page) {
  console.log('[get_messages] Closing all conversation bubbles');
  try {
    const closeButtons = page.locator('button').filter({
      has: page.locator('svg use[href="#close-small"]')
    });
    const count = await closeButtons.count();
    console.log('[get_messages] Found', count, 'close buttons');
    
    for (let i = 0; i < count; i++) {
      try {
        const btn = closeButtons.nth(i);
        if (await btn.isVisible().catch(() => false)) {
          await btn.click().catch(() => {});
        }
      } catch (error) {
      }
    }
  } catch (error) {
    console.warn('[get_messages] Error closing conversation bubbles:', error.message);
  }
  await new Promise(resolve => setTimeout(resolve, 500));
}
