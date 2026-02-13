import { safeGoto } from './navigation.js';
import { humanLikeClick, waitRandom, randomBetween } from './human_mouse.js';
import { sendMessageInConversation } from './send_linkedin_message.js';

export async function executeSendMessages(page, action) {
  console.log('[send_messages] Starting executeSendMessages');
  const username = action.parameters?.username || action.username;
  let messages = action.parameters?.messages || action.messages;
  
  console.log('[send_messages] Username:', username, 'Messages:', messages);
  
  if (!username || !messages) {
    console.error('[send_messages] Missing username or messages');
    throw new Error('Missing username or messages for send_messages');
  }
  
  if (typeof messages === 'string') {
    messages = [messages];
  }
  
  const profileUrl = `https://www.linkedin.com/in/${username}`;
  console.log('[send_messages] Starting navigation to profile:', profileUrl);
  console.log('[send_messages] Will wait up to 60 seconds for page load');
  try {
    await safeGoto(page, profileUrl, {
      waitUntil: 'load',
      timeout: Math.floor(randomBetween(40000, 60000))
    });
    console.log('[send_messages] Page loaded successfully, current URL:', page.url());
  } catch (error) {
    console.error('[send_messages] Navigation error:', error.message);
    if (error.message.includes('timeout') || error.message.includes('Timeout')) {
      console.error('[send_messages] Network timeout during page navigation');
      throw new Error(`Network timeout while navigating to profile: ${error.message}`);
    }
    throw error;
  }
  
  await page.waitForLoadState('domcontentloaded');
  await waitRandom(800, 1400, page);
  await page.evaluate('window.scrollTo(0, 300);');
  await waitRandom(600, 2500, page);
  
  console.log('[send_messages] Closing all conversation bubbles');
  await closeAllConversationBubbles(page);
  await waitRandom(520, 1500, page);
  await closeAllConversationBubbles(page);
  

  
  const checkConversationOpened = async () => {
    console.log('[send_messages] Checking if conversation opened');
    for (let i = 0; i < 10; i++) {
      try {
        const url = page.url();
        if (url.includes('/messaging')) {
          console.log('[send_messages] Conversation opened (URL check)');
          return true;
        }
      } catch (e) {
        console.log('[send_messages] Error checking URL:', e.message);
      }
      try {
        const cnt = await page.locator('.msg-s-message-list-container, .msg-overlay-conversation-bubble__content-wrapper').count();
        if (cnt > 0) {
          console.log('[send_messages] Conversation opened (element count:', cnt, ')');
          return true;
        }
      } catch (e) {
        console.log('[send_messages] Error checking elements:', e.message);
      }
      await waitRandom(400, 650, page);
    }
    console.log('[send_messages] Conversation not opened after 10 attempts');
    return false;
  };

  const clickStrategies = [
    async () => {
      console.log('[send_messages] Strategy 1: Looking for button with text "Message"');
      try {
        const btn = page.locator('button:has-text("Message")').first();
        if (await btn.isVisible().catch(() => false)) {
          console.log('[send_messages] Found Message button, clicking...');
          await btn.scrollIntoViewIfNeeded();
          await waitRandom(260, 420, page);
          await humanLikeClick(page, btn, { timeout: 5000 });
          await waitRandom(650, 950, page);
          return await checkConversationOpened();
        } else {
          console.log('[send_messages] Message button not visible');
        }
      } catch (e) {
        console.log('[send_messages] Strategy 1 error:', e.message);
      }
      return false;
    },
    async () => {
      console.log('[send_messages] Strategy 2: Looking for button with send-privately-small icon');
      try {
        const btn = page.locator('button:has(svg[data-test-icon="send-privately-small"])').first();
        if (await btn.isVisible().catch(() => false)) {
          console.log('[send_messages] Found send-privately button, clicking...');
          await btn.scrollIntoViewIfNeeded();
          await waitRandom(260, 420, page);
          await humanLikeClick(page, btn, { timeout: 5000 });
          await waitRandom(650, 950, page);
          return await checkConversationOpened();
        } else {
          console.log('[send_messages] send-privately button not visible');
        }
      } catch (e) {
        console.log('[send_messages] Strategy 2 error:', e.message);
      }
      return false;
    },
    async () => {
      console.log('[send_messages] Strategy 3: Looking for primary button with class token');
      try {
        const classToken = 'DhBcSsKzUnyKdEOWwBJmWavDjlHFWuqygdMVO';
        const candidates = await page.locator(`button.artdeco-button--primary.${classToken}`).all();
        console.log('[send_messages] Found', candidates.length, 'candidate buttons');
        for (const btn of candidates.slice(0, 3)) {
          const v = await btn.isVisible().catch(() => false);
          if (!v) continue;
          console.log('[send_messages] Clicking candidate button');
          await btn.scrollIntoViewIfNeeded();
          await waitRandom(180, 320, page);
          await humanLikeClick(page, btn, { timeout: 5000 });
          await waitRandom(650, 950, page);
          if (await checkConversationOpened()) return true;
        }
      } catch (e) {
        console.log('[send_messages] Strategy 3 error:', e.message);
      }
      return false;
    },
    async () => {
      console.log('[send_messages] Strategy 4: Looking for button with aria-label containing "Message"');
      try {
        const buttons = await page.locator('button[aria-label^="Message"]').all();
        console.log('[send_messages] Found', buttons.length, 'buttons with Message aria-label');
        for (const btn of buttons) {
          const isVisible = await btn.isVisible().catch(() => false);
          if (!isVisible) continue;
          console.log('[send_messages] Clicking Message button');
          await btn.scrollIntoViewIfNeeded();
          await waitRandom(260, 420, page);
          await humanLikeClick(page, btn, { timeout: 5000 });
          await waitRandom(650, 950, page);
          console.log('[send_messages] Clicked Message button, checking if conversation opened');
          if (await checkConversationOpened()) return true;
        }
      } catch (e) {
        console.log('[send_messages] Strategy 4 error:', e.message);
      }
      return false;
    }
  ];

  console.log('[send_messages] Trying to find and click Message button');
  let opened = false;
  for (let i = 0; i < clickStrategies.length; i++) {
    console.log('[send_messages] Trying strategy', i + 1);
    opened = await clickStrategies[i]();
    if (opened) {
      console.log('[send_messages] Strategy', i + 1, 'succeeded, conversation opened');
      break;
    }
  }
  if (!opened) {
    console.error('[send_messages] Failed to open conversation - could not find Message button');
    return {
      action: 'send_messages',
      result: { status: 'not_found_message_btn', message: `Could not find Message button on ${username}'s profile. Assume no messages or escalate_case_ask_user_to_provide_message_history` },
      status: 'failed'
    };
  }
  
  console.log('[send_messages] Processing', messages.length, 'message(s)');

  for (let msgIndex = 0; msgIndex < messages.length; msgIndex++) {
    const message = messages[msgIndex];
    console.log('[send_messages] Processing message', msgIndex + 1, 'of', messages.length);

    await waitRandom(520, 850, page);

    // Use the tested and working logic from the shared module
    const result = await sendMessageInConversation(page, message, false);

    if (!result.success) {
      console.error('[send_messages] Failed to send message:', result.error);
      return {
        action: 'send_messages',
        result: {
          status: 'send_failed',
          message: `Failed to send message: ${result.error}`,
          details: result.error
        },
        status: 'failed'
      };
    }

    console.log('[send_messages] Message', msgIndex + 1, 'sent successfully');
    await waitRandom(520, 1500, page);
  }
  
  console.log('[send_messages] All messages processed, closing conversation bubbles');
  await closeAllConversationBubbles(page);
  
  console.log('[send_messages] Successfully completed sending all messages to', username);
  return {
    action: 'send_messages',
    result: { status: 'success', message: `Message successfully sent to ${username}` },
    status: 'success'
  };
}

async function typeLikeHuman(page, text) {
  for (const char of text) {
    await page.keyboard.type(char);
    await waitRandom(60, 160);
  }
}

async function findAndClickMessageInput(page) {
  console.log('[send_messages] findAndClickMessageInput: Waiting 1 second');
  await waitRandom(900, 1200, page);

  console.log('[send_messages] findAndClickMessageInput: Looking for editor by aria-label');
  const editorLocator = page.locator('[aria-label="Write a message…"]').first();
  if (await editorLocator.isVisible().catch(() => false)) {
    await humanLikeClick(page, editorLocator, { timeout: 3000 });
    await waitRandom(420, 620, page);
    return;
  }

  console.log('[send_messages] Editor not found, trying placeholder');
  const placeholderLocator = page.locator('.msg-form__placeholder').first();
  if (await placeholderLocator.isVisible().catch(() => false)) {
    await humanLikeClick(page, placeholderLocator, { timeout: 3000 });
    await waitRandom(420, 620, page);
    if (await editorLocator.isVisible().catch(() => false)) {
      await humanLikeClick(page, editorLocator, { timeout: 3000 });
      await waitRandom(420, 620, page);
    }
    return;
  }

  console.warn('[send_messages] Neither editor nor placeholder found');
}

async function closeAllConversationBubbles(page) {
  console.log('[send_messages] Closing all conversation bubbles');
  const closeButtons = page.locator('button').filter({
    has: page.locator('svg use[href="#close-small"]')
  });
  const count = await closeButtons.count();
  for (let i = 0; i < count; i++) {
    const btn = closeButtons.nth(i);
    if (await btn.isVisible().catch(() => false)) {
      await humanLikeClick(page, btn, { timeout: 2000 });
      await waitRandom(220, 420, page);
    }
  }
  await waitRandom(420, 620, page);
  const discardButtons = page.locator('button').filter({
    has: page.locator('span:has-text("Discard")')
  });
  const discardCount = await discardButtons.count();
  for (let i = 0; i < discardCount; i++) {
    const btn = discardButtons.nth(i);
    if (await btn.isVisible().catch(() => false)) {
      console.log('[send_messages] Clicking Discard button to close conversation bubble');
      await humanLikeClick(page, btn, { timeout: 2000 });
      await waitRandom(220, 420, page);
    }
  }
}

async function clickSendButton(page) {
  console.log('[send_messages] clickSendButton: Starting button search, waiting 500ms');
  await waitRandom(420, 620, page);
  
  for (let attempt = 0; attempt < 10; attempt++) {
    console.log('[send_messages] clickSendButton: Attempt', attempt + 1, 'of 10 - searching for send button');
    try {
      const button = page.locator('.msg-form__send-button:not([disabled])').first();
      const isVisible = await button.isVisible({ timeout: 3000 }).catch(() => false);
      if (isVisible) {
        console.log('[send_messages] clickSendButton: Send button found and visible, attempting click');
        await humanLikeClick(page, button, { timeout: 3000 });
        console.log('[send_messages] clickSendButton: Send button clicked successfully');
        return true;
      } else {
        console.log('[send_messages] clickSendButton: Send button not visible, waiting before retry');
      }
    } catch (error) {
      console.warn('[send_messages] clickSendButton: Error during attempt', attempt + 1, '-', error.message);
      if (error.message.includes('timeout') || error.message.includes('Timeout')) {
        console.warn('[send_messages] clickSendButton: Network timeout detected during button search');
      }
    }
    
    await waitRandom(260, 420, page);
  }
  
  console.error('[send_messages] clickSendButton: Failed to click send button after 10 attempts');
  console.error('[send_messages] clickSendButton: Possible causes: network timeout, button not found, page not loaded, or UI changed');
  return false;
}

async function getButtonByText(page, text, inMain = false) {
  let buttons = [];
  if (inMain) {
    buttons = await page.locator('main button').all();
  } else {
    buttons = await page.locator('button').all();
  }
  
  for (const button of buttons) {
    try {
      const buttonText = await button.textContent();
      if (buttonText && buttonText.includes(text)) {
        const isVisible = await button.isVisible();
        if (isVisible) {
          return button;
        }
      }
    } catch (error) {
    }
  }
  
  return null;
}
