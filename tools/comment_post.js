import { safeGoto } from './navigation.js';
import { humanLikeClick, waitRandom, randomBetween } from './human_mouse.js';
import { humanLikeType } from './human_typing.js';

export async function executeCommentPost(page, action) {
  const postUrl = action.parameters?.url || action.url;
  const commentText = action.parameters?.comment_text || action.comment_text;
  
  console.log('[CommentPost] Starting comment post action');
  console.log('[CommentPost] Post URL:', postUrl);
  console.log('[CommentPost] Comment text length:', commentText?.length || 0);
  
  if (!postUrl || !commentText) {
    console.error('[CommentPost] Missing required parameters');
    throw new Error('Missing url or comment_text for comment_post');
  }
  
  console.log('[CommentPost] Navigating to post URL');
  console.log('[CommentPost] Will wait up to 60 seconds for page load');
  try {
    await safeGoto(page, postUrl, {
      waitUntil: 'domcontentloaded',
      timeout: Math.floor(randomBetween(40000, 60000))
    });
    console.log('[CommentPost] Post page loaded successfully');
  } catch (error) {
    console.error('[CommentPost] Navigation error:', error.message);
    if (error.message.includes('timeout') || error.message.includes('Timeout')) {
      console.error('[CommentPost] Network timeout during post page navigation');
      throw new Error(`Network timeout while navigating to post: ${error.message}`);
    }
    throw error;
  }
  
  console.log('[CommentPost] Waiting for main content to load');
  try {
    await page.waitForSelector('main', { timeout: 10000 });
    console.log('[CommentPost] Main content loaded');
  } catch (error) {
    console.error('[CommentPost] Main content not found:', error.message);
    if (error.message.includes('timeout')) {
      console.error('[CommentPost] Timeout waiting for main content');
    }
  }
  await waitRandom(1200, 3200, page);
  console.log('[CommentPost] Scrolling to middle of page');
  await page.evaluate('window.scrollTo(0, document.body.scrollHeight / 2);');
  await waitRandom(900, 2100, page);
  
  console.log('[CommentPost] Searching for comment editor');
  let commentEditor = await page.locator('.comments-comment-box-comment__text-editor .ql-editor[contenteditable="true"]').first();
  
  if (await commentEditor.count() === 0) {
    console.log('[CommentPost] Primary editor not found, trying alternative selector');
    const altEditor = await page.locator('[data-test-ql-editor-contenteditable="true"]').first();
    
    if (await altEditor.count() === 0) {
      console.error('[CommentPost] Comment editor not found with any selector');
      return {
        action: 'comment_post',
        result: { 
          status: 'not_found', 
          message: `Could not find comment editor for post: ${postUrl}`,
          details: 'Comment editor element not found, page may not have loaded or UI changed'
        },
        status: 'failed'
      };
    }
    
    console.log('[CommentPost] Alternative editor found, clicking and typing comment');
    await humanLikeClick(page, altEditor, { timeout: 5000 });
    await waitRandom(600, 900, page);
    console.log('[CommentPost] Typing comment text');
    await humanLikeType(altEditor, commentText);
    await waitRandom(600, 900, page);
    console.log('[CommentPost] Comment typed successfully, searching for submit button');
    
    let submitButton = await page.locator('.comments-comment-box__submit-button--cr').first();
    
    if (await submitButton.count() > 0) {
      console.log('[CommentPost] Submit button found, clicking');
      await humanLikeClick(page, submitButton, { timeout: 5000 });
      await waitRandom(900, 1600, page);
      console.log('[CommentPost] Submit button clicked, comment should be posted');
    } else {
      console.log('[CommentPost] Primary submit button not found, trying alternative');
      const altSubmitButton = await page.locator('button:has-text("Comment")').first();
      
      if (await altSubmitButton.count() > 0) {
        console.log('[CommentPost] Alternative submit button found, clicking');
        await humanLikeClick(page, altSubmitButton, { timeout: 5000 });
        await waitRandom(900, 1600, page);
        console.log('[CommentPost] Comment submit button clicked');
      } else {
        console.error('[CommentPost] Submit button not found after typing comment');
        console.error('[CommentPost] Comment may have been typed but not submitted');
        return {
          action: 'comment_post',
          result: { 
            status: 'submit_not_found', 
            message: `Could not find Comment submit button for post: ${postUrl}`,
            details: 'Comment was typed but submit button not found. Comment may not have been posted.'
          },
          status: 'failed'
        };
      }
    }
  } else {
    console.log('[CommentPost] Primary editor found, clicking and typing comment');
    await humanLikeClick(page, commentEditor, { timeout: 5000 });
    await waitRandom(600, 900, page);
    console.log('[CommentPost] Typing comment text');
    await humanLikeType(commentEditor, commentText);
    await waitRandom(600, 900, page);
    console.log('[CommentPost] Comment typed successfully, searching for submit button');
    
    let submitButton = await page.locator('.comments-comment-box__submit-button--cr').first();
    
    if (await submitButton.count() > 0) {
      console.log('[CommentPost] Submit button found, clicking');
      await humanLikeClick(page, submitButton, { timeout: 5000 });
      await waitRandom(900, 1600, page);
      console.log('[CommentPost] Submit button clicked, comment should be posted');
    } else {
      console.log('[CommentPost] Primary submit button not found, trying alternative');
      const altSubmitButton = await page.locator('button:has-text("Comment")').first();
      
      if (await altSubmitButton.count() > 0) {
        console.log('[CommentPost] Alternative submit button found, clicking');
        await humanLikeClick(page, altSubmitButton, { timeout: 5000 });
        await waitRandom(900, 1600, page);
        console.log('[CommentPost] Comment submit button clicked');
      } else {
        console.error('[CommentPost] Submit button not found after typing comment');
        console.error('[CommentPost] Comment may have been typed but not submitted');
        return {
          action: 'comment_post',
          result: { 
            status: 'submit_not_found', 
            message: `Could not find Comment submit button for post: ${postUrl}`,
            details: 'Comment was typed but submit button not found. Comment may not have been posted.'
          },
          status: 'failed'
        };
      }
    }
  }
  
  console.log('[CommentPost] Comment post action completed successfully');
  return {
    action: 'comment_post',
    result: { status: 'success', message: `Comment successfully posted on post: ${postUrl}` },
    status: 'success'
  };
}
