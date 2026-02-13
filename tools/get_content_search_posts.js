import { safeGoto } from './navigation.js';
import { waitRandom } from './human_mouse.js';

/**
 * Scrape content posts from LinkedIn content search results page.
 * Extracts post URL, text, author info, and engagement counts.
 */
export async function executeGetContentSearchPosts(page, action) {
  const searchUrl = action.parameters?.url || action.url;

  if (!searchUrl) {
    throw new Error('Missing url for get_content_search_posts');
  }

  console.log('[ContentSearch] Navigating to content search URL:', searchUrl);

  try {
    await safeGoto(page, searchUrl, {
      waitUntil: 'domcontentloaded',
      timeout: Math.floor(Math.random() * 20000) + 15000
    });
  } catch (error) {
    console.error('[ContentSearch] Navigation failed:', error.message);
    return {
      action: 'get_content_search_posts',
      result: { posts: [], postsCount: 0, url: searchUrl, error: error.message },
      status: 'failed'
    };
  }

  await waitRandom(2000, 4000, page);

  // Scroll to load more posts (LinkedIn lazy-loads content search results)
  console.log('[ContentSearch] Scrolling to load posts...');
  const scrollIterations = 6;
  for (let i = 0; i < scrollIterations; i++) {
    await page.evaluate(() => window.scrollBy(0, 800));
    await waitRandom(1000, 2000, page);
  }

  // Scroll back to top before extracting
  await page.evaluate(() => window.scrollTo(0, 0));
  await waitRandom(500, 1000, page);

  console.log('[ContentSearch] Extracting posts from page...');

  const posts = await page.evaluate(() => {
    const results = [];
    const seen = new Set();

    // LinkedIn content search uses various container selectors
    const postContainers = document.querySelectorAll(
      'div.feed-shared-update-v2, div[data-urn], li.reusable-search__result-container'
    );

    console.log(`[ContentSearch] Found ${postContainers.length} post containers`);

    postContainers.forEach((container) => {
      try {
        // Extract post URL
        let postUrl = '';
        const activityLink = container.querySelector('a[href*="feed/update/urn"], a[href*="activity:"]');
        if (activityLink) {
          const href = activityLink.getAttribute('href');
          postUrl = href.startsWith('http') ? href : `https://www.linkedin.com${href}`;
          postUrl = postUrl.split('?')[0]; // Clean query params
        }

        // Also try data-urn attribute
        if (!postUrl) {
          const urn = container.getAttribute('data-urn');
          if (urn) {
            postUrl = `https://www.linkedin.com/feed/update/${urn}`;
          }
        }

        // Skip if no URL or already seen
        if (!postUrl || seen.has(postUrl)) return;
        seen.add(postUrl);

        // Extract post text
        let postText = '';
        const textEl = container.querySelector(
          '.feed-shared-text, .break-words, .update-components-text, span[dir="ltr"]'
        );
        if (textEl) {
          postText = textEl.innerText?.trim().substring(0, 500) || '';
        }

        // Extract author name
        let authorName = '';
        const authorNameEl = container.querySelector(
          '.update-components-actor__name span[aria-hidden="true"], ' +
          '.feed-shared-actor__name span[aria-hidden="true"], ' +
          'span.feed-shared-actor__title span[aria-hidden="true"]'
        );
        if (authorNameEl) {
          authorName = authorNameEl.innerText?.trim() || '';
        }

        // Extract author username from profile link
        let authorUsername = '';
        const profileLink = container.querySelector(
          'a[href*="/in/"]'
        );
        if (profileLink) {
          const profileHref = profileLink.getAttribute('href');
          const match = profileHref.match(/\/in\/([^\/\?#]+)/);
          if (match) {
            authorUsername = match[1];
          }
        }

        // Extract author headline
        let authorHeadline = '';
        const headlineEl = container.querySelector(
          '.update-components-actor__description, ' +
          '.feed-shared-actor__description, ' +
          '.update-components-actor__subDescription'
        );
        if (headlineEl) {
          authorHeadline = headlineEl.innerText?.trim().substring(0, 200) || '';
        }

        // Extract reaction count
        let reactionCount = 0;
        const reactionsEl = container.querySelector(
          '.social-details-social-counts__reactions-count, ' +
          'button[aria-label*="reaction"] span, ' +
          'span.social-details-social-counts__reactions-count'
        );
        if (reactionsEl) {
          const text = reactionsEl.innerText?.trim() || '0';
          reactionCount = parseInt(text.replace(/,/g, ''), 10) || 0;
        }

        // Extract comment count
        let commentCount = 0;
        const commentsEl = container.querySelector(
          'button[aria-label*="comment"] span, ' +
          'a[aria-label*="comment"]'
        );
        if (commentsEl) {
          const text = commentsEl.innerText?.trim() || '0';
          const match = text.match(/(\d[\d,]*)/);
          if (match) {
            commentCount = parseInt(match[1].replace(/,/g, ''), 10) || 0;
          }
        }

        // Only add if we have some meaningful data
        if (postText || authorName || authorUsername) {
          results.push({
            postUrl,
            postText,
            authorName,
            authorUsername,
            authorHeadline,
            reactionCount,
            commentCount
          });
        }
      } catch (error) {
        console.error('[ContentSearch] Error parsing post container:', error.message);
      }
    });

    return results;
  });

  console.log(`[ContentSearch] Extracted ${posts.length} posts`);

  return {
    action: 'get_content_search_posts',
    result: {
      posts,
      postsCount: posts.length,
      url: searchUrl,
      pagesProcessed: 1
    },
    status: 'success'
  };
}
