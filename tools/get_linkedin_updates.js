import { executeGetDailyLinkedInConnections } from './get_daily_linkedin_connections.js';
import { executeGetNewMessages } from './get_new_messages.js';

export async function executeGetLinkedInUpdates(page, action, accessToken) {
  try {
    console.log('[GetLinkedInUpdates] Starting unified updates check...');
    
    const lastChecked = action.parameters?.last_checked || 0;
    
    // console.log('[GetLinkedInUpdates] Fetching new messages...');
    // let messagesResult;
    // try {
    //   const messagesTimeoutMs = 5 * 60 * 1000;
    //   const timeoutPromise = new Promise((_, reject) =>
    //     setTimeout(() => reject(new Error('GetNewMessages timeout')), messagesTimeoutMs)
    //   );
    //   messagesResult = await Promise.race([
    //     executeGetNewMessages(page, action, accessToken),
    //     timeoutPromise
    //   ]);
    // } catch (e) {
    //   console.error('[GetLinkedInUpdates] get_new_messages failed or timed out:', e.message);
      
    // }
    // const messagesResult = await executeGetNewMessages(page, action, accessToken);
    const messagesResult = {
      newMessagesCount: 0,
      messages: []
    };
    
    console.log('[GetLinkedInUpdates] Fetching new connections...');
    const connectionsAction = {
      action: 'get_daily_linkedin_connections',
      parameters: {
        last_check_timestamp: lastChecked
      }
    };
    const connectionsResult = await executeGetDailyLinkedInConnections(page, connectionsAction);
    
    console.log('[GetLinkedInUpdates] Connections result:', JSON.stringify(connectionsResult, null, 2));
    console.log('[GetLinkedInUpdates] Messages result:', JSON.stringify(messagesResult, null, 2));
    
    const results = {
      newConnections: connectionsResult.result?.newConnections || [],
      newConnectionsCount: connectionsResult.result?.newConnectionsCount || 0,
      totalConnections: connectionsResult.result?.totalConnections || 0,
      newMessages: messagesResult.messages || []
    };

    console.log('[GetLinkedInUpdates] Unified results:', {
      newConnectionsCount: results.newConnectionsCount,
      newConnectionsArray: results.newConnections.length,
      totalConnections: results.totalConnections,
      newMessagesCount: results.newMessages.length
    });

    return {
      action: 'get_linkedin_updates',
      result: results,
      status: 'success'
    };
  } catch (error) {
    console.error('[GetLinkedInUpdates] Error:', error.message);
    throw error;
  }
}
