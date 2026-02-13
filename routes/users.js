import express from 'express';
import { logger } from '../helpers/logger.js';

/**
 * User Management Routes
 * 
 * Handles user profile management and switching between users.
 */

/**
 * Create user management routes
 * 
 * @param {object} cloudAuth - CloudAuth instance
 * @param {object} userManager - UserManager instance
 * @param {object} sessionStore - Session store instance
 * @returns {Router} Express router
 */
export function createUserRoutes(cloudAuth, userManager, sessionStore) {
  const router = express.Router();

  // Test route to verify the router is working
  router.get('/test', (req, res) => {
    res.json({ success: true, message: 'Users route is working' });
  });

  /**
   * Get all available users
   */
  router.get('/', async (req, res) => {
    try {
      await userManager.loadAvailableUsers();
      const users = userManager.getAvailableUsers();
      let currentUser = userManager.getCurrentUser();
      
      // If no current user is set but we have an authenticated session, use that
      if (!currentUser && req.session && req.session.user && req.session.user.email) {
        const sessionUser = req.session.user.email;
        if (users.includes(sessionUser)) {
          userManager.setCurrentUser(sessionUser);
          currentUser = sessionUser;
        }
      }
      
      res.json({
        success: true,
        users: users,
        currentUser: currentUser,
        switchEnabled: userManager.isUserSwitchEnabled()
      });
    } catch (error) {
      logger.error('[Users] Error getting users:', error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  /**
   * Switch to a specific user
   */
  router.post('/switch', async (req, res) => {
    try {
      const { userEmail } = req.body;
      
      if (!userEmail) {
        return res.status(400).json({ error: 'userEmail is required' });
      }

      // Verify user exists and has valid session
      const session = await userManager.getUserSession(userEmail);
      if (!session) {
        return res.status(404).json({ error: 'User not found or session invalid' });
      }

      const success = userManager.setCurrentUser(userEmail);
      if (success) {
        res.json({
          success: true,
          currentUser: userEmail,
          message: `Switched to user: ${userEmail}`
        });
      } else {
        res.status(400).json({ error: 'Failed to switch user' });
      }
    } catch (error) {
      logger.error('[Users] Error switching user:', error);
      res.status(500).json({ error: error.message });
    }
  });

  /**
   * Switch to next available user
   */
  router.post('/switch-next', async (req, res) => {
    try {
      const currentUser = userManager.getCurrentUser();
      const nextUser = userManager.switchToNextUser(currentUser);
      
      if (nextUser) {
        res.json({
          success: true,
          currentUser: nextUser,
          previousUser: currentUser,
          message: `Switched from ${currentUser || 'none'} to ${nextUser}`
        });
      } else {
        res.status(404).json({ error: 'No other users available to switch to' });
      }
    } catch (error) {
      logger.error('[Users] Error switching to next user:', error);
      res.status(500).json({ error: error.message });
    }
  });

  /**
   * Enable or disable user switching
   */
  router.post('/switch-enabled', async (req, res) => {
    try {
      const { enabled } = req.body;
      
      if (typeof enabled !== 'boolean') {
        return res.status(400).json({ error: 'enabled must be a boolean' });
      }

      userManager.setUserSwitchEnabled(enabled);
      
      res.json({
        success: true,
        switchEnabled: enabled,
        message: `User switching ${enabled ? 'enabled' : 'disabled'}`
      });
    } catch (error) {
      logger.error('[Users] Error updating switch enabled:', error);
      res.status(500).json({ error: error.message });
    }
  });

  /**
   * Get current active user
   */
  router.get('/current', (req, res) => {
    try {
      const currentUser = userManager.getCurrentUser();
      res.json({
        success: true,
        currentUser: currentUser
      });
    } catch (error) {
      logger.error('[Users] Error getting current user:', error);
      res.status(500).json({ error: error.message });
    }
  });

  /**
   * Refresh available users list
   */
  router.post('/refresh', async (req, res) => {
    try {
      await userManager.loadAvailableUsers();
      const users = userManager.getAvailableUsers();
      
      res.json({
        success: true,
        users: users,
        count: users.length,
        message: `Refreshed users list: ${users.length} users available`
      });
    } catch (error) {
      logger.error('[Users] Error refreshing users:', error);
      res.status(500).json({ error: error.message });
    }
  });

  return router;
}
