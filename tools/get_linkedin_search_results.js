import { safeGoto } from './navigation.js';

export async function executeLinkedInSearch(page, action) {
  const linkedinUrl = action.parameters?.url || action.url;
  const maxPages = action.parameters?.max_pages || 10;
  
  if (!linkedinUrl) {
    throw new Error('Missing url for get_linkedin_search_results');
  }
  
  let navigationSuccess = true;
  try {
    await safeGoto(page, linkedinUrl, {
      waitUntil: 'load',
      timeout: Math.floor(Math.random() * 20000) + 10000
    });
  } catch (error) {
    navigationSuccess = false;
  }
  
  let searchResults = [];
  let currentPage = 1;
  let isLastPage = false;
  let title = '';
  
  while (!isLastPage && currentPage <= Math.min(maxPages, 10)) {
    if (!navigationSuccess) {
      break;
    }
    
    try {
      await page.waitForLoadState('domcontentloaded', { timeout: 10000 });
    } catch (error) {
    }
    
    await new Promise(resolve => setTimeout(resolve, Math.floor(Math.random() * 10000) + 500));
    
    let htmlContent = await page.content();
    let pageResults;
    
    try {
      title = await page.title();

      // LinkedIn’s new structure
      const htmlContent = await page.content();
    
      // Look for cards directly by anchor structure
      const hasCards = await page.locator('a[href*="/in/"]').count();
      console.log(`[LinkedInSearch] Found ${hasCards} profile cards`);
    
      const pageSearchResults = await parseLinkedInSearchResultsFromHTML(htmlContent);
      pageResults = pageSearchResults;
    } catch (error) {
      pageResults = [];
    }
    
    searchResults.push(...pageResults);
    
    currentPage++;
    let nextUrl = linkedinUrl.includes('?') 
      ? linkedinUrl + '&page=' + currentPage
      : linkedinUrl + '?page=' + currentPage;
    
    try {
      await safeGoto(page, nextUrl, {
        timeout: Math.floor(Math.random() * 20000) + 10000
      });
      navigationSuccess = true;
    } catch (error) {
      navigationSuccess = false;
      break;
    }
  }
  
  return {
    action: 'get_linkedin_search_results',
    result: {
      title: title,
      results: searchResults,
      url: linkedinUrl,
      searchResultsCount: searchResults.length,
      pagesProcessed: currentPage,
      last_page: isLastPage
    },
    status: 'success'
  };
}

async function parseLinkedInSearchResultsFromHTML(htmlContent) {
  const results = [];
  try {
    const cardPattern = /<a[^>]+href="([^"]*linkedin\.com\/in\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;

    let match;
    const seen = new Set();

    while ((match = cardPattern.exec(htmlContent)) !== null) {
      const [fullMatch, href, contentHtml] = match;
      if (seen.has(href)) continue; // avoid duplicates
      seen.add(href);

      const usernameMatch = href.match(/\/in\/([^/?#]+)/);
      const username = usernameMatch ? usernameMatch[1] : "";

      // Extract name
      const nameMatch = contentHtml.match(/>([^<>]{2,50})<\/span>/);
      const name = nameMatch ? nameMatch[1].trim() : "";

      // Extract headline (title, role)
      const headlineMatch = contentHtml.match(/<div[^>]*>\s*([^<]{5,100})<\/div>/);
      const headline = headlineMatch ? headlineMatch[1].trim() : "";

      // Extract connection level
      const connectionMatch = contentHtml.match(/\b(1st|2nd|3rd\+)\b/);
      const connectionLevel = connectionMatch ? connectionMatch[1] : "";

      // Extract location
      const locationMatch = htmlContent
        .slice(cardPattern.lastIndex, cardPattern.lastIndex + 800)
        .match(/([A-Z][a-z]+(?:, [A-Z]{2})?)(?=<)/);
      const location = locationMatch ? locationMatch[1].trim() : "";

      // Unique ID (message ID-like)
      const uniqueIdMatch = fullMatch.match(/data-view-tracking-scope=.*?contentTrackingId&quot;:&quot;([^&]+)&quot;/);
      const uniqueId = uniqueIdMatch ? uniqueIdMatch[1] : "";

      results.push({
        username,
        link: href,
        name,
        headline,
        location,
        connectionLevel,
        uniqueId,
      });
    }

    return results;
  } catch (error) {
    console.error("[LinkedInSearch] Parsing failed:", error);
    return [];
  }
}