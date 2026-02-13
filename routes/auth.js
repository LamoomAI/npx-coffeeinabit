import express from 'express';
import { syncTokensToAllUserProcesses } from '../helpers/token_sync.js';
import { tryStartAutomationWithSession } from '../helpers/auto_start.js';
import { logger } from '../helpers/logger.js';

/**
 * Authentication Routes
 * 
 * Handles authentication endpoints including login, callback, logout, and token refresh.
 */

/**
 * Create authentication routes
 * 
 * @param {object} cloudAuth - CloudAuth instance
 * @param {number} port - Server port number
 * @param {object} appState - AppState instance
 * @param {object} linkedinAutomation - Legacy LinkedInAutomation instance (optional)
 * @returns {Router} Express router
 */
export function createAuthRoutes(cloudAuth, port, appState, linkedinAutomation = null) {
  const router = express.Router();

  router.get('/status', (req, res) => {
    res.json(cloudAuth.getAuthStatus(req.session));
  });

  router.get('/login', async (req, res) => {
    const redirectUri = `http://localhost:${port}/auth/callback`;
    const result = await cloudAuth.getLoginUrl(redirectUri);
    
    if (result.success) {
      logger.log('[Auth] Redirecting to login URL:', result.loginUrl);
      res.redirect(result.loginUrl);
    } else {
      logger.error('[Auth] Failed to get login URL:', result.error);
      res.redirect('/?error=' + encodeURIComponent('Failed to get login URL: ' + result.error));
    }
  });

  router.get('/callback', async (req, res) => {
    const { code } = req.query;
    const redirectUri = `http://localhost:${port}/auth/callback`;
    
    if (!code) {
      logger.error('[Auth] No authorization code received');
      return res.redirect('/?error=no_code');
    }
    
    const result = await cloudAuth.exchangeCodeForTokens(code, redirectUri);
    
    if (result.success) {
      cloudAuth.storeTokensInSession(req.session, result.tokens, result.user);
      
      // Auto-start automation after successful authentication
      if (linkedinAutomation) {
        const sessionData = {
          tokens: result.tokens,
          user: result.user
        };
        // Start automation asynchronously (don't block the redirect)
        tryStartAutomationWithSession(sessionData, cloudAuth, linkedinAutomation).catch(err => {
          logger.error('[Auth] Auto-start automation failed after login:', err.message);
        });
      }
      
      res.redirect('/dashboard?login=success');
    } else {
      logger.error('[Auth] Token exchange failed:', result.error);
      res.redirect('/login?error=' + encodeURIComponent(result.error));
    }
  });

  router.post('/refresh', async (req, res) => {
    if (!req.session.tokens?.refreshToken) {
      return res.status(401).json({ error: 'No refresh token available' });
    }
    
    const result = await cloudAuth.refreshTokens(req.session.tokens.refreshToken);
    
    if (result.success) {
      cloudAuth.storeTokensInSession(req.session, result.tokens, result.user);
      logger.log('[Auth] Token refreshed successfully');
      
      // Sync tokens to all processes for this user
      const userEmail = req.session.user?.email;
      if (userEmail) {
        syncTokensToAllUserProcesses(req.session, userEmail, appState, cloudAuth, linkedinAutomation);
      }
      
      res.json({ success: true });
    } else {
      logger.error('[Auth] Token refresh failed:', result.error);
      res.status(401).json({ error: result.error });
    }
  });

  router.post('/logout', async (req, res) => {
    const userEmail = req.session.user?.email;
    logger.log('[Auth] Logout requested for user:', userEmail);
    
    // Stop automation if it's running for this user (legacy singleton)
    if (linkedinAutomation) {
      if (!linkedinAutomation._currentUserEmail || linkedinAutomation._currentUserEmail === userEmail) {
        // Stop automation if running
        if (linkedinAutomation.isRunning) {
          logger.log('[Auth] Stopping automation on logout for user:', userEmail);
          try {
            await linkedinAutomation.stopAutomation();
          } catch (err) {
            logger.warn('[Auth] Error stopping automation on logout:', err.message);
          }
        }
        
        // Clear JWT tokens from automation instance
        logger.log('[Auth] Clearing JWT tokens from automation instance');
        linkedinAutomation._currentAccessToken = null;
        linkedinAutomation._currentRefreshToken = null;
        linkedinAutomation._currentUserEmail = null;
      }
    }
    
    // Clear session tokens and user data
    cloudAuth.clearSession(req.session);
    
    // Destroy the session completely
    req.session.destroy((err) => {
      if (err) {
        logger.error('[Auth] Error during logout:', err);
        return res.status(500).json({ error: 'Logout failed' });
      }
      logger.log('[Auth] User logged out successfully, session destroyed');
      res.json({ success: true });
    });
  });

  return router;
}
