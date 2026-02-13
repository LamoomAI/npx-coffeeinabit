/**
 * Token Synchronization Helper
 * 
 * Handles synchronization of authentication tokens between sessions
 * and LinkedIn automation processes.
 */

/**
 * Sync tokens from session to LinkedInAutomation
 * Supports both legacy single instance and new multi-process state
 * 
 * @param {object} session - Express session object
 * @param {string|null} socketId - Optional socket ID for process-specific sync
 * @param {object} appState - AppState instance (optional, for multi-process)
 * @param {object} cloudAuth - CloudAuth instance
 * @param {object} linkedinAutomation - Legacy LinkedInAutomation instance (optional)
 */
export function syncTokensToAutomation(session, socketId, appState, cloudAuth, linkedinAutomation = null) {
  if (!session?.tokens || !session?.user) {
    return;
  }
  
  // If socketId provided, sync to specific process
  if (socketId && appState) {
    const process = appState.getProcess(socketId);
    if (process && process.automation && process.automation.isRunning) {
      const hadExpiredToken = process.automation._currentAccessToken && 
                              cloudAuth.isTokenExpired(process.automation._currentAccessToken);
      
      process.automation._currentAccessToken = session.tokens.idToken;
      process.automation._currentRefreshToken = session.tokens.refreshToken;
      
      if (hadExpiredToken) {
        console.log(`[TokenSync] Synced refreshed tokens to process ${socketId} for user:`, session.user.email);
      }
    }
  } else if (linkedinAutomation) {
    // Legacy: sync to single automation instance
    if (linkedinAutomation.isRunning && 
        linkedinAutomation._currentUserEmail === session.user.email) {
      const hadExpiredToken = linkedinAutomation._currentAccessToken && 
                              cloudAuth.isTokenExpired(linkedinAutomation._currentAccessToken);
      
      linkedinAutomation._currentAccessToken = session.tokens.idToken;
      linkedinAutomation._currentRefreshToken = session.tokens.refreshToken;
      
      if (hadExpiredToken) {
        console.log('[TokenSync] Synced refreshed tokens to LinkedInAutomation for user:', session.user.email);
      }
    }
  }
}

/**
 * Sync tokens to all processes for a specific user
 * 
 * @param {object} session - Express session object
 * @param {string} userEmail - User email address
 * @param {object} appState - AppState instance
 * @param {object} cloudAuth - CloudAuth instance
 * @param {object} linkedinAutomation - Legacy LinkedInAutomation instance (optional)
 */
export function syncTokensToAllUserProcesses(session, userEmail, appState, cloudAuth, linkedinAutomation = null) {
  if (!userEmail || !appState) {
    return;
  }

  const userProcesses = appState.getProcessesByUser(userEmail);
  userProcesses.forEach(process => {
    syncTokensToAutomation(session, process.socketId, appState, cloudAuth);
  });

  // Also sync to legacy instance if provided
  if (linkedinAutomation) {
    syncTokensToAutomation(session, null, null, cloudAuth, linkedinAutomation);
  }
}
