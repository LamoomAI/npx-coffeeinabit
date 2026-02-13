import { safeGoto } from './navigation.js';
import { waitRandom, randomBetween } from './human_mouse.js';

// ============================================
// PAGE VERIFICATION UTILITIES
// ============================================

/**
 * Verifies that the current page URL matches the expected pattern
 * @param {Page} page - Playwright page object
 * @param {string} expectedPattern - Pattern that should be in the URL
 * @param {string} context - Context for error messages
 * @throws {Error} If URL doesn't match expected pattern
 */
async function verifyPageUrl(page, expectedPattern, context = 'Page') {
  const currentUrl = page.url();
  console.log(`[GetProfile] ${context}: Verifying URL contains "${expectedPattern}"`);
  
  if (!currentUrl.includes(expectedPattern)) {
    const errorMsg = `${context} URL verification failed. Expected pattern "${expectedPattern}" but got ${currentUrl}`;
    console.error(`[GetProfile] ${errorMsg}`);
    throw new Error(errorMsg);
  }
  
  console.log(`[GetProfile] ${context}: URL verification passed -`, currentUrl);
}

/**
 * Waits for required page elements to be present
 * @param {Page} page - Playwright page object
 * @param {string[]} selectors - Array of CSS selectors to wait for
 * @param {number} timeout - Timeout in milliseconds
 * @param {string} context - Context for logging
 */
async function waitForPageElements(page, selectors, timeout = 10000, context = 'Page') {
  console.log(`[GetProfile] ${context}: Waiting for content elements to load`);
  
  for (const selector of selectors) {
    try {
      await page.waitForSelector(selector, { timeout });
      console.log(`[GetProfile] ${context}: Found element "${selector}"`);
      return; // Success - at least one selector found
    } catch (error) {
      console.warn(`[GetProfile] ${context}: Element "${selector}" not found, trying next...`);
    }
  }
  
  console.warn(`[GetProfile] ${context}: No required elements found within timeout, continuing anyway`);
}

/**
 * Ensures page is fully loaded and ready for interaction
 * @param {Page} page - Playwright page object
 * @param {number} additionalDelay - Additional delay after load state
 */
async function ensurePageReady(page, additionalDelay = 2000) {
  await page.waitForLoadState('domcontentloaded');
  await new Promise(resolve => setTimeout(resolve, additionalDelay));
  
  try {
    await page.waitForLoadState('networkidle', { timeout: 10000 });
  } catch (error) {
    console.warn('[GetProfile] Network idle timeout, continuing anyway');
  }
}

// ============================================
// NAVIGATION FUNCTIONS
// ============================================

/**
 * Navigates to a URL with verification that correct page loaded
 * @param {Page} page - Playwright page object
 * @param {string} url - Target URL
 * @param {string} urlPattern - Pattern to verify in loaded URL
 * @param {string[]} requiredSelectors - Selectors that should exist on page
 * @param {string} context - Context for logging
 */
async function navigateAndVerify(page, url, urlPattern, requiredSelectors = ['main'], context = 'Navigation') {
  console.log(`[GetProfile] ${context}: Navigating to ${url}`);
  console.log(`[GetProfile] ${context}: Will wait up to 60 seconds for page load`);
  
  try {
    await safeGoto(page, url, {
      waitUntil: 'domcontentloaded',
      timeout: 60000
    });
    console.log(`[GetProfile] ${context}: Page loaded successfully`);
  } catch (error) {
    console.error(`[GetProfile] ${context}: Navigation error:`, error.message);
    if (error.message.includes('timeout') || error.message.includes('Timeout')) {
      throw new Error(`Network timeout while navigating to ${url}: ${error.message}`);
    }
    throw error;
  }
  
  await ensurePageReady(page);
  await verifyPageUrl(page, urlPattern, context);
  await waitForPageElements(page, requiredSelectors, 10000, context);
}

/**
 * Extracts username from self profile by navigating through feed
 * @param {Page} page - Playwright page object
 * @returns {Promise<string>} Extracted username
 */
async function extractSelfUsername(page) {
  console.log('[GetProfile] Fetching self profile, navigating to feed page');
  
  await navigateAndVerify(
    page,
    'https://www.linkedin.com/feed/',
    '/feed',
    ['.profile-card-member-details', 'main'],
    'Feed page'
  );

  console.log('[GetProfile] Searching for profile card on feed page');
  const profileCard = await page.locator('.profile-card-member-details').first();
  if (await profileCard.count() === 0) {
    throw new Error('Could not find profile card on /feed');
  }
  
  console.log('[GetProfile] Searching for profile name link');
  const profileNameLink = await profileCard.locator('.profile-card-name').first();
  if (await profileNameLink.count() === 0) {
    throw new Error('Could not find profile name link on /feed');
  }
  
  console.log('[GetProfile] Profile name link found, clicking to navigate to profile');
  await profileNameLink.click();
  await ensurePageReady(page);

  const currentUrl = page.url();
  console.log('[GetProfile] Extracted profile URL:', currentUrl);
  
  const match = currentUrl.match(/\/in\/([^/]+)/);
  if (!match) {
    throw new Error(`Could not extract username from profile URL: ${currentUrl}`);
  }
  
  const username = match[1];
  console.log('[GetProfile] Extracted username:', username);
  return username;
}

/**
 * Navigates to a LinkedIn profile and verifies it loaded correctly
 * @param {Page} page - Playwright page object
 * @param {string} username - LinkedIn username
 */
async function navigateToProfile(page, username) {
  const profileUrl = `https://www.linkedin.com/in/${username}`;
  
  await navigateAndVerify(
    page,
    profileUrl,
    `/in/${username}`,
    ['main', 'h1', '[data-generated-suggestion-target]'],
    'Profile page'
  );
  
  console.log('[GetProfile] Profile page ready for interaction');
}

/**
 * Navigates to recent activity page and verifies it loaded correctly
 * @param {Page} page - Playwright page object
 * @param {string} username - LinkedIn username
 */
async function navigateToRecentActivity(page, username) {
  const recentActivityUrl = `https://www.linkedin.com/in/${username}/recent-activity/all/`;
  
  await navigateAndVerify(
    page,
    recentActivityUrl,
    `/in/${username}/recent-activity`,
    ['main'],
    'Recent activity page'
  );
  
  console.log('[GetProfile] Recent activity page ready for interaction');
}

// ============================================
// MAIN EXECUTION FUNCTION
// ============================================

export async function executeGetProfile(page, action) {
  if (!page) {
    throw new Error('No page available');
  }
  console.log(`[GetProfile] Starting profile retrieval, action parameters: ${JSON.stringify(action.parameters)}`);
  
  let username = action.parameters?.username;
  if (!username) {
    throw new Error('Missing username for get_profile');
  }

  // Check if username is actually a URL instead of a username
  if (username.startsWith('http://') || username.startsWith('https://')) {
    console.error(`[GetProfile] Username is incorrect - received URL instead of username: ${username}`);
    console.error(`[GetProfile] Skipping profile retrieval - cannot process URL as username`);
    return null;
  }

  try {
    // Handle 'self' username by extracting actual username
    if (username === 'self') {
      username = await extractSelfUsername(page);
    }
    
    // Navigate to profile page with verification
    await navigateToProfile(page, username);

    // Check if LinkedIn redirected us (e.g., ACoXXX -> real-username)
    const currentUrl = page.url();
    const expectedProfilePath = `/in/${username}`;
    let redirectedFrom = null;
    let resolvedUsername = username;

    if (!currentUrl.includes(expectedProfilePath)) {
      const match = currentUrl.match(/\/in\/([^\/\?]+)/);
      if (match && match[1]) {
        redirectedFrom = username;
        resolvedUsername = match[1];
        console.log(`[GetProfile] Redirect detected: ${username} -> ${resolvedUsername}`);
      } else {
        console.warn(`[GetProfile] URL mismatch and could not extract username from ${currentUrl}. Re-navigating.`);
        await navigateToProfile(page, username);
        const urlAfterRetry = page.url();
        const retryMatch = urlAfterRetry.match(/\/in\/([^\/\?]+)/);
        if (retryMatch && retryMatch[1] && retryMatch[1] !== username) {
          redirectedFrom = username;
          resolvedUsername = retryMatch[1];
          console.log(`[GetProfile] Redirect detected after retry: ${username} -> ${resolvedUsername}`);
        } else if (!urlAfterRetry.includes(expectedProfilePath)) {
          throw new Error(`Profile page URL verification failed. Expected URL to contain "${expectedProfilePath}" but got ${urlAfterRetry}. Refusing to extract to avoid wrong profile.`);
        }
      }
    }
    await verifyPageUrl(page, `/in/${resolvedUsername}`, 'Pre-extraction');

    // Scroll and extract profile data
    console.log('[GetProfile] Scrolling profile page to load content');
    await performProfileScroll(page);
    
    console.log('[GetProfile] Extracting profile text content');
    const profileText = await extractProfileText(page);

    console.log('[GetProfile] Getting dropdown options and connection status');
    const { moreButtonOptions, isFirstDegreeConnection, hasPendingConnection } = await getDropdownOptions(page);
    console.log('[GetProfile] Connection status retrieved:', isFirstDegreeConnection ? '1st degree' : 'unknown');
    console.log('[GetProfile] Pending connection status retrieved:', hasPendingConnection ? 'pending' : 'not pending');

    // Navigate to recent activity and extract posts
    console.log('[GetProfile] Fetching recent activity');
    let recentPosts = {};
    try {
      await navigateToRecentActivity(page, resolvedUsername);
      
      console.log('[GetProfile] Scrolling recent activity page to load posts');
      await gentleScroll(page, 'down', { stepRange: [140, 260], pauseRange: [80, 160], maxIterations: 40 });
      
      console.log('[GetProfile] Extracting recent posts');
      recentPosts = await extractRecentPosts(page);
    } catch (error) {
      console.warn('[GetProfile] Error fetching recent activity:', error.message);
      if (error.message.includes('timeout') || error.message.includes('Timeout')) {
        console.warn('[GetProfile] Network timeout while fetching recent activity, continuing with profile data only');
      }
    }
    if (hasPendingConnection) {
      profileText += `\nPending connection status: ${hasPendingConnection ? 'pending' : 'not pending'}`;
    }
    console.log('[GetProfile] Profile data extraction completed successfully');
    const result = {
      profileText,
      recentPosts,
      moreButtonOptions,
      isFirstDegreeConnection,
      username: resolvedUsername,
    };
    if (redirectedFrom) {
      result.redirectedFrom = redirectedFrom;
      result.resolvedUsername = resolvedUsername;
    }
    return result;

  } catch (error) {
    console.error('[GetProfile] Fatal error during profile retrieval:', error.message);
    console.error('[GetProfile] Error stack:', error.stack);
    if (error.message.includes('timeout') || error.message.includes('Timeout')) {
      console.error('[GetProfile] Network timeout detected - profile page may not have loaded completely');
    }
    throw error;
  }
}

// ============================================
// SCROLLING FUNCTIONS
// ============================================

/**
 * Performs standard profile scrolling pattern (down then up)
 * @param {Page} page - Playwright page object
 */
async function performProfileScroll(page) {
  try {
    await gentleScroll(page, 'down');
  } catch (error) {
    if (error.message.includes('well-serializable')) {
      console.error('[GetProfile] Serialization error in scroll down, using fallback');
      await page.evaluate('window.scrollTo(0, document.documentElement.scrollHeight);');
      await waitRandom(500, 1000, page);
    } else {
      throw error;
    }
  }
  
  await waitRandom(260, 480, page);
  
  try {
    await gentleScroll(page, 'up');
  } catch (error) {
    if (error.message.includes('well-serializable')) {
      console.error('[GetProfile] Serialization error in scroll up, using fallback');
      await page.evaluate('window.scrollTo(0, 0);');
      await waitRandom(300, 500, page);
    } else {
      throw error;
    }
  }
  
  await waitRandom(240, 420, page);
}

/**
 * Performs gentle human-like scrolling
 * @param {Page} page - Playwright page object
 * @param {string} direction - 'up' or 'down'
 * @param {Object} options - Scrolling options
 */
async function gentleScroll(page, direction = 'down', options = {}) {
  const down = direction !== 'up';
  const stepRange = options.stepRange || [180, 320];
  const pauseRange = options.pauseRange || [90, 180];
  const maxIterations = options.maxIterations || 50;
  
  let position = 0;
  let target = 0;
  
  try {
    const scrollInfo = await page.evaluate('(() => { const doc = document.documentElement; const start = window.scrollY || doc.scrollTop || 0; const limit = Math.max(doc.scrollHeight - window.innerHeight, 0); return { position: start, target: limit }; })()');
    position = scrollInfo.position;
    target = down ? scrollInfo.target : 0;
  } catch (error) {
    console.warn('[GetProfile] Error getting scroll position, using mouse wheel instead');
    for (let i = 0; i < 10; i++) {
      await page.mouse.wheel(0, down ? 300 : -300);
      await waitRandom(pauseRange[0], pauseRange[1], page);
    }
    return;
  }

  let iterations = 0;
  while ((down && position < target - 1) || (!down && position > 1)) {
    const delta = Math.min(
      Math.abs(target - position),
      Math.floor(randomBetween(stepRange[0], stepRange[1]))
    );
    
    try {
      const scrollDelta = down ? delta : -delta;
      await page.mouse.wheel(0, scrollDelta);
      
      position = await page.evaluate('window.scrollY || document.documentElement.scrollTop || 0');
    } catch (error) {
      if (error.message.includes('well-serializable')) {
        await page.mouse.wheel(0, down ? delta : -delta);
      } else {
        throw error;
      }
    }
    
    await waitRandom(pauseRange[0], pauseRange[1], page);
    iterations += 1;
    if (iterations >= maxIterations) {
      break;
    }
  }
  await waitRandom(120, 240, page);
}

// ============================================
// DATA EXTRACTION FUNCTIONS
// ============================================

/**
 * Extracts connection status and dropdown menu options
 * @param {Page} page - Playwright page object
 * @returns {Promise<Object>} Object with moreButtonOptions and isFirstDegreeConnection
 */
async function getDropdownOptions(page) {
  let moreButtonOptions = [];
  let isFirstDegreeConnection = null;
  let hasPendingConnection = false;
  
  try {
    const moreButton = await getButtonByText(page, 'More', true);
    
    if (moreButton && await moreButton.isVisible()) {
      try {
        await moreButton.click();
      } catch (error) {
        try {
          await moreButton.click();
        } catch (error) {
          // Ignore click failures
        }
      }
      await new Promise(resolve => setTimeout(resolve, 1000));
      
      const dropdownOptions = await extractDropdownOptions(page);
      moreButtonOptions = dropdownOptions;
      
      const hasRemoveConnection = dropdownOptions.some(option => 
        option.text.includes('Remove Connection') || 
        option.ariaLabel.includes('Remove your connection')
      );
      hasPendingConnection = dropdownOptions.some(option => 
        option.text.includes('Pending')
      );
      
      if (hasRemoveConnection) {
        isFirstDegreeConnection = true;
      }
    }
  } catch (error) {
    console.warn('[GetProfile] Error getting dropdown options:', error.message);
  }
  
  return { moreButtonOptions, isFirstDegreeConnection, hasPendingConnection };
}

/**
 * Extracts text content from profile page
 * @param {Page} page - Playwright page object
 * @returns {Promise<string>} Profile text content
 */
export async function extractProfileText(page) {
  const normalizeWhitespace = text => text.replace(/\s+/g, ' ').trim();
  const getLocatorText = async locator => {
    if (await locator.count() === 0) {
      return '';
    }
    const text = await locator.innerText();
    return text ? normalizeWhitespace(text) : '';
  };

  try {
    const mainText = await getLocatorText(page.locator('main'));
    if (mainText) {
      return mainText;
    }
  } catch (error) {
    console.warn('[GetProfile] Failed to read main text via locator:', error.message);
    if (!error.message.includes('well-serializable')) {
      throw error;
    }
  }

  try {
    console.warn('[GetProfile] Fallback to body text for profile extraction');
    const bodyText = await getLocatorText(page.locator('body'));
    return bodyText;
  } catch (error) {
    console.error('[GetProfile] Unable to extract text from body:', error.message);
    if (!error.message.includes('well-serializable')) {
      throw error;
    }
  }

  console.warn('[GetProfile] Returning empty profile text due to repeated serialization failures');
  return '';
}

/**
 * Extracts recent posts from activity page
 * @param {Page} page - Playwright page object
 * @returns {Promise<Object>} Dictionary of posts indexed by number
 */
async function extractRecentPosts(page) {
  try {
    const mainContent = page.locator('main').first();
    const mainExists = await mainContent.count();
    
    if (mainExists === 0) {
      return {};
    }

    const postContainers = mainContent.locator('article, [data-urn*="activity"], .feed-shared-update-v2, .feed-shared-text');
    const containerCount = await postContainers.count();
    const posts = {};
    let postIndex = 1;
    
    if (containerCount === 0) {
      return await extractPostsFallback(mainContent);
    }
    
    const maxPosts = Math.min(5, containerCount);
    for (let i = 0; i < maxPosts; i++) {
      try {
        const container = postContainers.nth(i);
        const text = await container.innerText().catch(() => '');
        const postUrl = await extractPostUrl(container);
        
        if (text.trim() && text.length > 50) {
          posts[postIndex] = { PostText: text.trim(), PostLink: postUrl };
          postIndex++;
        }
      } catch (error) {
        continue;
      }
    }
    
    return posts;
  } catch (error) {
    console.warn('[GetProfile] Error extracting recent posts:', error.message);
    return {};
  }
}

/**
 * Extracts post URL from a post container
 * @param {Locator} container - Post container locator
 * @returns {Promise<string|null>} Post URL or null
 */
async function extractPostUrl(container) {
  let urn = await container.getAttribute('data-urn').catch(() => null);
  
  if (!urn) {
    const urnDiv = container.locator('[data-urn*="activity"]').first();
    const urnDivExists = await urnDiv.count();
    if (urnDivExists > 0) {
      urn = await urnDiv.getAttribute('data-urn').catch(() => null);
    }
  }
  
  if (urn && urn.startsWith('urn:li:activity:')) {
    const activityId = urn.split(':').pop();
    return `https://www.linkedin.com/feed/update/urn:li:activity:${activityId}`;
  }
  
  return null;
}

/**
 * Fallback method to extract posts when standard containers not found
 * @param {Locator} mainContent - Main content locator
 * @returns {Promise<Object>} Dictionary of posts
 */
async function extractPostsFallback(mainContent) {
  const allElements = mainContent.locator('*');
  const elementCount = await allElements.count();
  const textElements = [];
  
  for (let i = 0; i < Math.min(elementCount, 100); i++) {
    try {
      const element = allElements.nth(i);
      const text = await element.innerText().catch(() => '');
      
      if (isLikelyPostText(text)) {
        const cleanedText = cleanPostText(text);
        if (cleanedText.length > 50) {
          textElements.push(cleanedText);
        }
      }
    } catch (error) {
      continue;
    }
  }
  
  const posts = {};
  const uniquePosts = [...new Set(textElements)].slice(0, 5);
  uniquePosts.forEach((post, index) => {
    posts[index + 1] = { PostText: post, PostLink: null };
  });
  
  return posts;
}

/**
 * Checks if text looks like a post
 * @param {string} text - Text to check
 * @returns {boolean} True if text looks like a post
 */
function isLikelyPostText(text) {
  return text.length > 100 &&
    text.includes('ago') &&
    (text.includes('\u2022') || text.includes('Visible to')) &&
    !text.includes('Like') &&
    !text.includes('Comment') &&
    !text.includes('Repost') &&
    !text.includes('Send');
}

/**
 * Cleans post text by removing UI elements
 * @param {string} text - Raw post text
 * @returns {string} Cleaned text
 */
function cleanPostText(text) {
  let cleaned = text;
  cleaned = cleaned.replace(/\d+\s*(Like|Comment|Repost|Send)/g, '');
  cleaned = cleaned.replace(/\d+\s*comment/g, '');
  cleaned = cleaned.replace(/Like\s*Comment\s*Repost\s*Send/g, '');
  cleaned = cleaned.replace(/Activate to view larger image,/g, '');
  cleaned = cleaned.replace(/\u2026more/g, '');
  return cleaned.trim();
}

/**
 * Extracts dropdown menu options
 * @param {Page} page - Playwright page object
 * @returns {Promise<Array>} Array of option objects
 */
async function extractDropdownOptions(page) {
  try {
    const options = [];
    const dropdownItems = page.locator('[role="menuitem"], [role="option"], .artdeco-dropdown__content-inner li, .artdeco-dropdown__content-inner button');
    const itemCount = await dropdownItems.count();
    
    for (let i = 0; i < itemCount; i++) {
      try {
        const item = dropdownItems.nth(i);
        const text = await item.textContent().catch(() => '') || await item.innerText().catch(() => '');
        const ariaLabel = await item.getAttribute('aria-label').catch(() => '') || '';
        const title = await item.getAttribute('title').catch(() => '') || '';
        
        if (text.trim() || ariaLabel || title) {
          options.push({
            text: text.trim(),
          });
        }
      } catch (error) {
        continue;
      }
    }
    
    return options;
  } catch (error) {
    console.warn('[GetProfile] Error extracting dropdown options:', error.message);
    return [];
  }
}

// ============================================
// UI INTERACTION UTILITIES
// ============================================

/**
 * Finds a button by its text content
 * @param {Page} page - Playwright page object
 * @param {string} text - Button text to search for
 * @param {boolean} inMain - Whether to search only within main element
 * @returns {Promise<Locator|null>} Button locator or null
 */
async function getButtonByText(page, text, inMain = false) {
  let buttons = [];
  
  if (inMain) {
    const mainContent = page.locator('main');
    buttons = await mainContent.locator('button').all();
    const spans = await page.locator('div[role="button"] span').all();
    buttons = [...buttons, ...spans];
  } else {
    buttons = await page.locator('button').all();
    const spans = await page.locator('div[role="button"] span').all();
    buttons = [...buttons, ...spans];
  }

  for (let i = 0; i < buttons.length; i++) {
    const button = buttons[i];
    try {
      if (!(await button.isVisible())) {
        continue;
      }
      const buttonText = await button.textContent() || await button.innerText() || '';
      if (buttonText.trim() === text) {
        return button;
      }
    } catch (error) {
      // Continue searching
    }
  }
  
  return null;
}
