import { safeGoto } from './navigation.js';

/**
 * Lightweight action that resolves a profile_id (e.g. ACoXXX) to a
 * human-readable username by navigating to the profile and capturing the redirect.
 * No scrolling, no text extraction, no recent activity.
 */
export async function executeGetProfileUsername(page, action) {
  if (!page) {
    throw new Error('No page available');
  }

  const profileId = action.parameters?.username || action.parameters?.profile_id;
  if (!profileId) {
    throw new Error('Missing username/profile_id for get_profile_username');
  }

  if (profileId.startsWith('http://') || profileId.startsWith('https://')) {
    console.error(`[GetProfileUsername] Received URL instead of profile_id: ${profileId}`);
    return null;
  }

  console.log(`[GetProfileUsername] Resolving profile_id: ${profileId}`);

  try {
    const profileUrl = `https://www.linkedin.com/in/${profileId}`;
    await safeGoto(page, profileUrl, {
      waitUntil: 'domcontentloaded',
      timeout: 60000
    });

    await page.waitForLoadState('domcontentloaded');
    await new Promise(resolve => setTimeout(resolve, 2000));

    // Extract username from current URL after potential redirect
    const currentUrl = page.url();
    const match = currentUrl.match(/\/in\/([^\/\?]+)/);
    const resolvedUsername = match ? match[1] : profileId;
    const redirected = resolvedUsername !== profileId;

    console.log(`[GetProfileUsername] Resolved: ${profileId} -> ${resolvedUsername} (redirected: ${redirected})`);

    const result = {
      profile_id: profileId,
      username: resolvedUsername,
      redirected
    };

    // Include fields compatible with backend's analyze_get_profile for put_mapping()
    if (redirected) {
      result.redirectedFrom = profileId;
      result.resolvedUsername = resolvedUsername;
    }

    return result;

  } catch (error) {
    console.error('[GetProfileUsername] Error:', error.message);
    throw error;
  }
}
