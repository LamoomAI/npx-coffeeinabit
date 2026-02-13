import { safeGoto } from './navigation.js';
import { humanLikeClick, waitRandom } from './human_mouse.js';
import { humanLikeType } from './human_typing.js';
import { extractProfileText } from './get_profile.js';

export async function executeSendConnectionRequest(page, action) {
  let username = action.parameters?.username;
  if (!username) {
    throw new Error('Missing username for send_connection_request');
  }
  let note = action.parameters?.note;

  try {
    const profileUrl = `https://www.linkedin.com/in/${username}`;
    console.log(`[SendConnectionRequest] Starting connection request for: ${username} with note: ${note}`);
    try {
      await safeGoto(page, profileUrl, {
        waitUntil: 'load',
        timeout: 60000
      });
      console.log(`[SendConnectionRequest] Profile page ${profileUrl} loaded successfully`);
    } catch (error) {
      console.error(`[SendConnectionRequest] Navigation to profile ${profileUrl} error:`, error.message);
      if (error.message.includes('timeout') || error.message.includes('Timeout')) {
        console.error('[SendConnectionRequest] Network timeout during profile navigation');
        throw new Error(`Network timeout while navigating to profile: ${error.message}`);
      }
      throw error;
    }

    await page.waitForLoadState('load');
    await waitRandom(1700, 2600, page);

    console.log('[SendConnectionRequest] Scrolling page and detecting connection status');
    await page.evaluate('window.scrollTo(0, 300)');
    await waitRandom(600, 2500, page);

    const alreadyConnectedFromProfile = await checkProfileTextFor1stDegree(page, username);
    if (alreadyConnectedFromProfile) {
      return alreadyConnectedFromProfile;
    }

    const result = await detectConnectionStatus(page, username, note);
    console.log('[SendConnectionRequest] Connection status detected:', result.status);
    return result;

  } catch (error) {
    console.error('[SendConnectionRequest] Fatal error:', error.message);
    console.error('[SendConnectionRequest] Error stack:', error.stack);
    if (error.message.includes('timeout') || error.message.includes('Timeout')) {
      console.error('[SendConnectionRequest] Network timeout detected');
    }
    throw error;
  }
}

const PROFILE_TEXT_CHECK_LENGTH = 200;
const FIRST_DEGREE_MARKER = '1st degree connection';

/**
 * Reads first 200 chars of profile text from the page and returns already_connected
 * if it contains "1st degree connection" (LinkedIn shows this for existing connections).
 * Uses extractProfileText from get_profile for consistent text extraction.
 * @returns {Promise<{ status: string, message: string } | null>}
 */
async function checkProfileTextFor1stDegree(page, username) {
  try {
    const text = await extractProfileText(page);
    const profileTextStart = (text || '').slice(0, PROFILE_TEXT_CHECK_LENGTH);
    if (profileTextStart.toLowerCase().includes(FIRST_DEGREE_MARKER.toLowerCase())) {
      console.log('[SendConnectionRequest] Profile text shows 1st degree connection for', username);
      return { status: 'already_connected', message: `Already connected with ${username}.` };
    }
  } catch (error) {
    console.warn('[SendConnectionRequest] Could not check profile text for 1st degree:', error.message);
  }
  return null;
}

async function detectConnectionStatus(page, username, note) {
  let inMain = true;
  
  console.log(`[SendConnectionRequest] Attempting to find and click Connect button for ${username}`);
  const connectResult = await handleConnectButtonClick(page, username, note, inMain, true);
  if (connectResult.status === 'success') {
    console.log(`[SendConnectionRequest] Connection request sent successfully to ${username}`);
    return connectResult;
  }
  console.log(`[SendConnectionRequest] Connect button not found or click failed for ${username}, checking connection status`);

  console.log(`[SendConnectionRequest] Checking for "More" button to access connection options for ${username}`);
  let moreActionsSelectors = await getButtonByText(page, 'More', inMain);
  if (!moreActionsSelectors || !(await moreActionsSelectors.isVisible())) {
    console.log(`[SendConnectionRequest] "More" button not found for ${username}, trying "More actions"`);
    moreActionsSelectors = await getButtonByText(page, 'More actions', inMain);
  }
  if (moreActionsSelectors && (await moreActionsSelectors.isVisible())) {
    console.log(`[SendConnectionRequest] Found More button for ${username}, clicking to access dropdown`);
    await clickWithRetries(page, moreActionsSelectors);
    await new Promise(resolve => setTimeout(resolve, Math.floor(Math.random() * 1000) + 500));
  }
  
  console.log('[SendConnectionRequest] Checking if already connected');
  let removeConnectionButton = await getButtonByText(page, 'Remove Connection', inMain);
  if (!removeConnectionButton) {
    removeConnectionButton = await getButtonByText(page, 'Remove', inMain);
  }
  if (!removeConnectionButton) {
    removeConnectionButton = await getButtonByText(page, 'Connected', inMain);
  }
  if (removeConnectionButton) {
    console.log('[SendConnectionRequest] Already connected with', username);
    return { status: 'already_connected', message: `Already connected with ${username}.` };
  }
  
  console.log('[SendConnectionRequest] Not connected, retrying Connect button click');
  const connectResultWithNote = await handleConnectButtonClick(page, username, note, inMain, true);
  if (connectResultWithNote.status === 'success') {
    console.log('[SendConnectionRequest] Connection request sent successfully on retry');
    return connectResultWithNote;
  }
  
  console.log('[SendConnectionRequest] Checking if connection request is pending');
  let sentConnectionButton = await getButtonByText(page, 'Sent connection', inMain);
  if (!sentConnectionButton) {
    sentConnectionButton = await getButtonByText(page, 'Pending', inMain);
  }
  if (!sentConnectionButton) {
    sentConnectionButton = await getButtonByText(page, 'Invitation sent', inMain);
  }
  if (sentConnectionButton) {
    console.log('[SendConnectionRequest] Connection request already pending for', username);
    return { status: 'pending', message: `Connection request already pending for ${username}.` };
  }
  
  console.error('[SendConnectionRequest] Could not find Connect button or determine connection status');
  return { 
    status: 'not_found', 
    message: `Could not find Connect button for ${username}. Please analyze dom and decide what to do next.` 
  };
}

async function handleConnectButtonClick(page, username, note, inMain = true, handleSendWithoutNote = true) {
  console.log(`[SendConnectionRequest] Searching for Connect button for ${username}`);
  let connectButton = await getButtonByText(page, 'Connect', inMain);
  if (!connectButton || !(await connectButton.isVisible())) {
    console.log(`[SendConnectionRequest] Connect button not found on first attempt for ${username}, retrying`);
    connectButton = await getButtonByText(page, 'Connect', inMain);
  }


  if (!(connectButton && (await connectButton.isVisible()))) {
    console.warn('[SendConnectionRequest] Connect button not found or not visible');
    return { status: 'not_found', message: `Connect button not found for ${username}` };
  }
  console.log(`[SendConnectionRequest] Connect button found and visible for ${username}, clicking`);
  await clickWithRetries(page, connectButton);
  console.log(`[SendConnectionRequest] Connect button clicked successfully for ${username}`);
  
  await waitRandom(1700, 2600, page);

  const pageText = await page.locator('body').innerText();
  if (pageText.toLowerCase().includes('please enter their email to connect')) {
    console.log('[SendConnectionRequest] Lead requires email to connect');
    return { status: 'error', message: 'To connect this lead requires an email.' };
  }

  let text_to_search = 'Send without a note';
  if (note) {
    text_to_search = 'Add a note'
  }
  
  let sendButton = await getButtonByText(page, text_to_search, false);
  console.log(`[SendConnectionRequest] Searching for ${text_to_search} button: `, sendButton ? 'found' : 'not found');
  if (!sendButton) {
    if (note) {
      text_to_search = 'add a note';
    } else {
      text_to_search = 'without a note';
    }
    sendButton = await getButtonByText(page, 'add a note', false);
    console.log(`[SendConnectionRequest] Trying alternative text ${text_to_search} for send button: `, sendButton ? 'found' : 'not found');
  }
  if (!sendButton) {
    console.log('[SendConnectionRequest] Trying generic "Send" button');
    sendButton = await getButtonByText(page, 'Send', false);
  }
  
  if (!(sendButton && (await sendButton.isVisible()))) {
    console.error('[SendConnectionRequest] Send button not found after clicking Connect');
    return { status: 'not_found', message: `Send button not found for ${username}` };
  }

  console.log('[SendConnectionRequest] Found send button, clicking');
  await clickWithRetries(page, sendButton);
  await waitRandom(1700, 2600, page);

  let modalSelector = "[data-test-modal-id='send-invite-modal']";

  // if there's modalselector, then type the note into the textarea
  if (await page.locator(modalSelector).isVisible()) {
    console.log('[SendConnectionRequest] Modal detected after clicking Send, filling note if provided');
    if (!note) {
      note = 'Would love to chat';
    }
    let textArea = await page.locator(`${modalSelector} textarea`);
    if (!(await textArea.isVisible())) {
      try {
        console.error(`[SendConnectionRequest] Textarea for note not found in modal, ${await page.locator('#artdeco-modal-outlet').innerHTML()}`);
        throw new Error('Textarea for note not found in modal');
      } catch (error) {
        console.error('[SendConnectionRequest] Error locating textarea:', error.message);
        return { status: 'unclear', message: `Textarea for note not found for ${username}` };
      }
    }

    await humanLikeType(textArea, note);
    await waitRandom(600, 1200, page);

    sendButton = await getButtonByText(page, 'Send', false);
    
    if (sendButton && (await sendButton.isVisible())) {
      await clickWithRetries(page, sendButton);
      await waitRandom(1700, 2600, page);
      return { status: 'success', message: `Connection request sent successfully to ${username}` };
    } else {
      console.error('[SendConnectionRequest] Send button not found, checking if modal is open');
      return { status: 'unclear', message: `Send button not found for ${username}` };
    }
  }

  console.log('[SendConnectionRequest] Send button clicked, connection request should be sent');
  return { status: 'success', message: `Connection request sent successfully to ${username}` };
}

async function getButtonByText(page, text, inMain = false) {
  const candidates = Array.isArray(text) ? text : [text];
  let elements = [];
  if (inMain) {
    const main = page.locator('main');
    elements = [
      ...(await main.locator('button').all()),
      ...(await main.locator('[role="button"]').all()),
      ...(await main.locator('[aria-label]').all())
    ];
  } else {
    elements = [
      ...(await page.locator('button').all()),
      ...(await page.locator('[role="button"]').all()),
      ...(await page.locator('[aria-label]').all())
    ];
  }
  for (let i = 0; i < elements.length; i++) {
    const el = elements[i];
    try {
      if (!(await el.isVisible())) continue;
      const textContent = (await el.textContent()) || '';
      const innerText = (await el.innerText()) || '';
      const ariaLabel = (await el.getAttribute('aria-label')) || '';
      const combined = `${textContent}\n${innerText}\n${ariaLabel}`.toLowerCase().replace(/\s+/g, ' ').trim();
      for (const c of candidates) {
        const needle = String(c).toLowerCase().trim();
        if (!needle) continue;
        if (combined === needle || combined.includes(needle)) {
          await el.scrollIntoViewIfNeeded();
          return el;
        }
      }
    } catch (_) {
      continue;
    }
  }
  return null;
}

async function clickWithRetries(page, locator, retries = 3) {
  for (let attempt = 0; attempt < retries; attempt++) {
    try {
      await locator.scrollIntoViewIfNeeded();
      await locator.waitFor({ state: 'visible', timeout: 5000 });
      await humanLikeClick(page, locator);
      return true;
    } catch (_) {
      await waitRandom(700 * (attempt + 1), 1200 * (attempt + 1), page);
    }
  }
  await humanLikeClick(page, locator);
  return true;
}