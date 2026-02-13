import fs from 'fs';
import path from 'path';

/**
 * Auto-Start Helper
 * 
 * Handles automatic startup of LinkedIn automation when the server starts
 * if there are existing authenticated sessions.
 */

/**
 * Attempt to automatically start automation if user is authenticated
 * Note: Auto-start uses legacy single instance for backward compatibility.
 * New implementations should wait for WebSocket connections.
 * 
 * @param {object} sessionStore - Express session store
 * @param {string} contextDir - Context directory path
 * @param {object} cloudAuth - CloudAuth instance
 * @param {object} linkedinAutomation - LinkedInAutomation instance
 */
export async function tryAutoStartAutomation(sessionStore, contextDir, cloudAuth, linkedinAutomation) {
  try {
    // First, try using sessionStore.all if available
    if (typeof sessionStore.all === 'function') {
      sessionStore.all(async (err, sessions) => {
        if (err) {
          console.log('[AutoStart] Could not retrieve sessions for auto-start:', err.message);
          // Fall through to file-based enumeration
          await tryFileBasedAutoStart(contextDir, cloudAuth, linkedinAutomation);
          return;
        }

        if (!sessions || Object.keys(sessions).length === 0) {
          console.log('[AutoStart] No existing sessions found, skipping auto-start');
          return;
        }

        // Try to find an authenticated session
        for (const sessionId in sessions) {
          const sessionData = sessions[sessionId];
          if (sessionData && sessionData.tokens && sessionData.tokens.idToken && sessionData.tokens.accessToken) {
            const success = await tryStartAutomationWithSession(sessionData, cloudAuth, linkedinAutomation);
            if (success) return; // Successfully started, exit function
          }
        }

        console.log('[AutoStart] No valid authenticated session found, skipping auto-start');
      });
    } else {
      // Fall back to file-based enumeration
      await tryFileBasedAutoStart(contextDir, cloudAuth, linkedinAutomation);
    }
  } catch (error) {
    console.error('[AutoStart] Error during auto-start check:', error.message);
  }
}

/**
 * Try to start automation by reading session files directly from the filesystem
 */
async function tryFileBasedAutoStart(contextDir, cloudAuth, linkedinAutomation) {
  try {
    // session-file-store may store sessions in a 'sessions' subdirectory or directly in contextDir
    let sessionsDir = path.join(contextDir, 'sessions');
    let sessionFiles = [];
    
    // First try the sessions subdirectory
    if (fs.existsSync(sessionsDir)) {
      sessionFiles = fs.readdirSync(sessionsDir)
        .filter(file => file.endsWith('.json'))
        .map(file => path.join(sessionsDir, file));
    }
    
    // If no files found in subdirectory, check the context directory directly
    if (sessionFiles.length === 0 && fs.existsSync(contextDir)) {
      const allFiles = fs.readdirSync(contextDir).filter(file => file.endsWith('.json'));
      // Filter out non-session files (like storage_state files)
      sessionFiles = allFiles
        .filter(file => {
          const filePath = path.join(contextDir, file);
          try {
            const content = fs.readFileSync(filePath, 'utf8');
            const data = JSON.parse(content);
            // Session files have tokens and cookie structure
            return data.tokens && data.cookie;
          } catch {
            return false;
          }
        })
        .map(file => path.join(contextDir, file));
    }
    
    if (sessionFiles.length === 0) {
      console.log('[AutoStart] No session files found, skipping auto-start');
      return;
    }

    console.log(`[AutoStart] Found ${sessionFiles.length} session file(s), checking for authenticated sessions...`);

    // Try each session file
    for (const sessionPath of sessionFiles) {
      try {
        const fileContent = fs.readFileSync(sessionPath, 'utf8');
        const sessionData = JSON.parse(fileContent);

        if (sessionData && sessionData.tokens && sessionData.tokens.idToken && sessionData.tokens.accessToken) {
          const success = await tryStartAutomationWithSession(sessionData, cloudAuth, linkedinAutomation);
          if (success) return; // Successfully started, exit function
        }
      } catch (error) {
        // Skip invalid session files
        continue;
      }
    }

    console.log('[AutoStart] No valid authenticated session found in session files, skipping auto-start');
  } catch (error) {
    console.log('[AutoStart] Error reading session files:', error.message);
    console.log('[AutoStart] Automation will start when clients connect via WebSocket');
  }
}

/**
 * Try to start automation with a session object
 * @param {object} sessionData - Session data object with tokens and user info
 * @param {object} cloudAuth - CloudAuth instance
 * @param {object} linkedinAutomation - LinkedInAutomation instance
 * @returns {Promise<boolean>} true if automation started successfully
 */
export async function tryStartAutomationWithSession(sessionData, cloudAuth, linkedinAutomation) {
  try {
    const newUserEmail = sessionData.user?.email || 'default_user';
    
    // Check if automation is already running
    if (linkedinAutomation.isRunning) {
      // If running for the same user, skip (already running)
      if (linkedinAutomation._currentUserEmail === newUserEmail) {
        console.log('[AutoStart] Automation is already running for this user, skipping auto-start');
        return false;
      }
      // If running for a different user, stop it first
      console.log(`[AutoStart] Automation running for different user (${linkedinAutomation._currentUserEmail}), stopping...`);
      try {
        await linkedinAutomation.stopAutomation();
      } catch (err) {
        console.error('[AutoStart] Error stopping previous automation:', err.message);
      }
    }

    // Create a session-like object that works with cloudAuth methods
    const sessionObj = {
      tokens: sessionData.tokens,
      user: sessionData.user
    };

    // Validate and refresh token if needed
    const tokenCheck = await cloudAuth.ensureValidToken(sessionObj);
    if (!tokenCheck.valid) {
      console.log('[AutoStart] Session token invalid, skipping auto-start');
      return false;
    }

    // Start automation with the authenticated session (legacy mode)
    // Note: This uses the single instance for backward compatibility
    // New implementations should wait for WebSocket connections
    console.log('[AutoStart] Auto-starting automation with authenticated session (legacy mode)...');
    linkedinAutomation._currentAccessToken = sessionObj.tokens.idToken;
    linkedinAutomation._currentRefreshToken = sessionObj.tokens.refreshToken;
    linkedinAutomation._currentUserEmail = sessionObj.user?.email || 'default_user';
    await linkedinAutomation.startAutomation(true); // Start in headless mode by default
    console.log('[AutoStart] ✅ Automation auto-started successfully (legacy mode)');
    return true;
  } catch (error) {
    console.error('[AutoStart] Error during auto-start:', error.message);
    return false;
  }
}
