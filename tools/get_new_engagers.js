import { safeGoto } from './navigation.js';
import { waitRandom, humanLikeClick } from './human_mouse.js';

/**
 * Extract all engagers (likers and commenters) from a single LinkedIn post
 */
async function extractEngagersFromPost(page, postUrl) {
  const engagers = [];

  try {
    // Extract people who liked the post
    console.log('[GetNewEngagers] Extracting likers...');

    // Find and click the reactions count button to see who liked
    const reactionsButton = await page.locator('button[aria-label*="reaction"], button:has-text("reactions")').first();

    if (await reactionsButton.isVisible({ timeout: 3000 }).catch(() => false)) {
      await humanLikeClick(page, reactionsButton, { timeout: 3000 });
      await waitRandom(1500, 2500, page);

      // Wait for reactions modal to open
      await page.waitForSelector('.artdeco-modal, [role="dialog"]', { timeout: 5000 }).catch(() => {});
      await waitRandom(1000, 1500, page);

      // Extract likers from the modal
      const likers = await page.evaluate(() => {
        const people = [];
        const modal = document.querySelector('.artdeco-modal, [role="dialog"]');

        if (modal) {
          const profileLinks = modal.querySelectorAll('a[href*="/in/"]');

          profileLinks.forEach(link => {
            const href = link.getAttribute('href');
            if (href && href.includes('/in/')) {
              const match = href.match(/\/in\/([^\/\?]+)/);
              if (match && match[1]) {
                const username = match[1];
                const name = link.innerText?.trim() || '';

                if (!people.some(p => p.username === username)) {
                  people.push({
                    username: username,
                    name: name,
                    profileUrl: `https://www.linkedin.com/in/${username}`,
                    engagementType: 'like'
                  });
                }
              }
            }
          });
        }

        return people;
      });

      console.log(`[GetNewEngagers] Found ${likers.length} likers`);
      engagers.push(...likers);

      // Close modal
      const closeButton = await page.locator('button[aria-label="Dismiss"], button:has(svg[data-test-icon="close-small"])').first();
      if (await closeButton.isVisible({ timeout: 2000 }).catch(() => false)) {
        await humanLikeClick(page, closeButton, { timeout: 2000 });
        await waitRandom(500, 1000, page);
      }
    }

    // Extract commenters
    console.log('[GetNewEngagers] Extracting commenters...');

    const commenters = await page.evaluate(() => {
      const people = [];

      // Find all comment elements
      const comments = document.querySelectorAll('.comments-comment-item, [data-test-comment], article.comments-comment-item');

      comments.forEach(comment => {
        const profileLinks = comment.querySelectorAll('a[href*="/in/"]');

        profileLinks.forEach(link => {
          const href = link.getAttribute('href');
          if (href && href.includes('/in/')) {
            const match = href.match(/\/in\/([^\/\?]+)/);
            if (match && match[1]) {
              const username = match[1];
              const name = link.innerText?.trim() || '';

              if (!people.some(p => p.username === username)) {
                people.push({
                  username: username,
                  name: name,
                  profileUrl: `https://www.linkedin.com/in/${username}`,
                  engagementType: 'comment'
                });
              }
            }
          }
        });
      });

      return people;
    });

    console.log(`[GetNewEngagers] Found ${commenters.length} commenters`);
    engagers.push(...commenters);

  } catch (error) {
    console.error('[GetNewEngagers] Error extracting engagers from post:', error.message);
  }

  // Add post URL to each engager
  return engagers.map(e => ({ ...e, postUrl }));
}

/**
 * Get list of people who engaged with user's posts in last 24 hours
 * Goes into each post and extracts all likes, comments, and shares
 */
export async function executeGetNewEngagers(page, action) {
  console.log('[GetNewEngagers] Starting to retrieve new engagers from posts');

  try {
    const notificationsUrl = 'https://www.linkedin.com/notifications/?filter=my_posts_all';
    console.log('[GetNewEngagers] Navigating to notifications page:', notificationsUrl);

    await safeGoto(page, notificationsUrl, {
      waitUntil: 'domcontentloaded',
      timeout: 60000
    });

    await page.waitForLoadState('domcontentloaded');
    await waitRandom(2000, 3500, page);

    console.log('[GetNewEngagers] Page loaded, waiting for notifications to render');

    // Wait for notifications list
    try {
      await page.waitForSelector('.nt-card', { timeout: 10000 });
    } catch (e) {
      console.warn('[GetNewEngagers] Could not find notifications list, continuing anyway');
    }

    await waitRandom(1500, 2500, page);

    // Get post URLs from notifications
    console.log('[GetNewEngagers] Extracting post URLs from notifications');

    const postUrls = await page.evaluate(() => {
      const urls = new Set();
      const now = Date.now();
      const oneDayAgo = now - (24 * 60 * 60 * 1000);

      // Find all notification items - LinkedIn uses .nt-card for notifications
      const notificationCards = document.querySelectorAll('.nt-card, [data-test-notification-a11y]');

      console.log(`[GetNewEngagers] Found ${notificationCards.length} notification cards`);

      notificationCards.forEach((card) => {
        try {
          // Extract timestamp
          const timeElement = card.querySelector('time');
          let timestamp = null;

          if (timeElement) {
            const datetime = timeElement.getAttribute('datetime');
            if (datetime) {
              timestamp = new Date(datetime).getTime();
            }
          }

          // If no timestamp or within last 24 hours
          if (!timestamp || timestamp >= oneDayAgo) {
            // Extract post link
            const postLink = card.querySelector('a[href*="/feed/update/"]');
            if (postLink) {
              const href = postLink.getAttribute('href');
              if (href) {
                const postUrl = href.startsWith('http') ? href : `https://www.linkedin.com${href}`;
                // Clean URL - remove query params except the URN
                const cleanUrl = postUrl.split('?')[0];
                urls.add(cleanUrl);
              }
            }
          }
        } catch (error) {
          console.error('[GetNewEngagers] Error processing notification card:', error.message);
        }
      });

      return Array.from(urls);
    });

    console.log('[GetNewEngagers] Found', postUrls.length, 'unique post URLs with recent engagement');

    // Now visit each post and extract all engagers
    const allEngagers = [];
    const seenUsernames = new Set();

    for (let i = 0; i < Math.min(postUrls.length, 10); i++) {
      const postUrl = postUrls[i];
      console.log(`[GetNewEngagers] Processing post ${i + 1}/${Math.min(postUrls.length, 10)}: ${postUrl}`);

      try {
        await safeGoto(page, postUrl, {
          waitUntil: 'domcontentloaded',
          timeout: 30000
        });

        await page.waitForLoadState('domcontentloaded');
        await waitRandom(2000, 3500, page);

        // Extract all engagers from this post
        const postEngagers = await extractEngagersFromPost(page, postUrl);

        console.log(`[GetNewEngagers] Found ${postEngagers.length} engagers on this post`);

        // Add to master list (deduplicate)
        postEngagers.forEach(engager => {
          if (!seenUsernames.has(engager.username)) {
            seenUsernames.add(engager.username);
            allEngagers.push(engager);
          }
        });

        await waitRandom(1000, 2000, page);

      } catch (error) {
        console.error(`[GetNewEngagers] Error processing post ${postUrl}:`, error.message);
        continue;
      }
    }

    console.log('[GetNewEngagers] Total unique engagers from all posts:', allEngagers.length);

    const result = {
      newEngagers: allEngagers,
      newEngagersCount: allEngagers.length,
      postsProcessed: Math.min(postUrls.length, 10),
      timestamp: Date.now()
    };

    console.log('[GetNewEngagers] Successfully retrieved engagers:', {
      count: result.newEngagersCount,
      postsProcessed: result.postsProcessed
    });

    return {
      action: 'get_new_engagers',
      result: result,
      status: 'success'
    };

  } catch (error) {
    console.error('[GetNewEngagers] Error:', error.message);
    console.error('[GetNewEngagers] Stack:', error.stack);
    return {
      action: 'get_new_engagers',
      result: {
        error: error.message,
        newEngagers: [],
        newEngagersCount: 0
      },
      status: 'failed'
    };
  }
}
