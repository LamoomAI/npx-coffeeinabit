import express from 'express';
import { logger } from '../helpers/logger.js';

/**
 * Automation Routes
 * 
 * Handles automation control endpoints including start, stop, status, and settings.
 */

/**
 * Create automation routes
 * 
 * @param {object} cloudAuth - CloudAuth instance
 * @param {object} appState - AppState instance
 * @param {object} linkedinAutomation - Legacy LinkedInAutomation instance
 * @param {Server} io - Socket.IO server instance
 * @returns {Router} Express router
 */
export function createAutomationRoutes(cloudAuth, appState, linkedinAutomation, io) {
  const router = express.Router();

  router.post('/start', async (req, res) => {
    if (!cloudAuth.isAuthenticated(req.session)) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    try {
      const { headless = false, socketId = null } = req.body;
      
      // If socketId provided, use process-specific automation
      // Otherwise, use legacy single instance (for backward compatibility)
      let automation;
      let processSocketId = socketId;
      
      if (socketId) {
        let process = appState.getProcess(socketId);
        if (!process) {
          // Create process if it doesn't exist
          process = appState.createProcess(socketId, req.session, io);
        }
        automation = process.automation;
        processSocketId = socketId;
      } else {
        // Legacy: use single automation instance
        automation = linkedinAutomation;
        logger.warn('[Automation] Starting automation without socketId - using legacy single instance');
        
        // If automation is running for a different user, stop it first
        const newUserEmail = req.session.user.email;
        if (automation.isRunning && automation._currentUserEmail && automation._currentUserEmail !== newUserEmail) {
          logger.log(`[Automation] Different user detected (was: ${automation._currentUserEmail}, now: ${newUserEmail}). Stopping old automation...`);
          try {
            await automation.stopAutomation();
          } catch (err) {
            logger.warn('[Automation] Error stopping previous user automation:', err.message);
          }
        }
      }
      
      // Bind automation to the currently logged-in user: browser context and cookies
      // are keyed by this user's email (persistent context and storage state paths).
      automation._currentAccessToken = req.session.tokens.idToken;
      automation._currentRefreshToken = req.session.tokens.refreshToken;
      automation._currentUserEmail = req.session.user.email;
      
      await automation.startAutomation(headless);
      
      // Update process status
      if (processSocketId) {
        appState.updateProcessStatus(processSocketId, {
          phase: automation.currentPhase || 'running',
          isRunning: automation.isRunning,
          startedAt: new Date().toISOString()
        });
      }
      
      res.json({ 
        success: true, 
        message: 'Automation started',
        socketId: processSocketId,
        processId: processSocketId
      });
    } catch (error) {
      logger.error('[Automation] Failed to start automation:', error);
      res.status(500).json({ error: error.message });
    }
  });

  router.post('/stop', async (req, res) => {
    if (!cloudAuth.isAuthenticated(req.session)) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    try {
      const { socketId = null } = req.body;
      
      // If socketId provided, stop specific process
      // Otherwise, stop legacy single instance (only if it belongs to this user)
      let automation;
      
      if (socketId) {
        const process = appState.getProcess(socketId);
        if (!process) {
          return res.status(404).json({ error: 'Process not found' });
        }
        automation = process.automation;
        
        await automation.stopAutomation();
        
        // Update process status
        appState.updateProcessStatus(socketId, {
          phase: 'idle',
          isRunning: false
        });
      } else {
        // Legacy: stop single automation instance only for the user who started it
        automation = linkedinAutomation;
        const currentUserEmail = req.session.user?.email;
        if (automation._currentUserEmail && automation._currentUserEmail !== currentUserEmail) {
          return res.status(403).json({
            error: 'Automation was started by another user. Only that user can stop it.'
          });
        }
        await automation.stopAutomation();
      }
      
      res.json({ success: true, message: 'Automation stopped' });
    } catch (error) {
      logger.error('[Automation] Failed to stop automation:', error);
      res.status(500).json({ error: error.message });
    }
  });

  router.get('/status', (req, res) => {
    const { socketId = null } = req.query;
    
    // If socketId provided, get status for specific process
    // Otherwise, return legacy single instance status + global summary
    if (socketId) {
      const process = appState.getProcess(socketId);
      if (!process) {
        return res.status(404).json({ error: 'Process not found' });
      }
      
      const status = process.automation.getStatus();
      res.json({
        ...status,
        socketId: process.socketId,
        userId: process.session.userId,
        metadata: process.metadata
      });
    } else {
      // Legacy: return single instance status + global state summary
      const legacyStatus = linkedinAutomation.getStatus();
      res.json({
        ...legacyStatus,
        globalState: appState.getSummary(),
        stats: appState.getStats()
      });
    }
  });

  router.post('/settings', async (req, res) => {
    if (!cloudAuth.isAuthenticated(req.session)) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    try {
      const { keepBrowser, socketId = null } = req.body;
      
      if (typeof keepBrowser !== 'boolean') {
        return res.status(400).json({ error: 'keepBrowser must be a boolean' });
      }

      // If socketId provided, update specific process
      // Otherwise, update legacy single instance
      let automation;
      
      if (socketId) {
        const process = appState.getProcess(socketId);
        if (!process) {
          return res.status(404).json({ error: 'Process not found' });
        }
        automation = process.automation;
      } else {
        // Legacy: update single automation instance
        automation = linkedinAutomation;
      }

      await automation.updateBrowserVisibility(keepBrowser);
      res.json({ success: true, message: 'Browser visibility setting updated' });
    } catch (error) {
      logger.error('[Automation] Failed to update browser settings:', error);
      res.status(500).json({ error: error.message });
    }
  });

  router.post('/clear-cookies', async (req, res) => {
    if (!cloudAuth.isAuthenticated(req.session)) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    try {
      const { socketId = null } = req.body;
      let automation;

      if (socketId) {
        const process = appState.getProcess(socketId);
        if (!process) {
          return res.status(404).json({ error: 'Process not found' });
        }
        automation = process.automation;
      } else {
        automation = linkedinAutomation;
      }

      await automation.clearCookies();
      res.json({ success: true, message: 'All cookies and browser data cleared. You will need to log in again.' });
    } catch (error) {
      logger.error('[Automation] Failed to clear cookies:', error);
      res.status(500).json({ error: error.message });
    }
  });

  return router;
}

/**
 * Create state routes
 * 
 * @param {object} cloudAuth - CloudAuth instance
 * @param {object} appState - AppState instance
 * @returns {Router} Express router
 */
export function createStateRoutes(cloudAuth, appState) {
  const router = express.Router();

  router.get('/', (req, res) => {
    if (!cloudAuth.isAuthenticated(req.session)) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    
    res.json({
      summary: appState.getSummary(),
      stats: appState.getStats()
    });
  });

  return router;
}
