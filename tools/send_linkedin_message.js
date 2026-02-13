/**
 * Shared module for sending LinkedIn messages
 * Used by both the test scripts and the actual application
 */

import { waitRandom } from './human_mouse.js';
import { humanLikeType } from './human_typing.js';

/**
 * Check if the Send button is enabled and ready to click
 */
export async function checkSendButtonEnabled(page) {
    try {
        const sendBtn = await page.waitForSelector('button:has-text("Send")', { timeout: 2000 });
        if (!sendBtn) return false;

        const isEnabled = await sendBtn.evaluate(btn =>
            !btn.disabled && btn.getAttribute('aria-disabled') !== 'true'
        );
        return isEnabled;
    } catch (error) {
        console.log('[send_linkedin_message] Error checking send button:', error.message);
        return false;
    }
}

/**
 * Clear the message input field
 * Uses triple-click selection like a human would
 */
export async function clearMessageInput(messageInput) {
    try {
        const existingText = await messageInput.evaluate(el => el.textContent || '');
        if (!existingText.trim()) {
            return;
        }

        console.log('[send_linkedin_message] Clearing existing text:', existingText.substring(0, 50) + '...');

        // Triple click to select all text (like a human)
        await messageInput.click({ clickCount: 3 });
        await new Promise(resolve => setTimeout(resolve, 200));

        // Delete selected text
        await messageInput.press('Backspace');
        await new Promise(resolve => setTimeout(resolve, 200));

        // Verify cleared
        const afterClear = await messageInput.evaluate(el => el.textContent || '');
        if (afterClear.trim()) {
            // Force clear with DOM if selection didn't work
            await messageInput.evaluate(el => {
                el.innerHTML = '';
                el.textContent = '';
            });
        }
        await new Promise(resolve => setTimeout(resolve, 200));
    } catch (error) {
        console.error('[send_linkedin_message] Error clearing input:', error.message);
    }
}

/**
 * Insert message text using DOM manipulation (avoids bot detection from character-by-character typing)
 */
export async function insertMessageText(messageInput, message, page) {
    console.log('[send_linkedin_message] Inserting message via DOM...');

    await messageInput.evaluate((el, msg) => {
        el.innerHTML = '';
        const p = document.createElement('p');
        p.textContent = msg;
        el.appendChild(p);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        el.focus();
    }, message);

    await new Promise(resolve => setTimeout(resolve, 500));
}

/**
 * Send a message in an open LinkedIn conversation
 * This is the core working logic extracted from the test script
 *
 * @param {Page} page - Playwright page object
 * @param {string} message - Message text to send
 * @param {boolean} dryRun - If true, prepare message but don't click Send
 * @returns {Promise<{success: boolean, error?: string}>}
 */
export async function sendMessageInConversation(page, message, dryRun = false) {
    try {
        console.log('[send_linkedin_message] Finding message input...');
        const messageInput = await page.waitForSelector('div[role="textbox"]', { timeout: 3000 });
        if (!messageInput) {
            throw new Error('Message input not found');
        }

        // Click to focus properly - important for typing to work!
        console.log('[send_linkedin_message] Clicking input window to focus...');
        await messageInput.click({ clickCount: 1 });
        await new Promise(resolve => setTimeout(resolve, 300));

        // Clear existing text
        await clearMessageInput(messageInput);

        // Click again to ensure focus
        await messageInput.click({ clickCount: 1 });
        await new Promise(resolve => setTimeout(resolve, 200));

        // Type with human-like rhythm: bursts, pauses, occasional typos
        console.log('[send_linkedin_message] Typing message (human-like)...');
        await humanLikeType(messageInput, message);
        await new Promise(resolve => setTimeout(resolve, 500));

        // Check send button
        let sendEnabled = await checkSendButtonEnabled(page);
        console.log('[send_linkedin_message] Send button enabled after typing:', sendEnabled);

        if (!sendEnabled) {
            console.log('[send_linkedin_message] Send button not enabled, using DOM insertion...');
            await insertMessageText(messageInput, message, page);

            sendEnabled = await checkSendButtonEnabled(page);
            console.log('[send_linkedin_message] Send button enabled after DOM insertion:', sendEnabled);
        }

        // Verify message (normalize whitespace since LinkedIn input may collapse newlines)
        const finalText = await messageInput.evaluate(el => el.textContent);
        const normalize = s => s.replace(/[\s\n\r\t]+/g, '').toLowerCase();
        if (normalize(finalText) !== normalize(message)) {
            throw new Error(`Message mismatch: "${finalText}" vs "${message}"`);
        }

        if (!sendEnabled) {
            throw new Error('Send button not enabled after message insertion');
        }

        console.log('[send_linkedin_message] Message ready!');

        if (dryRun) {
            console.log('[send_linkedin_message] DRY RUN - Not sending');
            return { success: true, dryRun: true };
        }

        // Click Send button
        console.log('[send_linkedin_message] Clicking Send button...');
        const sendBtn = await page.waitForSelector('button:has-text("Send")');
        await sendBtn.click();
        await new Promise(resolve => setTimeout(resolve, 2000));
        console.log('[send_linkedin_message] Message SENT!');

        return { success: true };

    } catch (error) {
        console.error('[send_linkedin_message] Error:', error.message);
        return { success: false, error: error.message };
    }
}

/**
 * Find and click the Message button on a LinkedIn profile to open conversation
 */
export async function openMessageWindow(page) {
    console.log('[send_linkedin_message] Opening message window...');
    const messageButton = await page.waitForSelector('a[href*="/messaging/thread"]', { timeout: 5000 });
    await messageButton.click();
    await new Promise(resolve => setTimeout(resolve, 2000));
    console.log('[send_linkedin_message] Message window opened');
}
