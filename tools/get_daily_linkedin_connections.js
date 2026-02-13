import { safeGoto } from './navigation.js';

const CONNECTIONS_URL = 'https://www.linkedin.com/mynetwork/invite-connect/connections/';
const MAX_SCROLL_PAGES = 20;
const MAX_NO_SCROLL_ATTEMPTS = 2;
const SCROLL_AMOUNT = 2000;
const SCROLL_WAIT_TIME = 3000;
const RETRY_WAIT_TIME = 5000;

export async function executeGetDailyLinkedInConnections(page, action) {
  const lastCheckTimestamp = extractLastCheckTimestamp(action);
  const now = Date.now();
  
  await navigateToConnectionsPage(page);
  const totalConnections = await extractTotalConnections(page);
  const allConnections = await collectAllConnections(page, lastCheckTimestamp);
  const newConnections = filterNewConnections(allConnections, lastCheckTimestamp);
  
  return createResult(totalConnections, newConnections, lastCheckTimestamp, now);
}

function extractLastCheckTimestamp(action) {
  return action.parameters?.last_check_timestamp
    ? parseInt(action.parameters.last_check_timestamp, 10)
    : null;
}

async function navigateToConnectionsPage(page) {
  await safeGoto(page, CONNECTIONS_URL, {
    waitUntil: 'domcontentloaded',
    timeout: 60000
  });
  
  await page.waitForSelector('a[href*="/in/"]', { 
    timeout: Math.floor(Math.random() * 5000) + 5000 
  });
  
  await new Promise(resolve => setTimeout(resolve, Math.floor(Math.random() * 5000) + 500));
}

async function collectAllConnections(page, lastCheckTimestamp) {
  const allConnectionsMap = new Map();
  const scrollState = {
    scrollPageCount: 0,
    noScrollAttempts: 0,
    shouldStop: false
  };
  
  while (!scrollState.shouldStop) {
    scrollState.scrollPageCount++;
    
    if (scrollState.scrollPageCount > MAX_SCROLL_PAGES) {
      console.log(`[get_daily_linkedin_connections] Reached max scroll pages limit (${MAX_SCROLL_PAGES}), stopping`);
      scrollState.shouldStop = true;
      break;
    }
    
    console.log(`[get_daily_linkedin_connections] Scroll page ${scrollState.scrollPageCount}/${MAX_SCROLL_PAGES}`);
    
    const currentConnections = await extractCurrentConnections(page);
    addConnectionsToMap(allConnectionsMap, currentConnections);
    
    console.log(`[get_daily_linkedin_connections] Current page connections: ${currentConnections.length}, Total unique: ${allConnectionsMap.size}`);
    
    if (shouldStopDueToOldConnections(currentConnections, lastCheckTimestamp)) {
      console.log('[get_daily_linkedin_connections] Reached connections older than last check, stopping');
      scrollState.shouldStop = true;
      break;
    }
    
    const scrollProgress = await performScrollIteration(page);
    await updateScrollState(scrollState, scrollProgress);
  }
  
  return Array.from(allConnectionsMap.values());
}

function addConnectionsToMap(connectionsMap, connections) {
  connections.forEach(conn => {
    connectionsMap.set(conn.username, conn);
  });
}

function shouldStopDueToOldConnections(currentConnections, lastCheckTimestamp) {
  if (!lastCheckTimestamp || currentConnections.length === 0) {
    return false;
  }
  
  const oldestConnection = currentConnections.reduce((oldest, current) => {
    if (!oldest.connectionTimestamp) return current;
    if (!current.connectionTimestamp) return oldest;
    return current.connectionTimestamp < oldest.connectionTimestamp ? current : oldest;
  });
  
  return oldestConnection.connectionTimestamp && 
         oldestConnection.connectionTimestamp < lastCheckTimestamp;
}

async function performScrollIteration(page) {
  const scrollInfoBefore = await getScrollInfo(page);
  console.log(`[get_daily_linkedin_connections] Before scroll - Top: ${scrollInfoBefore.scrollTop}px, Height: ${scrollInfoBefore.scrollHeight}px`);
  
  await performScroll(page);
  
  const scrollInfoAfter = await getScrollInfo(page);
  console.log(`[get_daily_linkedin_connections] After scroll - Top: ${scrollInfoAfter.scrollTop}px, Height: ${scrollInfoAfter.scrollHeight}px`);
  
  return {
    scrolled: scrollInfoAfter.scrollTop > scrollInfoBefore.scrollTop,
    heightIncreased: scrollInfoAfter.scrollHeight > scrollInfoBefore.scrollHeight
  };
}

async function performScroll(page) {
  try {
    console.log('[get_daily_linkedin_connections] Scrolling main element...');
    
    const mainElement = await page.locator('main').first();
    const containerExists = await mainElement.count();
    
    if (containerExists > 0) {
      await mainElement.evaluate(function(el, scrollAmount) {
        console.log('Main element found, scrolling...');
        console.log('Main scrollHeight:', el.scrollHeight);
        console.log('Main clientHeight:', el.clientHeight);
        console.log('Main scrollTop before:', el.scrollTop);
        
        el.scrollBy({ top: scrollAmount, behavior: 'smooth' });
        
        console.log('Main scrollTop after:', el.scrollTop);
      }, SCROLL_AMOUNT);
      
      console.log('[get_daily_linkedin_connections] Scroll completed');
    } else {
      console.log('[get_daily_linkedin_connections] Main element not found');
    }
    
    console.log('[get_daily_linkedin_connections] Waiting for content to load...');
    await new Promise(resolve => setTimeout(resolve, SCROLL_WAIT_TIME));
  } catch (e) {
    console.log(`[get_daily_linkedin_connections] Scroll failed: ${e.message}`);
    console.log('Stack trace:', e.stack);
  }
}

async function updateScrollState(scrollState, scrollProgress) {
  if (scrollProgress.scrolled || scrollProgress.heightIncreased) {
    console.log('[get_daily_linkedin_connections] Page scrolled or expanded, continuing...');
    scrollState.noScrollAttempts = 0;
  } else {
    scrollState.noScrollAttempts++;
    console.log(`[get_daily_linkedin_connections] No scroll detected (attempt ${scrollState.noScrollAttempts}/${MAX_NO_SCROLL_ATTEMPTS})`);
    
    if (scrollState.noScrollAttempts >= MAX_NO_SCROLL_ATTEMPTS) {
      console.log('[get_daily_linkedin_connections] Max attempts reached, stopping scroll');
      scrollState.shouldStop = true;
    } else {
      console.log('[get_daily_linkedin_connections] Waiting 5 seconds and trying again...');
      await new Promise(resolve => setTimeout(resolve, RETRY_WAIT_TIME));
    }
  }
}

function filterNewConnections(allConnections, lastCheckTimestamp) {
  if (!lastCheckTimestamp) {
    return allConnections;
  }
  
  return allConnections.filter(conn => 
    conn.connectionTimestamp && conn.connectionTimestamp >= lastCheckTimestamp
  );
}

function createResult(totalConnections, newConnections, lastCheckTimestamp, currentTimestamp) {
  return {
    action: 'get_daily_linkedin_connections',
    result: {
      totalConnections: totalConnections,
      newConnections: newConnections,
      newConnectionsCount: newConnections.length,
      lastCheckTimestamp: lastCheckTimestamp,
      currentTimestamp: currentTimestamp
    },
    status: 'success'
  };
}

function parseConnectionDate(str) {
  if (!str) return null;
  const match = str.match(/Connected on (.+)/i);
  if (!match) return null;
  const dateStr = match[1].trim();
  try {
    const timestamp = new Date(dateStr).getTime();
    return isNaN(timestamp) ? null : timestamp;
  } catch (e) {
    return null;
  }
}

async function extractTotalConnections(page) {
  try {
    const headerElement = page.locator('h1').first();
    const exists = await headerElement.count();
    if (exists === 0) {
      return 0;
    }
    const text = await headerElement.innerText().catch(() => '');
    const match = text.match(/(\d+)\s+Connections?/i);
    return match ? parseInt(match[1]) : 0;
  } catch (error) {
    console.warn('[get_daily_linkedin_connections] Error extracting total connections:', error.message);
    return 0;
  }
}

async function extractCurrentConnections(page) {
  try {
    const connections = [];
    const allParagraphs = page.locator('p');
    const paragraphCount = await allParagraphs.count();
    
    for (let i = 0; i < paragraphCount; i++) {
      try {
        const p = allParagraphs.nth(i);
        const text = await p.innerText().catch(() => '');
        
        if (text.trim().startsWith('Connected on')) {
          const linkInfo = await p.evaluate((paragraph) => {
            let current = paragraph.parentElement;
            let depth = 0;
            while (current && depth < 5) {
              const link = current.querySelector('a[href*="/in/"]');
              if (link) {
                return link.getAttribute('href') || '';
              }
              current = current.parentElement;
              depth++;
            }
            return '';
          }).catch(() => '');
          
          if (linkInfo) {
            const usernameMatch = linkInfo.match(/\/in\/([^/?]+)/);
            if (usernameMatch) {
              const username = usernameMatch[1];
              const connectionDate = text.trim();
              const connectionTimestamp = parseConnectionDate(connectionDate);
              
              connections.push({
                username: username,
                connectionDate: connectionDate,
                connectionTimestamp: connectionTimestamp
              });
            }
          }
        }
      } catch (error) {
        continue;
      }
    }
    
    return connections;
  } catch (error) {
    console.warn('[get_daily_linkedin_connections] Error extracting connections:', error.message);
    return [];
  }
}

async function getScrollInfo(page) {
  try {
    const main = page.locator('main').first();
    const mainExists = await main.count();
    
    if (mainExists > 0) {
      try {
        const scrollTop = await main.evaluate(el => el.scrollTop).catch(() => 0);
        const scrollHeight = await main.evaluate(el => el.scrollHeight).catch(() => 0);
        const clientHeight = await main.evaluate(el => el.clientHeight).catch(() => 0);
        return { scrollTop, scrollHeight, clientHeight };
      } catch (error) {
      }
    }
    
    try {
      const scrollTop = await page.evaluate(() => window.pageYOffset || document.documentElement.scrollTop).catch(() => 0);
      const scrollHeight = await page.evaluate(() => document.documentElement.scrollHeight).catch(() => 0);
      const clientHeight = await page.evaluate(() => window.innerHeight).catch(() => 0);
      return { scrollTop, scrollHeight, clientHeight };
    } catch (error) {
      return { scrollTop: 0, scrollHeight: 0, clientHeight: 0 };
    }
  } catch (error) {
    console.warn('[get_daily_linkedin_connections] Error getting scroll info:', error.message);
    return { scrollTop: 0, scrollHeight: 0, clientHeight: 0 };
  }
}
