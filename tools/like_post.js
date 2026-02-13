import { safeGoto } from './navigation.js';
import { humanLikeClick, waitRandom, randomBetween } from './human_mouse.js';

export async function executeLikePost(page, action) {
  let postUrl = action.parameters?.url || action.url;
  
  console.log('[LikePost] Starting like post action');
  console.log('[LikePost] Post URL:', postUrl);

  if (postUrl && postUrl.startsWith('urn:li:activity:')) {
    postUrl = `https://www.linkedin.com/feed/update/${postUrl}/`;
    console.log(`[LikePost] Converted URN to URL: ${postUrl}`);
  }
  
  if (!postUrl) {
    console.error('[LikePost] Missing required parameter: url');
    throw new Error('Missing url for like_post');
  }
  
  console.log('[LikePost] Navigating to post URL');
  console.log('[LikePost] Will wait up to 60 seconds for page load');
  try {
    await safeGoto(page, postUrl, {
      waitUntil: 'domcontentloaded',
      timeout: 60000
    });
    console.log('[LikePost] Post page loaded successfully');
  } catch (error) {
    console.error('[LikePost] Navigation error:', error.message);
    if (error.message.includes('timeout') || error.message.includes('Timeout')) {
      console.error('[LikePost] Network timeout during post page navigation');
      throw new Error(`Network timeout while navigating to post: ${error.message}`);
    }
    throw error;
  }
  
  console.log('[LikePost] Waiting for main content to load');
  const mainTimeout = Math.floor(randomBetween(5000, 9000));
  try {
    await page.waitForSelector('main', { timeout: mainTimeout });
    console.log('[LikePost] Main content loaded');
  } catch (error) {
    console.warn('[LikePost] Main content not found within timeout:', error.message);
    if (error.message.includes('timeout')) {
      console.warn('[LikePost] Timeout waiting for main content');
    }
  }
  await waitRandom(600, 3200, page);
  
  console.log('[LikePost] Searching for Like button');
  let likeButton = await page.locator('main button[aria-label="React Like"], main button[aria-label="Unreact Like"]').first();
  
  if (await likeButton.count() === 0) {
    console.log('[LikePost] Primary Like button not found, trying alternative selector');
    likeButton = await page.locator('main button:has-text("Like"), main button:has-text("Unlike")').first();
  }
  
  if (await likeButton.count() > 0) {
    console.log('[LikePost] Like button found, checking current state');
    const ariaLabel = await likeButton.getAttribute('aria-label');
    console.log('[LikePost] Like button aria-label:', ariaLabel);
    
    if (ariaLabel === 'Unreact Like') {
      console.log('[LikePost] Post is already liked');
      return {
        action: 'like_post',
        result: { status: 'already_liked', message: `Post is already liked: ${postUrl}` },
        status: 'success'
      };
    } else if (ariaLabel === 'React Like') {
      console.log('[LikePost] Post not liked yet, clicking Like button');
      await humanLikeClick(page, likeButton);
      console.log('[LikePost] Like button clicked successfully');
      
      await waitRandom(700, 2400, page);
      console.log('[LikePost] Like action completed');
      
      return {
        action: 'like_post',
        result: { status: 'liked', message: `Post liked successfully: ${postUrl}` },
        status: 'success'
      };
    } else {
      console.warn('[LikePost] Could not determine Like button state, aria-label:', ariaLabel);
      return {
        action: 'like_post',
        result: { status: 'unknown', message: `Could not determine Like button state for post: ${postUrl}` },
        status: 'failed'
      };
    }
  } else {
    console.error('[LikePost] Like button not found with any selector');
    console.error('[LikePost] Post may not have loaded or UI has changed');
    return {
      action: 'like_post',
      result: { 
        status: 'not_found', 
        message: `Could not find Like button for post: ${postUrl}`,
        details: 'Like button element not found, page may not have loaded or UI changed'
      },
      status: 'failed'
    };
  }
}
