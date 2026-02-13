/**
 * Modular test script to send a LinkedIn message with debugging
 *
 * Usage: node test_send_message.js
 */

import fs from 'fs';
import { chromium } from 'playwright';

// Configuration
const CONFIG = {
    userDataPath: process.env.STORAGE_STATE_PATH || './context/storage_state.json',
    targetProfile: 'alena-borykava',
    message: 'Hey, how are you?',
    headless: false,
    debugDir: './debug_snapshots',
    dryRun: true,      // Set to false to actually send messages
    keepBrowserOpen: true  // Keep browser open after test for re-running
};

// Global state
let browser = null;
let context = null;
let page = null;

// ============================================================================
// DEBUG HELPERS
// ============================================================================

async function captureDebugInfo(stepName, error = null) {
    console.log(`\n🔍 Capturing debug info for: ${stepName}`);

    try {
        // Create debug directory if it doesn't exist
        if (!fs.existsSync(CONFIG.debugDir)) {
            fs.mkdirSync(CONFIG.debugDir, { recursive: true });
        }

        const timestamp = Date.now();
        const safeStepName = stepName.replace(/[^a-z0-9]/gi, '_').toLowerCase();

        // Capture screenshot
        const screenshotPath = `${CONFIG.debugDir}/${safeStepName}_${timestamp}.png`;
        await page.screenshot({ path: screenshotPath, fullPage: true });
        console.log(`  📸 Screenshot saved: ${screenshotPath}`);

        // Capture HTML
        const html = await page.content();
        const htmlPath = `${CONFIG.debugDir}/${safeStepName}_${timestamp}.html`;
        fs.writeFileSync(htmlPath, html);
        console.log(`  📄 HTML saved: ${htmlPath}`);

        // Extract key elements for analysis
        const relevantHtml = await page.evaluate(() => {
            const parts = [];

            // Get messaging area
            const msgArea = document.querySelector('.msg-form__contenteditable') ||
                           document.querySelector('[role="textbox"]') ||
                           document.querySelector('.msg-form');
            if (msgArea) {
                parts.push('=== MESSAGE INPUT AREA ===');
                parts.push(msgArea.outerHTML.substring(0, 500));
            }

            // Get send button area - find by text content
            const allButtons = Array.from(document.querySelectorAll('button'));
            const sendBtn = allButtons.find(btn => btn.textContent?.includes('Send')) ||
                           document.querySelector('.msg-form__send-button') ||
                           document.querySelector('[aria-label*="Send"]');

            if (sendBtn) {
                parts.push('\n=== SEND BUTTON ===');
                parts.push(`Disabled: ${sendBtn.disabled}`);
                parts.push(`Classes: ${sendBtn.className}`);
                parts.push(`Aria-disabled: ${sendBtn.getAttribute('aria-disabled')}`);
                parts.push(sendBtn.outerHTML.substring(0, 300));
            }

            // Get all buttons in form
            const formButtons = document.querySelectorAll('.msg-form button') ||
                               document.querySelectorAll('[class*="msg"] button');
            if (formButtons.length > 0) {
                parts.push('\n=== ALL MESSAGE FORM BUTTONS ===');
                formButtons.forEach((btn, i) => {
                    parts.push(`Button ${i}: ${btn.textContent?.trim()} - Disabled: ${btn.disabled}`);
                });
            }

            return parts.join('\n');
        });

        const debugPath = `${CONFIG.debugDir}/${safeStepName}_${timestamp}_analysis.txt`;
        fs.writeFileSync(debugPath, relevantHtml);
        console.log(`  🔬 Analysis saved: ${debugPath}`);

        if (error) {
            console.log(`  ❌ Error: ${error.message}`);
            const errorPath = `${CONFIG.debugDir}/${safeStepName}_${timestamp}_error.txt`;
            fs.writeFileSync(errorPath, `${error.stack}\n\n${relevantHtml}`);
            console.log(`  📝 Error details saved: ${errorPath}`);
        }

        // Print relevant HTML snippet to console
        console.log('\n📋 Relevant HTML:');
        console.log(relevantHtml.substring(0, 800));

    } catch (captureError) {
        console.error('  ⚠️  Failed to capture debug info:', captureError.message);
    }
}

// ============================================================================
// STEP FUNCTIONS
// ============================================================================

async function step1_launchBrowser() {
    console.log('\n' + '='.repeat(70));
    console.log('STEP 1: Launch Browser');
    console.log('='.repeat(70));

    try {
        // Check if user data file exists
        if (!fs.existsSync(CONFIG.userDataPath)) {
            throw new Error(`User data file not found: ${CONFIG.userDataPath}`);
        }
        console.log('✅ User data file exists');

        // Launch browser
        browser = await chromium.launch({
            headless: CONFIG.headless,
            args: ['--no-sandbox']
        });

        context = await browser.newContext({
            storageState: CONFIG.userDataPath,
            viewport: { width: 1280, height: 720 }
        });

        page = await context.newPage();
        console.log('✅ Browser launched with saved auth');

        return { success: true };
    } catch (error) {
        console.error(`❌ Failed to launch browser: ${error.message}`);
        if (page) await captureDebugInfo('step1_launch_browser', error);
        throw error;
    }
}

async function step2_navigateToProfile() {
    console.log('\n' + '='.repeat(70));
    console.log('STEP 2: Navigate to Profile');
    console.log('='.repeat(70));

    try {
        const profileUrl = `https://www.linkedin.com/in/${CONFIG.targetProfile}/`;
        const currentUrl = page.url();

        // Check if already on the profile page
        if (currentUrl.includes(`/in/${CONFIG.targetProfile}/`) || currentUrl.includes('/messaging/thread/')) {
            console.log(`✅ Already on target page: ${currentUrl}`);
            return { success: true, skipped: true };
        }

        console.log(`📍 Navigating to: ${profileUrl}`);
        await page.goto(profileUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
        await page.waitForTimeout(2000);

        console.log('✅ Profile page loaded');
        return { success: true, skipped: false };
    } catch (error) {
        console.error(`❌ Failed to navigate: ${error.message}`);
        await captureDebugInfo('step2_navigate', error);
        throw error;
    }
}

async function step3_clickMessageButton() {
    console.log('\n' + '='.repeat(70));
    console.log('STEP 3: Click Message Button');
    console.log('='.repeat(70));

    try {
        console.log('🔍 Looking for Message button...');

        const messageButtonSelectors = [
            'button:has-text("Message")',
            '[aria-label*="Message"]',
            'a[href*="/messaging/thread"]'
        ];

        let messageButton = null;
        for (const selector of messageButtonSelectors) {
            try {
                messageButton = await page.waitForSelector(selector, { timeout: 3000 });
                if (messageButton) {
                    console.log(`✅ Found message button: ${selector}`);
                    break;
                }
            } catch (e) {
                // Try next selector
            }
        }

        if (!messageButton) {
            throw new Error('Could not find Message button on profile');
        }

        console.log('📤 Clicking Message button...');
        await messageButton.click();
        await page.waitForTimeout(2000);

        console.log('✅ Message button clicked');
        return { success: true };
    } catch (error) {
        console.error(`❌ Failed to click message button: ${error.message}`);
        await captureDebugInfo('step3_click_message', error);
        throw error;
    }
}

async function checkSendButtonEnabled() {
    /**
     * Check if Send button is enabled
     * Returns: { enabled: boolean, button: element or null }
     */
    const sendButtonSelectors = [
        'button:has-text("Send")',
        '.msg-form__send-button',
        '[aria-label*="Send"]'
    ];

    for (const selector of sendButtonSelectors) {
        try {
            const button = await page.waitForSelector(selector, { timeout: 1000 });
            if (button) {
                const isEnabled = await button.evaluate(btn =>
                    !btn.disabled && btn.getAttribute('aria-disabled') !== 'true'
                );
                if (isEnabled) {
                    return { enabled: true, button };
                } else {
                    return { enabled: false, button };
                }
            }
        } catch (e) {
            // Try next selector
        }
    }
    return { enabled: false, button: null };
}

async function step4_typeMessage() {
    console.log('\n' + '='.repeat(70));
    console.log('STEP 4: Type Message');
    console.log('='.repeat(70));

    try {
        console.log('🔍 Looking for message input...');

        const messageInputSelectors = [
            'div[role="textbox"]',
            '.msg-form__contenteditable',
            '[aria-label*="Write a message"]'
        ];

        let messageInput = null;
        for (const selector of messageInputSelectors) {
            try {
                messageInput = await page.waitForSelector(selector, { timeout: 3000 });
                if (messageInput) {
                    console.log(`✅ Found message input: ${selector}`);
                    break;
                }
            } catch (e) {
                // Try next selector
            }
        }

        if (!messageInput) {
            throw new Error('Could not find message input field');
        }

        console.log(`✍️  Typing message: "${CONFIG.message}"`);
        await messageInput.click();
        await page.waitForTimeout(300);

        // Clear any existing text (pre-filled or previous)
        const existingText = await messageInput.evaluate(el => el.textContent || el.innerText);
        if (existingText && existingText.trim()) {
            console.log(`🧹 Clearing existing text: "${existingText.substring(0, 50)}..."`);

            // Method 1: Select all and delete (most natural)
            await messageInput.focus();
            await page.keyboard.press('Control+A');  // Select all
            await page.keyboard.press('Backspace');  // Delete
            await page.waitForTimeout(200);

            // Method 2: Direct DOM clear (fallback)
            await messageInput.evaluate(el => {
                el.innerHTML = '';
                el.textContent = '';
            });

            await page.waitForTimeout(200);

            // Verify cleared
            const afterClear = await messageInput.evaluate(el => el.textContent || el.innerText);
            if (afterClear && afterClear.trim()) {
                console.log(`⚠️  Warning: Text still present after clear: "${afterClear}"`);
            } else {
                console.log('✅ Text cleared');
            }
        }

        // METHOD 1: Try natural typing first
        console.log('📝 Attempting natural typing...');
        await messageInput.type(CONFIG.message, { delay: 100 });
        await page.waitForTimeout(500);

        // Check if Send button is enabled
        let sendButtonCheck = await checkSendButtonEnabled();
        console.log(`   Send button enabled: ${sendButtonCheck.enabled}`);

        if (!sendButtonCheck.enabled) {
            console.log('⚠️  Natural typing failed - Send button not enabled');
            console.log('🔄 Falling back to DOM insertion method...');

            // METHOD 2: DOM manipulation (like paste)
            await messageInput.evaluate((el, msg) => {
                // Clear previous attempt
                el.innerHTML = '';

                // Insert message
                const p = document.createElement('p');
                p.textContent = msg;
                el.appendChild(p);

                // Trigger all necessary events
                el.dispatchEvent(new Event('input', { bubbles: true }));
                el.dispatchEvent(new Event('change', { bubbles: true }));
                el.dispatchEvent(new Event('keyup', { bubbles: true }));
                el.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' }));

                el.focus();
            }, CONFIG.message);

            await page.waitForTimeout(800);

            // Check Send button again
            sendButtonCheck = await checkSendButtonEnabled();
            console.log(`   Send button enabled after DOM insertion: ${sendButtonCheck.enabled}`);

            if (!sendButtonCheck.enabled) {
                console.log('❌ Both methods failed - Send button still not enabled');
                await captureDebugInfo('step4_send_button_not_enabled_after_typing');
                throw new Error('Send button not enabled after typing - message may not be registered');
            }

            console.log('✅ DOM insertion successful - Send button enabled');
        } else {
            console.log('✅ Natural typing successful - Send button enabled');
        }

        // Verify message content
        const messageContent = await messageInput.evaluate(el => el.textContent || el.innerText);
        console.log(`📝 Final message in input: "${messageContent}"`);

        if (!messageContent || messageContent.trim() !== CONFIG.message) {
            throw new Error(`Message mismatch. Expected: "${CONFIG.message}", Got: "${messageContent}"`);
        }

        console.log('✅ Message typed successfully');
        return {
            success: true,
            messageContent,
            method: sendButtonCheck.enabled ? 'natural' : 'dom_insertion'
        };
    } catch (error) {
        console.error(`❌ Failed to type message: ${error.message}`);
        await captureDebugInfo('step4_type_message', error);
        throw error;
    }
}

async function step5_clickSendButton() {
    console.log('\n' + '='.repeat(70));
    console.log('STEP 5: Click Send Button');
    console.log('='.repeat(70));

    try {
        console.log('🔍 Looking for Send button...');

        // Wait a moment for button to become enabled
        await page.waitForTimeout(1000);

        const sendButtonSelectors = [
            'button:has-text("Send"):not([disabled])',
            '.msg-form__send-button:not([disabled])',
            '[aria-label*="Send"]:not([disabled])'
        ];

        let sendButton = null;
        for (const selector of sendButtonSelectors) {
            try {
                sendButton = await page.waitForSelector(selector, { timeout: 3000 });
                if (sendButton) {
                    const isEnabled = await sendButton.evaluate(btn => !btn.disabled && btn.getAttribute('aria-disabled') !== 'true');
                    if (isEnabled) {
                        console.log(`✅ Found enabled send button: ${selector}`);
                        break;
                    } else {
                        console.log(`⚠️  Found button but it's disabled: ${selector}`);
                        sendButton = null;
                    }
                }
            } catch (e) {
                // Try next selector
            }
        }

        if (!sendButton) {
            console.log('⚠️  Send button not found or not enabled');
            await captureDebugInfo('step5_send_button_not_enabled');
            throw new Error('Send button not found or not enabled');
        }

        // Check button state
        const buttonState = await sendButton.evaluate(btn => ({
            disabled: btn.disabled,
            ariaDisabled: btn.getAttribute('aria-disabled'),
            className: btn.className,
            text: btn.textContent?.trim()
        }));

        console.log('✅ Send button is clickable!');
        console.log(`   Button state: ${JSON.stringify(buttonState, null, 2)}`);

        if (CONFIG.dryRun) {
            console.log('\n🔶 DRY RUN MODE - Not clicking Send button');
            console.log('   Message is ready but not sent');
            console.log('   Set CONFIG.dryRun = false to actually send');
            return { success: true, dryRun: true, buttonReady: true };
        }

        console.log('\n⚠️  LIVE MODE - Ready to send message!');
        console.log('   Waiting 3 seconds before sending...');
        await page.waitForTimeout(3000);

        console.log('📤 Clicking Send button...');
        await sendButton.click();
        await page.waitForTimeout(2000);

        console.log('✅ Message sent successfully!');
        return { success: true, dryRun: false, sent: true };
    } catch (error) {
        console.error(`❌ Failed to send message: ${error.message}`);
        await captureDebugInfo('step5_click_send', error);
        throw error;
    }
}

async function step6_cleanup(keepOpen = false) {
    console.log('\n' + '='.repeat(70));
    console.log('STEP 6: Cleanup');
    console.log('='.repeat(70));

    try {
        if (keepOpen) {
            console.log('🔶 Keeping browser open for next test');
            console.log('   Press Ctrl+C in terminal to close');
            return { success: true, kept_open: true };
        }

        if (browser) {
            await browser.close();
            console.log('✅ Browser closed');
        }
        return { success: true, kept_open: false };
    } catch (error) {
        console.error(`⚠️  Cleanup error: ${error.message}`);
        return { success: false, error };
    }
}

// ============================================================================
// MAIN TEST RUNNER
// ============================================================================

async function runTest() {
    console.log('=' .repeat(70));
    console.log('🧪 LinkedIn Message Test - Modular Version');
    console.log('='.repeat(70));

    console.log('\n📋 Test Configuration:');
    console.log(`  Target: https://www.linkedin.com/in/${CONFIG.targetProfile}/`);
    console.log(`  Message: ${CONFIG.message}`);
    console.log(`  User Data: ${CONFIG.userDataPath}`);
    console.log(`  Debug Dir: ${CONFIG.debugDir}`);
    console.log(`  Dry Run: ${CONFIG.dryRun ? '✅ YES (safe mode)' : '❌ NO (will send!)'}`);

    const results = {};

    try {
        results.step1 = await step1_launchBrowser();
        results.step2 = await step2_navigateToProfile();
        results.step3 = await step3_clickMessageButton();
        results.step4 = await step4_typeMessage();
        results.step5 = await step5_clickSendButton();
        results.step6 = await step6_cleanup(CONFIG.keepBrowserOpen);

        console.log('\n' + '='.repeat(70));
        console.log('✅ ALL STEPS COMPLETED SUCCESSFULLY!');
        console.log('='.repeat(70));

        console.log('\n📊 Final Result:');
        console.log(JSON.stringify({
            action: 'send_message',
            result: {
                status: 'sent',
                username: CONFIG.targetProfile,
                message: CONFIG.message,
                timestamp: Date.now()
            }
        }, null, 2));

        if (CONFIG.keepBrowserOpen) {
            console.log('\n💡 Browser is kept open. To run again:');
            console.log('   - Modify CONFIG.message');
            console.log('   - Run: node test_send_message.js');
            console.log('   - Or press Ctrl+C to exit');
            // Keep process alive
            await new Promise(() => {});
        }

        return true;

    } catch (error) {
        console.error('\n' + '='.repeat(70));
        console.error('❌ TEST FAILED');
        console.error('='.repeat(70));
        console.error(`Error: ${error.message}`);
        console.error(`\nCheck debug files in: ${CONFIG.debugDir}/`);

        // Cleanup on error
        await step6_cleanup();

        return false;
    }
}

// Run the test
runTest().then(success => {
    process.exit(success ? 0 : 1);
}).catch(error => {
    console.error('Fatal error:', error);
    process.exit(1);
});
