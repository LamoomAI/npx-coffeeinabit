import { syncTokensToAllUserProcesses } from '../helpers/token_sync.js';

/**
 * Authentication Middleware
 * 
 * Handles token validation and refresh for authenticated requests.
 */

/**
 * Middleware to automatically refresh tokens if expired
 * and sync them to all user processes
 * 
 * @param {object} cloudAuth - CloudAuth instance
 * @param {object} appState - AppState instance
 * @param {object} linkedinAutomation - Legacy LinkedInAutomation instance (optional)
 * @returns {Function} Express middleware function
 */
export function createAutoRefreshTokenMiddleware(cloudAuth, appState, linkedinAutomation = null) {
  return async (req, res, next) => {
    if (cloudAuth.isAuthenticated(req.session)) {
      const tokenWasExpired = req.session.tokens?.idToken && 
                              cloudAuth.isTokenExpired(req.session.tokens.idToken);
      
      const tokenCheck = await cloudAuth.ensureValidToken(req.session);
      if (!tokenCheck.valid) {
        console.log('[AuthMiddleware] Token validation failed:', tokenCheck.error);
        cloudAuth.clearSession(req.session);
      } else if (tokenWasExpired) {
        // Tokens were refreshed, sync to all processes for this user
        const userEmail = req.session.user?.email;
        if (userEmail) {
          syncTokensToAllUserProcesses(req.session, userEmail, appState, cloudAuth, linkedinAutomation);
        }
      }
    }
    next();
  };
}
