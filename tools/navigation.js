export class LinkedInAuthError extends Error {
  constructor(url) {
    super(`LinkedIn session expired - redirected to login wall (${url})`);
    this.name = 'LinkedInAuthError';
  }
}

function isAuthwall(url) {
  return url && (url.includes('/authwall') || url.includes('/login') || url.includes('/checkpoint'));
}

export async function safeGoto(page, url, options = {}) {
  if (!page) return;
  try {
    const currentUrl = page.url();
    let targetHref;
    try {
      targetHref = new URL(url, currentUrl || undefined).href.replace(/\/$/, '');
    } catch (parseTargetError) {
      console.warn('[Navigation] safeGoto could not normalize target URL:', url, parseTargetError?.message || parseTargetError);
      targetHref = url;
    }

    if (currentUrl) {
      try {
        const normalizedCurrent = new URL(currentUrl).href.replace(/\/$/, '');
        if (normalizedCurrent === targetHref) {
          console.log('[Navigation] safeGoto skipped navigation: already on target', targetHref);
          return;
        }
      } catch (parseCurrentError) {
        console.warn('[Navigation] safeGoto could not normalize current URL:', currentUrl, parseCurrentError?.message || parseCurrentError);
      }
    }

    console.log('[Navigation] safeGoto navigating to:', targetHref);
    await page.goto(url, options);

    // Check if LinkedIn redirected to authwall/login
    const landedUrl = page.url();
    if (!isAuthwall(targetHref) && isAuthwall(landedUrl)) {
      throw new LinkedInAuthError(landedUrl);
    }
  } catch (error) {
    if (error instanceof LinkedInAuthError) throw error;
    console.error('[Navigation] safeGoto failed for url:', url, error);
    throw error;
  }
}

