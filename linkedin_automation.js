import { chromium } from 'playwright';
import path from 'path';
import fs from 'fs';
import { getContextDirectory } from './tools/context_paths.js';
import { fileURLToPath } from 'url';
import { humanLikeType, readLinkedInCredentials } from './tools/human_typing.js';
import { CloudAuth } from './cloud_auth.js';
import { executeGetProfile } from './tools/get_profile.js';
import { executeLikePost } from './tools/like_post.js';
import { executeSendConnectionRequest } from './tools/send_connection_request.js';
import { executeSendMessages } from './tools/send_messages.js';
import { executeCommentPost } from './tools/comment_post.js';
import { executeGetMessages, closeAllConversationBubbles } from './tools/get_messages.js';
import { executeLinkedInSearch } from './tools/get_linkedin_search_results.js';
import { executeGetNewMessages } from './tools/get_new_messages.js';
import { executeGetLinkedInUpdates } from './tools/get_linkedin_updates.js';
import { executeGetNewEngagers } from './tools/get_new_engagers.js';
import { executeGetMessageThreads } from './tools/get_message_threads.js';
import { executeGetContentSearchPosts } from './tools/get_content_search_posts.js';
import { executeGetProfileUsername } from './tools/get_profile_username.js';
import { safeGoto, LinkedInAuthError } from './tools/navigation.js';
import { humanLikeAmbientMove, resetHumanMouseState } from './tools/human_mouse.js';
import { logger } from './helpers/logger.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export class LinkedInAutomation {
  constructor(io) {
    this.io = io;
    this.browser = null;
    this.context = null;
    this.page = null;
    this.isRunning = false;
    this.status = 'idle';
    this.currentUrl = '';
    this.title = '';
    this.screenshotInterval = null;
    this.actionPollingInterval = null;
    this.screenshotIntervalMs = 3000;
    this.actionPollingIntervalMs = 15000;
    this.currentAction = null;
    this.userEmail = null;
    this.isActionPollingActive = false;
    this.linkedInSessionDir = getContextDirectory();
    this.ambientMouseTimeout = null;
    this.cloudAuth = new CloudAuth();
    this._currentRefreshToken = null;
    this._currentAccessToken = null; // Track access token explicitly
    
    // Authentication failure tracking
    this.consecutiveAuthFailures = 0;
    this.maxAuthFailures = 3; // Stop polling after 3 consecutive failures
    this.authFailurePaused = false;
    this.lastAuthFailureTime = null;
    
    // Token re-sync callback (set externally if available)
    this.tokenResyncCallback = null;
    
    // Lifecycle phases
    this.PHASE_IDLE = 'idle';
    this.PHASE_INITIALIZING = 'initializing';
    this.PHASE_BROWSER_READY = 'browser_ready';
    this.PHASE_AUTHENTICATING = 'authenticating';
    this.PHASE_AUTHENTICATED = 'authenticated';
    this.PHASE_RUNNING = 'running';
    this.PHASE_STOPPING = 'stopping';
    this.PHASE_ERROR = 'error';
    
    this.currentPhase = this.PHASE_IDLE;
    this.authenticationPromise = null;
    this.authenticationResolve = null;
    this.authenticationReject = null;

    // Polling/backoff configuration
    this.pollIntervalMs = 2000; // starting interval (2s)
    this.pollBackoffFactor = 1.5; // multiply each time when no work found
    this.pollMaxMs = 5 * 60 * 1000; // 5 minutes max
  }

  randomBetween(min, max) {
    return min + Math.random() * (max - min);
  }

  async waitRandom(min = 350, max = 550) {
    const delay = this.randomBetween(min, max);
    await new Promise(resolve => setTimeout(resolve, delay));
    return delay;
  }

  transitionToPhase(newPhase) {
    const oldPhase = this.currentPhase;
    this.currentPhase = newPhase;
    logger.log(`[LinkedInAutomation] Phase transition: ${oldPhase} → ${newPhase}`);
    
    // Update status to match phase (for backward compatibility)
    if (newPhase === this.PHASE_RUNNING) {
      this.status = 'running';
    } else if (newPhase === this.PHASE_AUTHENTICATED) {
      this.status = 'linkedin_logged_in';
    } else if (newPhase === this.PHASE_AUTHENTICATING) {
      this.status = 'waiting_for_manual_login';
    } else if (newPhase === this.PHASE_BROWSER_READY) {
      this.status = 'browser_ready';
    } else if (newPhase === this.PHASE_STOPPING) {
      this.status = 'stopping';
    } else if (newPhase === this.PHASE_IDLE) {
      this.status = 'stopped';
    } else if (newPhase === this.PHASE_ERROR) {
      this.status = 'error';
    }
    
    this.emitStatus();
  }

  async waitForPhase(targetPhase, timeoutMs = 120000) {
    if (this.currentPhase === targetPhase) {
      return true;
    }
    
    logger.log(`[LinkedInAutomation] Waiting for phase: ${targetPhase} (current: ${this.currentPhase})`);
    
    const startTime = Date.now();
    while (Date.now() - startTime < timeoutMs) {
      if (this.currentPhase === targetPhase) {
        logger.log(`[LinkedInAutomation] Reached target phase: ${targetPhase}`);
        return true;
      }
      
      if (this.currentPhase === this.PHASE_ERROR || this.currentPhase === this.PHASE_IDLE) {
        logger.log(`[LinkedInAutomation] Phase wait interrupted by ${this.currentPhase}`);
        return false;
      }
      
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    
    logger.error(`[LinkedInAutomation] Timeout waiting for phase ${targetPhase}`);
    return false;
  }

  isInPhaseOrLater(...phases) {
    return phases.includes(this.currentPhase);
  }

  hasActiveBrowser() {
    const contextOpen = this.context && typeof this.context.isClosed === 'function' ? !this.context.isClosed() : Boolean(this.context);
    const pageOpen = this.page && typeof this.page.isClosed === 'function' ? !this.page.isClosed() : Boolean(this.page);
    return Boolean(this.browser && contextOpen && pageOpen);
  }

  ensureBrowserAvailable(context) {
    if (this.hasActiveBrowser()) {
      return true;
    }
    // Only call handleBrowserUnavailable if not already in that state
    if (this.status !== 'browser_unavailable') {
      this.handleBrowserUnavailable(context);
    }
    return false;
  }

  handleBrowserUnavailable(context) {
    // Only log and stop once - avoid spam when multiple intervals detect browser gone
    if (this.status === 'browser_unavailable') {
      return; // Already handled
    }
    logger.warn(`[LinkedInAutomation] Browser unavailable during ${context}. Stopping background activities...`);
    this.status = 'browser_unavailable';
    this.stopActionPolling();
    this.stopScreenshotCapture();
    this.stopAmbientMouseMovements();
    this.emitStatus();
  }

  getLinkedInSessionPath() {
    const sanitizedEmail = this.userEmail.replace(/[^a-zA-Z0-9]/g, '_');
    return path.join(this.linkedInSessionDir, `linkedin_auth_${sanitizedEmail}.json`);
  }

  async saveLinkedInSession() {
    logger.warn('[LinkedInAutomation] saveLinkedInSession is deprecated - using persistent context instead');
    try {
      if (!this.context || !this.page) {
        logger.error('[LinkedInAutomation] Cannot save session - no context or page');
        return false;
      }

      logger.log('[LinkedInAutomation] Saving LinkedIn session...');
      
      const cookies = await this.context.cookies();
      const localStorage = await this.page.evaluate(() => {
        const items = [];
        for (let i = 0; i < window.localStorage.length; i++) {
          const key = window.localStorage.key(i);
          items.push({
            name: key,
            value: window.localStorage.getItem(key)
          });
        }
        return items;
      });

      const sessionData = {
        cookies: cookies,
        origins: [
          {
            origin: 'https://www.linkedin.com',
            localStorage: localStorage
          }
        ]
      };

      if (!fs.existsSync(this.linkedInSessionDir)) {
        fs.mkdirSync(this.linkedInSessionDir, { recursive: true });
      }

      const sessionPath = this.getLinkedInSessionPath();
      fs.writeFileSync(sessionPath, JSON.stringify(sessionData, null, 2));
      
      logger.log('[LinkedInAutomation] LinkedIn session saved to:', sessionPath);
      return true;
    } catch (error) {
      logger.error('[LinkedInAutomation] Error saving LinkedIn session:', error);
      return false;
    }
  }

  async loadLinkedInSession() {
    logger.warn('[LinkedInAutomation] loadLinkedInSession is deprecated - using persistent context instead');
    try {
      const sessionPath = this.getLinkedInSessionPath();
      
      if (!fs.existsSync(sessionPath)) {
        logger.log('[LinkedInAutomation] No saved LinkedIn session found at:', sessionPath);
        return false;
      }

      logger.log('[LinkedInAutomation] Loading LinkedIn session from:', sessionPath);
      
      const sessionData = JSON.parse(fs.readFileSync(sessionPath, 'utf8'));
      
      if (!this.context) {
        logger.error('[LinkedInAutomation] Cannot load session - no context');
        return false;
      }

      if (sessionData.cookies && sessionData.cookies.length > 0) {
        await this.context.addCookies(sessionData.cookies);
        logger.log(`[LinkedInAutomation] Loaded ${sessionData.cookies.length} cookies`);
      }

      if (sessionData.origins && sessionData.origins.length > 0) {
        for (const origin of sessionData.origins) {
          if (origin.localStorage && origin.localStorage.length > 0) {
            logger.log(`[LinkedInAutomation] Restoring ${origin.localStorage.length} localStorage items for ${origin.origin}`);
          }
        }
      }

      logger.log('[LinkedInAutomation] LinkedIn session loaded successfully');
      return true;
    } catch (error) {
      logger.error('[LinkedInAutomation] Error loading LinkedIn session:', error);
      return false;
    }
  }

  async restoreLocalStorage() {
    logger.warn('[LinkedInAutomation] restoreLocalStorage is deprecated - using persistent context instead');
    try {
      const sessionPath = this.getLinkedInSessionPath();
      
      if (!fs.existsSync(sessionPath)) {
        return false;
      }

      const sessionData = JSON.parse(fs.readFileSync(sessionPath, 'utf8'));
      
      if (!this.page) {
        return false;
      }

      if (sessionData.origins && sessionData.origins.length > 0) {
        for (const origin of sessionData.origins) {
          if (origin.localStorage && origin.localStorage.length > 0) {
            await this.page.evaluate((items) => {
              for (const item of items) {
                try {
                  window.localStorage.setItem(item.name, item.value);
                } catch (e) {
                  logger.error('Error setting localStorage item:', e);
                }
              }
            }, origin.localStorage);
            logger.log(`[LinkedInAutomation] Restored ${origin.localStorage.length} localStorage items`);
          }
        }
      }

      return true;
    } catch (error) {
      logger.error('[LinkedInAutomation] Error restoring localStorage:', error);
      return false;
    }
  }

  async startAutomation(headless = true) {
    try {
      // Don't restart if already running or in authenticating phase (user trying to login)
      if (this.hasActiveBrowser() &&
          (this.currentPhase === this.PHASE_AUTHENTICATING ||
           this.currentPhase === this.PHASE_AUTHENTICATED ||
           this.currentPhase === this.PHASE_RUNNING)) {
        logger.log(`[LinkedInAutomation] Browser already active in phase ${this.currentPhase}, skipping restart`);
        return;
      }

      logger.log('[LinkedInAutomation] Starting automation...');

      // Reset authentication promise
      this.authenticationPromise = new Promise((resolve, reject) => {
        this.authenticationResolve = resolve;
        this.authenticationReject = reject;
      });
      
      this.transitionToPhase(this.PHASE_INITIALIZING);
      this.headless = headless;
      this.originalHeadless = headless;
      this.needsManualLogin = false;
      logger.log(`[LinkedInAutomation] Browser mode: ${headless ? 'headless' : 'visible'}`);

      this.userEmail = this._currentUserEmail || 'default_user';
      logger.log('[LinkedInAutomation] User email:', this.userEmail);

      logger.log('[LinkedInAutomation] Launching browser for login...');
      await this.launchBrowserAndLogin();
      
      // launchBrowserAndLogin now ensures we're at BROWSER_READY phase
      logger.log('[LinkedInAutomation] Browser launched, waiting for authentication...');
      
      // Wait for authentication to complete (resolves when checkAndVerifySession succeeds)
      const authSuccess = await Promise.race([
        this.authenticationPromise,
        new Promise((_, reject) => setTimeout(() => reject(new Error('Authentication timeout')), 300000)) // 5 min timeout
      ]);
      
      if (!authSuccess) {
        throw new Error('Authentication failed');
      }
      
      logger.log('[LinkedInAutomation] Authentication successful, starting background activities...');
      
      // Now we're authenticated, mark as running and start background activities
      this.isRunning = true;
      this.transitionToPhase(this.PHASE_RUNNING);
      
      // Safe to start background activities now
      this.setupPageListeners();
      this.startAmbientMouseMovements();
      this.startScreenshotCapture();
      
      logger.log('[LinkedInAutomation] Automation fully started and running');

    } catch (error) {
      logger.error('[LinkedInAutomation] Failed to start automation:', error);
      this.transitionToPhase(this.PHASE_ERROR);
      this.isRunning = false;
      throw error;
    }
  }

  setupPageListeners() {
    if (!this.page) return;

    this.page.on('load', () => {
      this.updatePageInfo();
    });

    this.page.on('framenavigated', (frame) => {
      if (!this.page) return;
      if (frame === this.page.mainFrame()) {
        this.updatePageInfo();
      }
    });

    this.page.on('pageerror', (error) => {
      logger.error('[Browser Error]', error.message);
    });
  }

  async updatePageInfo() {
    if (!this.page) return;

    try {
      this.currentUrl = this.page.url();
      this.title = await this.page.title();
      
      logger.log('[LinkedInAutomation] Page updated:', {
        url: this.currentUrl,
        title: this.title
      });

      this.emitPageUpdate();

    } catch (error) {
      logger.error('[LinkedInAutomation] Error updating page info:', error);
    }
  }

  async startLinkedInLogin() {
    try {
      if (this.originalHeadless && !this.needsManualLogin) {
        logger.log('[LinkedInAutomation] Manual login needed in headless mode. Switching to visible browser...');
        this.needsManualLogin = true;
        this.status = 'manual_login_needed';
        this.emitStatus();

        await this.closeBrowser();

        this.headless = false;
        await this.launchBrowserAndLogin();
        
        this.setupPageListeners();
        return;
      }

      logger.log('[LinkedInAutomation] Navigating to LinkedIn login page...');
      await safeGoto(this.page, 'https://www.linkedin.com/login', { 
        waitUntil: 'domcontentloaded',
        timeout: 60000
      });
      
      try {
        logger.log('[LinkedInAutomation] Loading credentials...');
        const credentials = await readLinkedInCredentials();

        await this.waitRandom(8000, 13000);
        
        logger.log('[LinkedInAutomation] Waiting for login form...');
        await this.page.waitForSelector('#username', { timeout: 10000 });
        
        logger.log('[LinkedInAutomation] Filling in email with human-like typing...');
        const emailInput = this.page.locator('#username');
        await humanLikeType(emailInput, credentials.email);
        
        logger.log('[LinkedInAutomation] Filling in password with human-like typing...');
        const passwordInput = this.page.locator('#password');
        await humanLikeType(passwordInput, credentials.password);
        
        logger.log('[LinkedInAutomation] Clicking sign in button...');
        await this.page.click('button[type="submit"]');
        
        this.status = 'waiting_for_captcha';
        this.emitStatus();
        logger.log('[LinkedInAutomation] Waiting for user to complete captcha/verification...');
      } catch (credError) {
        logger.log('[LinkedInAutomation] No credentials found or error loading credentials:', credError.message);
        logger.log('[LinkedInAutomation] Waiting for user to login manually...');
        this.status = 'waiting_for_manual_login';
        this.emitStatus();
      }

      const loginStartTime = Date.now();
      const loginTimeoutMs = 10 * 60 * 1000;

      const pollInterval = setInterval(async () => {
        try {
          // Only check if page exists, not isRunning (since isRunning is false during authentication)
          if (!this.page) {
            logger.log('[LinkedInAutomation] Login polling stopped - no page available');
            clearInterval(pollInterval);
            return;
          }

          if (Date.now() - loginStartTime > loginTimeoutMs) {
            logger.log('[LinkedInAutomation] LinkedIn login timed out after 10 minutes.');
            this.status = 'error';
            this.emitStatus();
            await this.stopAutomation();
            clearInterval(pollInterval);
            return;
          }

          await this.updatePageInfo();
          logger.log('[LinkedInAutomation] Login polling - checking URL:', this.currentUrl);

          if (this.currentUrl.includes('/feed')) {
            logger.log('[LinkedInAutomation] Login successful! Detected /feed/ URL');
            
            await this.waitRandom(1500, 3200);
            
            const secondCheck = this.page.url();
            if (secondCheck.includes('/feed')) {
              logger.log('[LinkedInAutomation] Second check confirmed - still on /feed/');

              logger.log('[LinkedInAutomation] Session will be persisted automatically by launchPersistentContext...');

              // Also save cookies explicitly for redundancy
              logger.log('[LinkedInAutomation] Saving cookies explicitly after successful login...');
              await this.saveLinkedInSession();

              this.status = 'linkedin_logged_in';
              this.emitStatus();
              
              if (this.originalHeadless && this.needsManualLogin) {
                logger.log('[LinkedInAutomation] Manual login completed. Waiting for session to persist...');
                clearInterval(pollInterval);

                await this.waitRandom(5000, 7000);
                
                logger.log('[LinkedInAutomation] Switching back to headless mode...');
                this.status = 'switching_to_headless';
                this.emitStatus();
                
                this.stopScreenshotCapture();
                
                await this.closeBrowser();
                
                this.headless = true;
                logger.log('[LinkedInAutomation] Relaunching browser in headless mode...');
                await this.launchBrowserAndLogin();
                
                this.setupPageListeners();
                this.startScreenshotCapture();
                
                this.status = 'linkedin_logged_in';
                this.emitStatus();
              }
              
              logger.log('[LinkedInAutomation] Starting action polling after successful login...');
              this.startActionPolling();
              
              // Transition to AUTHENTICATED phase and resolve promise
              this.transitionToPhase(this.PHASE_AUTHENTICATED);
              if (this.authenticationResolve) {
                this.authenticationResolve(true);
              }
              
              clearInterval(pollInterval);
            } else {
              logger.log('[LinkedInAutomation] Second check failed - not on /feed/ anymore, continuing to wait...');
            }
          }
        } catch (error) {
          logger.error('[LinkedInAutomation] Error during login polling:', error);
        }
      }, 2000); 

    } catch (error) {
      logger.error('[LinkedInAutomation] Failed to navigate to LinkedIn:', error);
      this.status = 'error';
      this.emitStatus();
      throw error;
    }
  }


  async closeBrowser() {
    try {
      logger.log('[LinkedInAutomation] Closing browser...');
      this.stopAmbientMouseMovements();

      if (this.page) {
        try {
          await this.page.close();
        } catch (e) {
          logger.warn('[LinkedInAutomation] Page already closed:', e.message);
        }
        this.page = null;
      }

      if (this.context) {
        // Persistent context auto-saves cookies to userDataPath on close.
        // No need to save a separate storage state file.
        try {
          await this.context.close();
          await this.waitRandom(3000, 5000);
        } catch (error) {
          logger.error('[LinkedInAutomation] Error closing context:', error.message);
        }
        this.context = null;
        this.browser = null;
      }

      // Clean up stale Chromium lock files from the user data directory.
      // If a previous Chromium process was killed (OOM, SIGTRAP, etc.), these
      // symlinks remain and prevent a new instance from launching.
      this._cleanupBrowserLockFiles();

      logger.log('[LinkedInAutomation] Browser closed successfully');
    } catch (error) {
      logger.error('[LinkedInAutomation] Error closing browser:', error);
    }
  }

  _cleanupBrowserLockFiles() {
    try {
      const sanitizedEmail = (this.userEmail || 'default_user').replace(/[^a-zA-Z0-9]/g, '_');
      const userDataPath = path.join(this.linkedInSessionDir, `linkedin_auth_${sanitizedEmail}`);
      const lockFiles = ['SingletonLock', 'SingletonSocket', 'SingletonCookie'];
      for (const lockFile of lockFiles) {
        const lockPath = path.join(userDataPath, lockFile);
        if (fs.existsSync(lockPath)) {
          fs.unlinkSync(lockPath);
          logger.log(`[LinkedInAutomation] Removed stale lock file: ${lockFile}`);
        }
      }
    } catch (error) {
      logger.warn('[LinkedInAutomation] Error cleaning up lock files:', error.message);
    }
  }

  async stopAutomation() {
    try {
      logger.log('[LinkedInAutomation] Stopping automation...');
      this.transitionToPhase(this.PHASE_STOPPING);
      this.isRunning = false;

      // Reject any pending authentication promises (defer so stop route can complete first)
      if (this.authenticationReject) {
        const reject = this.authenticationReject;
        this.authenticationResolve = null;
        this.authenticationReject = null;
        setImmediate(() => {
          try {
            reject(new Error('Automation stopped'));
          } catch (_) {
            // Consumer may have already settled; ignore
          }
        });
      }

      this.stopScreenshotCapture();
      this.stopActionPolling();
      this.stopAmbientMouseMovements();

      await this.closeBrowser();

      this.transitionToPhase(this.PHASE_IDLE);

    } catch (error) {
      logger.error('[LinkedInAutomation] Error stopping automation:', error);
      this.transitionToPhase(this.PHASE_ERROR);
    }
  }

  emitStatus() {
    if (this.io) {
      this.io.emit('automation_status', {
        status: this.status,
        isRunning: this.isRunning,
        timestamp: new Date().toISOString()
      });
    }
  }

  emitPageUpdate() {
    if (this.io) {
      this.io.emit('page_update', {
        url: this.currentUrl,
        title: this.title,
        timestamp: new Date().toISOString()
      });
    }
  }

  emitActionUpdate() {
    if (this.io) {
      this.io.emit('action_update', {
        currentAction: this.currentAction,
        timestamp: new Date().toISOString()
      });
    }
  }

  startScreenshotCapture() {
    if (!this.ensureBrowserAvailable('startScreenshotCapture')) {
      return;
    }
    logger.log('[LinkedInAutomation] Starting screenshot capture...');
    
    this.screenshotInterval = setInterval(async () => {
      await this.captureScreenshot();
    }, this.screenshotIntervalMs);
  }

  stopScreenshotCapture() {
    if (this.screenshotInterval) {
      clearInterval(this.screenshotInterval);
      this.screenshotInterval = null;
      logger.log('[LinkedInAutomation] Screenshot capture stopped');
    }
  }

  async captureScreenshot() {
    if (!this.ensureBrowserAvailable('captureScreenshot')) {
      return;
    }

    try {
      const screenshot = await this.page.screenshot({
        fullPage: false,
        type: 'png',
        timeout: 60000
      });

      const base64Screenshot = screenshot.toString('base64');
      
      this.io.emit('screenshot_update', {
        screenshot: base64Screenshot,
        url: this.currentUrl,
        title: this.title,
        timestamp: new Date().toISOString()
      });

    } catch (error) {
      logger.error('[LinkedInAutomation] Failed to capture screenshot:', error.message);
      if (typeof error.message === 'string' && error.message.includes('Target page, context or browser has been closed')) {
        this.handleBrowserUnavailable('captureScreenshot_error');
      }
    }
  }

  startActionPolling() {
    if (this.isActionPollingActive) {
      logger.log('[LinkedInAutomation] Action polling is already active, skipping...');
      return;
    }
    if (!this.ensureBrowserAvailable('startActionPolling')) {
      return;
    }
    logger.log('[LinkedInAutomation] Starting action polling with backoff (max 5 minutes)...');
    this.isActionPollingActive = true;

    // initialize a local current interval so we can grow it on each empty poll
    let currentInterval = this.pollIntervalMs;

    const pollWithBackoff = async () => {
      // Check if polling should continue
      if (!this.isActionPollingActive) {
        logger.log('[LinkedInAutomation] Action polling stopped, not scheduling next poll');
        return;
      }

      // Check if browser is still available before polling
      if (!this.hasActiveBrowser()) {
        logger.log('[LinkedInAutomation] Browser unavailable, stopping action polling loop');
        this.isActionPollingActive = false;
        return;
      }

      if (this.currentAction) {
        logger.log('[LinkedInAutomation] Action in progress, skipping polling...');
        logger.log('[LinkedInAutomation] Next poll in', Math.round(currentInterval / 1000), 'seconds');
        setTimeout(pollWithBackoff, currentInterval);
        return;
      }

      // pollForActions now returns true if actions were found and processed
      const foundActions = await this.pollForActions();

      // Re-check after potentially long-running action execution (which includes task polling)
      if (!this.isActionPollingActive || !this.hasActiveBrowser()) {
        logger.log('[LinkedInAutomation] Polling stopped or browser closed during action, not scheduling next poll');
        this.isActionPollingActive = false;
        return;
      }

      if (foundActions) {
        // reset backoff when we processed work
        currentInterval = this.pollIntervalMs;
      } else {
        // increase interval (backoff) with slight jitter, cap to pollMaxMs
        const jitter = Math.floor(Math.random() * 2000);
        currentInterval = Math.min(this.pollMaxMs, Math.floor(currentInterval * this.pollBackoffFactor) + jitter);
      }

      logger.log('[LinkedInAutomation] Next poll in', Math.round(currentInterval / 1000), 'seconds');
      setTimeout(pollWithBackoff, currentInterval);
    };

    pollWithBackoff();
  }

  stopActionPolling() {
    if (!this.isActionPollingActive) {
      return; // Already stopped
    }
    logger.log('[LinkedInAutomation] Action polling stopped');
    this.isActionPollingActive = false;
  }

  async pollForActions() {
    if (!this.ensureBrowserAvailable('pollForActions')) {
      return;
    }

    // Check if polling is paused due to auth failures
    if (this.authFailurePaused) {
      logger.log('[LinkedInAutomation] Polling paused due to authentication failures. Attempting recovery...');
      
      // Try to re-sync tokens and recover
      const idToken = await this.getAccessToken();
      if (idToken && !this.cloudAuth.isTokenExpired(idToken)) {
        logger.log('[LinkedInAutomation] Authentication recovered, resuming polling');
        this.authFailurePaused = false;
        this.consecutiveAuthFailures = 0;
        // Continue with normal polling below
      } else {
        logger.log('[LinkedInAutomation] Still unable to authenticate, skipping poll');
        
        // Emit event to notify UI
        if (this.io) {
          this.io.emit('automation:auth-failure', {
            message: 'Authentication failed. Please re-authenticate.',
            paused: true,
            consecutiveFailures: this.consecutiveAuthFailures,
            lastFailureTime: this.lastAuthFailureTime
          });
        }
        
        return false;
      }
    }

    try {
      logger.log('[LinkedInAutomation] Polling for actions from backend...');
      
      const idToken = await this.getAccessToken();
      if (!idToken) {
        logger.error('[LinkedInAutomation] No id_token available for authentication');
        this.handleAuthFailure('No token available');
        return false;
      }
      
      logger.log('[LinkedInAutomation] Using id_token for authentication:', idToken.substring(0, 20) + '...');
      
      const response = await fetch('https://api.coffeeinabit.com/app/actions', {
        headers: {
          'Authorization': `Bearer ${idToken}`,
          'Content-Type': 'application/json'
        }
      });

      if (response.ok) {
        const responseData = await response.json();
        logger.log('[LinkedInAutomation] Full response from backend:', JSON.stringify(responseData, null, 2));
        
        const actions = responseData.actions || [];
        logger.log('[LinkedInAutomation] Received actions from backend:', actions.length, 'actions');

        if (actions.length > 0) {
          logger.log('[LinkedInAutomation] Processing actions:', actions.map(a => `${a.action} (${a.action_id})`).join(', '));
          for (const action of actions) {
            await this.executeAction(action);
          }
          // Reset failure counter on successful request
          this.consecutiveAuthFailures = 0;
          this.authFailurePaused = false;
          // Indicate there was work
          return true;
        } else {
          logger.log('[LinkedInAutomation] No actions to execute, continuing to poll...');
          // Reset failure counter on successful request (even with no actions)
          this.consecutiveAuthFailures = 0;
          this.authFailurePaused = false;
          return false;
        }
      } else if (response.status === 401) {
        // Handle 401 Unauthorized specifically
        const errorText = await response.text();
        let errorMessage;
        try {
          const errorJson = JSON.parse(errorText);
          errorMessage = errorJson.message || 'Unauthorized';
        } catch {
          errorMessage = errorText || 'Unauthorized';
        }
        
        logger.error('[LinkedInAutomation] Authentication failed (401 Unauthorized):', errorMessage);
        
        // Clear current token since it's invalid
        this._currentAccessToken = null;
        
        // Try to re-sync tokens one more time
        logger.log('[LinkedInAutomation] Attempting token re-sync after 401 error...');
        const resynced = await this.attemptTokenResync();
        
        if (!resynced) {
          this.handleAuthFailure(`401 Unauthorized: ${errorMessage}`);
        } else {
          // If re-sync worked, try to refresh the token
          if (this.cloudAuth.isTokenExpired(this._currentAccessToken)) {
            const refreshResult = await this.cloudAuth.refreshTokens(this._currentRefreshToken);
            if (!refreshResult.success) {
              this.handleAuthFailure(`401 Unauthorized: Token re-sync succeeded but refresh failed`);
            } else {
              this._currentAccessToken = refreshResult.tokens.idToken;
              if (refreshResult.tokens.refreshToken) {
                this._currentRefreshToken = refreshResult.tokens.refreshToken;
              }
              logger.log('[LinkedInAutomation] Token re-sync and refresh succeeded after 401, resetting failure counter');
              this.consecutiveAuthFailures = 0;
              this.authFailurePaused = false;
            }
          } else {
            logger.log('[LinkedInAutomation] Token re-sync succeeded after 401, resetting failure counter');
            this.consecutiveAuthFailures = 0;
            this.authFailurePaused = false;
          }
        }
        
        return false;
      } else {
        logger.error('[LinkedInAutomation] Failed to fetch actions. Status:', response.status, response.statusText);
        const errorText = await response.text();
        logger.error('[LinkedInAutomation] Error response:', errorText);
        // Non-auth errors don't count as auth failures
        return false;
      }
    } catch (error) {
      logger.error('[LinkedInAutomation] Error polling for actions:', error.message);
      logger.error('[LinkedInAutomation] Full error:', error);
      
      // Check if error is auth-related
      if (error.message.includes('401') || error.message.includes('Unauthorized') || error.message.includes('token')) {
        this.handleAuthFailure(`Network error: ${error.message}`);
      }
      
      return false;
    }
  }

  /**
   * Handle authentication failure - track consecutive failures and pause polling if threshold reached
   * @param {string} reason - Reason for the auth failure
   */
  handleAuthFailure(reason) {
    this.consecutiveAuthFailures++;
    this.lastAuthFailureTime = new Date().toISOString();
    
    logger.warn(`[LinkedInAutomation] Authentication failure #${this.consecutiveAuthFailures}: ${reason}`);
    
    if (this.consecutiveAuthFailures >= this.maxAuthFailures) {
      if (!this.authFailurePaused) {
        this.authFailurePaused = true;
        logger.error(`[LinkedInAutomation] ⚠️  STOPPING polling after ${this.consecutiveAuthFailures} consecutive authentication failures`);
        logger.error('[LinkedInAutomation] Polling will resume when authentication is restored.');
        logger.error('[LinkedInAutomation] Please re-authenticate or check your session.');
        
        // Emit event to notify UI
        if (this.io) {
          this.io.emit('automation:auth-failure', {
            message: `Authentication failed after ${this.consecutiveAuthFailures} attempts. Polling paused.`,
            paused: true,
            consecutiveFailures: this.consecutiveAuthFailures,
            lastFailureTime: this.lastAuthFailureTime,
            reason: reason
          });
        }
      }
    } else {
      logger.warn(`[LinkedInAutomation] Will pause polling after ${this.maxAuthFailures - this.consecutiveAuthFailures} more failures`);
    }
  }

  async executeAction(action) {
    const actionLogs = [];
    const originalConsoleLog = console.log;
    const originalConsoleError = console.error;
    const originalConsoleWarn = console.warn;
    
    const captureLog = (level, args) => {
      const timestamp = new Date().toISOString();
      const message = args.map(arg => {
        if (typeof arg === 'string') return arg;
        if (arg instanceof Error) return `${arg.message}\n${arg.stack}`;
        try {
          return JSON.stringify(arg);
        } catch {
          return String(arg);
        }
      }).join(' ');
      actionLogs.push({ timestamp, level, message });
    };
    
    console.log = (...args) => {
      captureLog('log', args);
      originalConsoleLog.apply(console, args);
    };
    
    console.error = (...args) => {
      captureLog('error', args);
      originalConsoleError.apply(console, args);
    };
    
    console.warn = (...args) => {
      captureLog('warn', args);
      originalConsoleWarn.apply(console, args);
    };
    await closeAllConversationBubbles(this.page);
    
    try {
      logger.log('[LinkedInAutomation] Starting execution of action:', action.action, 'ID:', action.action_id);
      logger.log('[LinkedInAutomation] Action parameters:', JSON.stringify(action.parameters, null, 2));
      this.currentAction = action;
      this.status = 'executing_action';
      this.emitActionUpdate();
      this.emitStatus();
      
      let result = null;

      // Normalize: if no username in parameters, use linkedin_profile_id from action
      if (!action.parameters?.username && action.linkedin_profile_id) {
        action.parameters = action.parameters || {};
        action.parameters.username = action.linkedin_profile_id;
        logger.log('[LinkedInAutomation] Set username from linkedin_profile_id:', action.linkedin_profile_id);
      }

      // add esc to close any modals that might interfere
      await this.page.keyboard.press('Escape');
      await this.waitRandom(100, 2000);

      switch (action.action) {
        case 'get_profile':
          logger.log('[LinkedInAutomation] Executing get_profile action...');
          result = await executeGetProfile(this.page, action);
          break;
        case 'like_post':
          logger.log('[LinkedInAutomation] Executing like_post action...');
          result = await executeLikePost(this.page, action);
          break;
        case 'send_connection_request':
          logger.log('[LinkedInAutomation] Executing send_connection_request action...');
          result = await executeSendConnectionRequest(this.page, action);
          break;
        case 'send_messages':
          logger.log('[LinkedInAutomation] Executing send_messages action...');
          result = await executeSendMessages(this.page, action);
          break;
        case 'comment_post':
          logger.log('[LinkedInAutomation] Executing comment_post action...');
          result = await executeCommentPost(this.page, action);
          break;
        case 'get_messages':
          logger.log('[LinkedInAutomation] Executing get_messages action...');
          result = await executeGetMessages(this.page, action);
          break;
        case 'get_linkedin_search_results':
          logger.log('[LinkedInAutomation] Executing get_linkedin_search_results action...');
          result = await executeLinkedInSearch(this.page, action);
          break;  
        case 'get_new_messages':
          logger.log('[LinkedInAutomation] Executing get_new_messages action...');
          result = await executeGetNewMessages(this.page, action, await this.getAccessToken());
          break;
        case 'get_linkedin_updates':
          logger.log('[LinkedInAutomation] Executing get_linkedin_updates action...');
          result = await executeGetLinkedInUpdates(this.page, action, await this.getAccessToken());
          break;
        case 'get_new_engagers':
          logger.log('[LinkedInAutomation] Executing get_new_engagers action...');
          result = await executeGetNewEngagers(this.page, action);
          break;
        case 'get_message_threads':
          logger.log('[LinkedInAutomation] Executing get_message_threads action...');
          result = await executeGetMessageThreads(this.page, action);
          break;
        case 'get_content_search_posts':
          logger.log('[LinkedInAutomation] Executing get_content_search_posts action...');
          result = await executeGetContentSearchPosts(this.page, action);
          break;
        case 'get_profile_username':
          logger.log('[LinkedInAutomation] Executing get_profile_username action...');
          result = await executeGetProfileUsername(this.page, action);
          break;
        default:
          logger.log('[LinkedInAutomation] Unknown action type:', action.action);
          result = { error: `Unknown action type: ${action.action}` };
      }
      logger.log(`[LinkedInAutomation] ${action.action}: ${action.action_id} result: ${JSON.stringify(result)}`);
      
      if (result && typeof result === 'object') {
        result.action_logs = actionLogs;
      } else {
        result = { ...result, action_logs: actionLogs };
      }
      
      await this.reportActionResult(action.action_id, result, action);
      logger.log('[LinkedInAutomation] Action completed successfully:', action.action);
      
    } catch (error) {
      logger.error('[LinkedInAutomation] Error executing action:', action.action, 'Error:', error.message);
      logger.error('[LinkedInAutomation] Error stack:', error.stack);

      if (error instanceof LinkedInAuthError) {
        logger.error('[LinkedInAutomation] LinkedIn session expired, resetting to authenticating phase');
        this.transitionToPhase(this.PHASE_AUTHENTICATING);
      }

      const errorResult = {
        error: error.message,
        error_stack: error.stack,
        action_logs: actionLogs
      };
      await this.reportActionResult(action.action_id, errorResult, action);
    } finally {
      console.log = originalConsoleLog;
      console.error = originalConsoleError;
      console.warn = originalConsoleWarn;
      
      this.currentAction = null;
      this.emitActionUpdate();
    }
  }


  async reportActionResult(actionId, result, action) {
    try {
      logger.log(`[LinkedInAutomation] Reporting action result for ID: ${actionId}`);
      
      const idToken = await this.getAccessToken();
      if (!idToken) {
        logger.error('[LinkedInAutomation] No id_token available for reporting result');
        return;
      }
      
      const response = await fetch('https://api.coffeeinabit.com/app/actions', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${idToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          action_id: actionId,
          result: result
        })
      });
      
      if (response.ok) {
        const responseData = await response.json();
        logger.log(`[LinkedInAutomation] Successfully reported action ${action.action} result. Response:`, responseData);
        
        const { task_id, status } = responseData;
        if (task_id) {
          logger.log('[LinkedInAutomation] Received task_id:', task_id);
          await this.pollForTaskResults(task_id, action);
        } else {
          logger.log('[LinkedInAutomation] No task_id received from backend response');
        }
      } else {
        logger.error('[LinkedInAutomation] Failed to report action result. Status:', response.status);
        const errorText = await response.text();
        logger.error('[LinkedInAutomation] Error response:', errorText);
      }
    } catch (error) {
      logger.error('[LinkedInAutomation] Error reporting action result:', error);
    }
  }

  async pollForTaskResults(taskId, action, maxWaitTime = 4 * 60 * 1000) {
    const startTime = Date.now();
    logger.log(`[LinkedInAutomation] Starting to poll for task results: ${taskId} for action: ${action?.action ?? 'unknown'}, id: ${action?.action_id ?? 'unknown'}`);
    
    this.status = 'waiting_for_backend_analysis';
    this.emitStatus();

    while (Date.now() - startTime < maxWaitTime) {
      try {
        const idToken = await this.getAccessToken();
        if (!idToken) {
          logger.error('[LinkedInAutomation] No id_token available for polling');
          return;
        }

        const response = await fetch(`https://api.coffeeinabit.com/app/task-results/${taskId}`, {
          headers: {
            'Authorization': `Bearer ${idToken}`
          }
        });

        if (response.ok) {
          const { result, status } = await response.json();
          
          if (status === 'completed' && result) {
            logger.log(`[LinkedInAutomation] Task ${taskId} completed, processing results: `, JSON.stringify(result, null, 2));
            this.status = 'processing_followup_actions';
            this.emitStatus();
            await this.processTaskResults(result, action);
            this.status = 'idle';
            this.emitStatus();
            return;
          } else if (status === 'processing') {
            logger.log(`[LinkedInAutomation] Task ${taskId} still processing...`);
          } else {
            logger.log(`[LinkedInAutomation] Task ${taskId} status: ${status}: ${JSON.stringify(result)}`);
          }
        } else if (response.status === 404) {
          logger.log(`[LinkedInAutomation] Task ${taskId} not found yet, continuing to poll...`);
        } else {
          logger.error(`[LinkedInAutomation] Error polling task ${taskId}: ${response.status}`);
        }

        await this.waitRandom(12000, 20000);
      } catch (error) {
        if (error.message && error.message.includes('404')) {
          logger.log(`[LinkedInAutomation] Task ${taskId} not found yet, continuing to poll...`);
        } else {
          logger.error(`[LinkedInAutomation] Error polling task ${taskId}:`, error.message);
        }
        
        await this.waitRandom(12000, 20000);
      }
    }

    logger.log(`[LinkedInAutomation] Timeout reached for task ${taskId} after ${maxWaitTime / 1000} seconds`);
    this.status = 'idle';
    this.emitStatus();
  }

  async processTaskResults(taskResult, oldAction) {
    try {
      logger.log('[LinkedInAutomation] Processing task results:', JSON.stringify(taskResult, null, 2));
      const { new_actions, status, scheduled_actions_count } = taskResult;

      logger.log(`[LinkedInAutomation] Processing task results - Status: ${status}, scheduled_actions_count: ${scheduled_actions_count || 0}, new_actions: ${new_actions ? new_actions.length : 0}`);

      if (new_actions && new_actions.length > 0) {
        logger.log(`[LinkedInAutomation] Received ${new_actions.length} new actions from backend`);
        const now = Date.now();
        const readyActions = [];
        for (const action of new_actions) {
          const executionTime = action.execution_datetime_fmt || action.execution_datetime;
          if (executionTime) {
            const parsedExecution = new Date(executionTime);
            // if (!Number.isNaN(parsedExecution.getTime()) && parsedExecution.getTime() > now) {
            //   logger.log(`[LinkedInAutomation] Action ${action.action_id} scheduled for future at ${executionTime}, skipping for now`);
            //   continue;
            // }
          }
          readyActions.push(action);
        }
        if (readyActions.length > 0) {
          for (const action of readyActions) {
            logger.log(`[LinkedInAutomation] Queueing action: ${action.action} (${action.action_id})`);
            await this.executeAction(action);
          }
          return;
        }
        logger.log('[LinkedInAutomation] All new actions are scheduled for future execution, skipping for now');
        return;
      }

      if (scheduled_actions_count && scheduled_actions_count > 0) {
        logger.log(`[LinkedInAutomation] ${scheduled_actions_count} actions scheduled by backend, waiting for polling to pick them up`);
        return;
      }

      logger.log('[LinkedInAutomation] No new actions received from task analysis');
    } catch (error) {
      logger.error('[LinkedInAutomation] Error processing task results:', error.message);
    }
  }

  /**
   * Set a callback function to re-sync tokens from external source (e.g., session store)
   * @param {Function} callback - Function that returns Promise<{idToken, refreshToken}> or null
   */
  setTokenResyncCallback(callback) {
    this.tokenResyncCallback = callback;
  }

  /**
   * Attempt to re-sync tokens from external source (session, etc.)
   * @returns {Promise<boolean>} true if tokens were successfully re-synced
   */
  async attemptTokenResync() {
    if (!this.tokenResyncCallback) {
      return false;
    }

    try {
      const tokens = await this.tokenResyncCallback();
      if (tokens && tokens.idToken && tokens.refreshToken) {
        logger.log('[LinkedInAutomation] Tokens re-synced from external source');
        this._currentAccessToken = tokens.idToken;
        this._currentRefreshToken = tokens.refreshToken;
        
        // If tokens are expired, try to refresh them
        if (this.cloudAuth.isTokenExpired(this._currentAccessToken)) {
          logger.log('[LinkedInAutomation] Re-synced tokens are expired, attempting refresh...');
          const result = await this.cloudAuth.refreshTokens(this._currentRefreshToken);
          if (result.success) {
            this._currentAccessToken = result.tokens.idToken;
            if (result.tokens.refreshToken) {
              this._currentRefreshToken = result.tokens.refreshToken;
            }
          } else {
            logger.error('[LinkedInAutomation] Failed to refresh re-synced tokens:', result.error);
            return false;
          }
        }
        
        return true;
      }
    } catch (error) {
      logger.error('[LinkedInAutomation] Error during token re-sync:', error.message);
    }
    
    return false;
  }

  async getAccessToken() {
    // First, try to get current token
    if (!this._currentAccessToken) {
      logger.log('[LinkedInAutomation] No access token available, attempting re-sync...');
      const resynced = await this.attemptTokenResync();
      if (!resynced) {
        logger.error('[LinkedInAutomation] No access token available and re-sync failed');
        return null;
      }
      // Token was re-synced, continue to validation below
    }

    // Check if token is expired or expiring soon (within 5 minutes)
    if (this.cloudAuth.isTokenExpired(this._currentAccessToken)) {
      logger.log('[LinkedInAutomation] Token expired or expiring soon, attempting refresh...');
      
      // Check if refresh token is available
      if (!this._currentRefreshToken) {
        logger.log('[LinkedInAutomation] No refresh token available, attempting re-sync...');
        const resynced = await this.attemptTokenResync();
        if (!resynced || !this._currentRefreshToken) {
          logger.error('[LinkedInAutomation] No refresh token available and re-sync failed');
          return null;
        }
      }

      // Attempt to refresh the token
      try {
        const result = await this.cloudAuth.refreshTokens(this._currentRefreshToken);
        
        if (result.success) {
          logger.log('[LinkedInAutomation] Token refreshed successfully');
          this._currentAccessToken = result.tokens.idToken;
          // Update refresh token if a new one was provided
          if (result.tokens.refreshToken) {
            this._currentRefreshToken = result.tokens.refreshToken;
          }
          // Reset failure counter on successful refresh
          this.consecutiveAuthFailures = 0;
          this.authFailurePaused = false;
          return this._currentAccessToken;
        } else {
          logger.error('[LinkedInAutomation] Token refresh failed:', result.error);
          
          // Try one more time to re-sync before giving up
          logger.log('[LinkedInAutomation] Attempting token re-sync after refresh failure...');
          const resynced = await this.attemptTokenResync();
          if (resynced && !this.cloudAuth.isTokenExpired(this._currentAccessToken)) {
            logger.log('[LinkedInAutomation] Token re-synced successfully after refresh failure');
            this.consecutiveAuthFailures = 0;
            this.authFailurePaused = false;
            return this._currentAccessToken;
          }
          
          return null;
        }
      } catch (error) {
        logger.error('[LinkedInAutomation] Error during token refresh:', error.message);
        
        // Try re-sync one more time
        const resynced = await this.attemptTokenResync();
        if (resynced && !this.cloudAuth.isTokenExpired(this._currentAccessToken)) {
          logger.log('[LinkedInAutomation] Token re-synced successfully after refresh error');
          this.consecutiveAuthFailures = 0;
          this.authFailurePaused = false;
          return this._currentAccessToken;
        }
        
        return null;
      }
    }

    // Token is valid, reset failure counter
    if (this.consecutiveAuthFailures > 0) {
      logger.log('[LinkedInAutomation] Authentication recovered, resetting failure counter');
      this.consecutiveAuthFailures = 0;
      this.authFailurePaused = false;
    }

    return this._currentAccessToken;
  }

  getStorageStatePath() {
    const sanitizedEmail = this.userEmail?.replace(/[^a-zA-Z0-9]/g, '_') || 'default_user';
    return path.join(this.linkedInSessionDir, `storage_state_${sanitizedEmail}.json`);
  }

  async clearCookies() {
    const email = this._currentUserEmail || this.userEmail || 'default_user';
    const sanitizedEmail = email.replace(/[^a-zA-Z0-9]/g, '_');
    const userDataPath = path.join(this.linkedInSessionDir, `linkedin_auth_${sanitizedEmail}`);
    const storageStatePath = this.getStorageStatePath();

    // Stop automation if running
    if (this.isRunning) {
      logger.log('[LinkedInAutomation] Stopping automation before clearing cookies...');
      await this.stopAutomation();
    }

    // Delete the persistent context user data directory
    if (fs.existsSync(userDataPath)) {
      fs.rmSync(userDataPath, { recursive: true, force: true });
      logger.log(`[LinkedInAutomation] Deleted user data directory: ${userDataPath}`);
    }

    // Delete the storage state file if it exists
    if (fs.existsSync(storageStatePath)) {
      fs.unlinkSync(storageStatePath);
      logger.log(`[LinkedInAutomation] Deleted storage state file: ${storageStatePath}`);
    }

    logger.log(`[LinkedInAutomation] All cookies cleared for ${email}`);
  }

  async launchBrowserAndLogin() {
    logger.log('[LinkedInAutomation] Launching Chromium with persistent context for LinkedIn login...');
    
    // Close any existing browser BEFORE updating userEmail (so cookies save to correct user's file)
    if (this.context || this.browser) {
      logger.log(`[LinkedInAutomation] Existing browser detected for user ${this.userEmail}, closing before re-launch...`);
      await this.closeBrowser();  // Uses old this.userEmail for storage path
    }
    
    // Now safe to update userEmail to the new user
    const previousUserEmail = this.userEmail;
    this.userEmail = this._currentUserEmail || 'default_user';
    if (previousUserEmail && previousUserEmail !== this.userEmail && previousUserEmail !== 'default_user') {
      logger.log(`[LinkedInAutomation] User switched: ${previousUserEmail} -> ${this.userEmail}`);
    }
    const sanitizedEmail = this.userEmail.replace(/[^a-zA-Z0-9]/g, '_');
    const userDataPath = path.join(this.linkedInSessionDir, `linkedin_auth_${sanitizedEmail}`);

    logger.log('[LinkedInAutomation] User data path:', userDataPath);

    if (!fs.existsSync(userDataPath)) {
      fs.mkdirSync(userDataPath, { recursive: true });
      logger.log('[LinkedInAutomation] Created user data directory:', userDataPath);
    }

    // Clean up stale lock files before launching (from previous crashes/OOM kills)
    this._cleanupBrowserLockFiles();

    const launchOptions = {
      headless: this.headless || false,
      viewport: (this.headless || false) ? { width: 1920, height: 1080 } : null,
      ignoreHTTPSErrors: true,
      args: [
        '--disable-blink-features=AutomationControlled',
        '--disable-dev-shm-usage',
        '--no-sandbox',
        '--disable-setuid-sandbox'
      ]
    };

    this.context = await chromium.launchPersistentContext(userDataPath, launchOptions);

    logger.log('[LinkedInAutomation] Persistent context launched successfully');

    this.browser = this.context;
    
    await this.enablePerformanceMode();
    await this.preparePrimaryPage();
    
    // Persistent context already manages its own cookies via userDataPath.
    // Do NOT load extra cookies from storage state file — it causes mixing/conflicts.

    const cookiesAfterLaunch = await this.context.cookies();
    logger.log(`[LinkedInAutomation] Total ${cookiesAfterLaunch.length} cookies in persistent context`);

    // If persistent context has no/few cookies, try loading from JSON backup
    if (cookiesAfterLaunch.length < 5) {
      logger.log('[LinkedInAutomation] Persistent context has few/no cookies, attempting to load from JSON backup...');
      const loaded = await this.loadLinkedInSession();
      if (loaded) {
        const cookiesAfterLoad = await this.context.cookies();
        logger.log(`[LinkedInAutomation] Loaded cookies from JSON backup, now have ${cookiesAfterLoad.length} cookies`);
      } else {
        logger.log('[LinkedInAutomation] No JSON backup found or failed to load');
      }
    }

    // await this.installCursorHighlight();

    logger.log('[LinkedInAutomation] Checking if user is already authenticated...');
    
    const isAuthenticated = await this.checkAndVerifySession();
    
    if (!isAuthenticated) {
      logger.log('[LinkedInAutomation] Not authenticated, starting fresh login...');
      await this.startLinkedInLogin();
    }
  }

  async preparePrimaryPage() {
    if (!this.context) {
      this.page = null;
      return;
    }

    const pages = this.context.pages();
    if (pages.length > 0) {
      this.page = pages[0];
      const extras = pages.slice(1);
      for (const extra of extras) {
        try {
          await extra.close();
        } catch (error) {
          logger.warn('[LinkedInAutomation] Failed to close extra page:', error.message);
        }
      }
    } else {
      this.page = await this.context.newPage();
    }

    try {
      await this.page.bringToFront();
    } catch (error) {
      logger.warn('[LinkedInAutomation] Failed to bring page to front:', error.message);
    }

    resetHumanMouseState();
    
    // Transition to BROWSER_READY phase
    this.transitionToPhase(this.PHASE_BROWSER_READY);
  }

  async updateBrowserVisibility(keepBrowser) {
    if (!this.browser || !this.isRunning) {
      logger.log('[LinkedInAutomation] Browser not running, cannot update visibility');
      return;
    }

    try {
      const newHeadless = !keepBrowser;
      
      if (this.headless === newHeadless) {
        logger.log('[LinkedInAutomation] Browser visibility already matches setting');
        return;
      }

      logger.log(`[LinkedInAutomation] Updating browser visibility: ${keepBrowser ? 'visible' : 'headless'}`);
      
      const currentUrl = this.page.url();
      const currentTitle = await this.page.title();
      const sanitizedEmail = this.userEmail.replace(/[^a-zA-Z0-9]/g, '_');
      const userDataPath = path.join(this.linkedInSessionDir, `linkedin_auth_${sanitizedEmail}`);

      // Persistent context auto-saves cookies to userDataPath on close.
      await this.context.close();
      await this.waitRandom(3000, 5000);

      this.headless = newHeadless;

      const launchOptions = {
        headless: this.headless,
        viewport: null,
        ignoreHTTPSErrors: true,
        args: [
          '--disable-blink-features=AutomationControlled',
          '--disable-dev-shm-usage',
          '--no-sandbox',
          '--disable-setuid-sandbox'
        ]
      };

      this.context = await chromium.launchPersistentContext(userDataPath, launchOptions);

      this.browser = this.context;

      await this.enablePerformanceMode();
      await this.preparePrimaryPage();
      // await this.installCursorHighlight();
      
      await safeGoto(this.page, currentUrl, { 
        waitUntil: 'domcontentloaded',
        timeout: 30000
      });

      this.setupPageListeners();
      this.startAmbientMouseMovements();
      
      logger.log('[LinkedInAutomation] Browser visibility updated successfully');
      
      this.io.emit('automation_status', { 
        status: 'running',
        message: `Browser is now ${keepBrowser ? 'visible' : 'running in headless mode'}`
      });
      
    } catch (error) {
      logger.error('[LinkedInAutomation] Failed to update browser visibility:', error);
      throw error;
    }
  }

  async checkAndVerifySession() {
    try {
      this.transitionToPhase(this.PHASE_AUTHENTICATING);
      
      logger.log('[LinkedInAutomation] Navigating to LinkedIn feed to verify persistent session...');
      await safeGoto(this.page, 'https://www.linkedin.com/feed/', { 
        waitUntil: 'domcontentloaded',
        timeout: 30000
      });

      await this.waitRandom(2200, 4200);

      let verifyAttempts = 0;
      const maxVerifyAttempts = 3;

      while (verifyAttempts < maxVerifyAttempts) {
        await this.updatePageInfo();
        logger.log(`[LinkedInAutomation] Verification attempt ${verifyAttempts + 1}/${maxVerifyAttempts}, URL: ${this.currentUrl}`);

        if (this.currentUrl.includes('/feed')) {
          logger.log('[LinkedInAutomation] Session verified! Already logged in via persistent context.');
          this.transitionToPhase(this.PHASE_AUTHENTICATED);
          
          logger.log('[LinkedInAutomation] Starting action polling...');
          this.startActionPolling();
          
          // Resolve authentication promise to allow startAutomation to proceed
          if (this.authenticationResolve) {
            this.authenticationResolve(true);
          }
          
          return true;
        }

        await this.waitRandom(2000, 3600);
        verifyAttempts++;
      }

      logger.log('[LinkedInAutomation] Session verification failed - redirected to login.');
      return false;
    } catch (error) {
      logger.error('[LinkedInAutomation] Error verifying session:', error);
      logger.log('[LinkedInAutomation] Session check failed, will need fresh login.');
      return false;
    }
  }

  async enablePerformanceMode() {
    if (!this.context) return;
    
    logger.log('[LinkedInAutomation] Setting increased timeouts for better reliability...');
    this.context.setDefaultNavigationTimeout(90000);
    this.context.setDefaultTimeout(60000);
  }


  startAmbientMouseMovements() {
    if (this.ambientMouseTimeout) {
      return;
    }
    if (!this.ensureBrowserAvailable('startAmbientMouseMovements')) {
      return;
    }

    const scheduleMove = async () => {
      if (!this.ensureBrowserAvailable('ambientMouseMovement') || !this.isRunning) {
        this.ambientMouseTimeout = null;
        return;
      }

      try {
        await humanLikeAmbientMove(this.page);
      } catch (error) {
        logger.warn('[LinkedInAutomation] Ambient mouse move failed:', error.message);
        if (typeof error.message === 'string' && error.message.includes('Target page, context or browser has been closed')) {
          this.handleBrowserUnavailable('ambientMouseMovement_error');
        }
      }

      const nextDelay = Math.floor(Math.random() * 7000) + 6000;
      this.ambientMouseTimeout = setTimeout(scheduleMove, nextDelay);
    };

    const initialDelay = Math.floor(Math.random() * 4000) + 3000;
    this.ambientMouseTimeout = setTimeout(scheduleMove, initialDelay);
  }

  stopAmbientMouseMovements() {
    if (this.ambientMouseTimeout) {
      clearTimeout(this.ambientMouseTimeout);
      this.ambientMouseTimeout = null;
    }
  }

  async installCursorHighlight() {
    if (!this.page) return;

    const script = `
      (() => {
        if (window.__ciabCursorHighlightInstalled) return;
        window.__ciabCursorHighlightInstalled = true;

        const ensureHighlight = () => {
          if (document.querySelector('.ciab-cursor-highlight')) return;

          const existingStyle = document.getElementById('ciab-cursor-style');
          if (!existingStyle) {
            const style = document.createElement('style');
            style.id = 'ciab-cursor-style';
            style.textContent = '.ciab-cursor-highlight{position:fixed;width:30px;height:30px;border:2px solid rgba(255,40,40,0.85);background:radial-gradient(rgba(255,0,0,0.35),rgba(255,30,30,0));border-radius:50%;pointer-events:none;transform:translate(-50%,-50%);transition:transform 0.06s ease-out,opacity 0.18s;z-index:2147483647;mix-blend-mode:normal;box-shadow:0 0 12px rgba(255,0,0,0.6);}';
            document.head.appendChild(style);
          }

          const existingCursor = document.querySelector('.ciab-cursor-highlight');
          const cursor = existingCursor || document.createElement('div');
          cursor.className = 'ciab-cursor-highlight';
          cursor.style.opacity = '0';
          if (!existingCursor) {
            document.body.appendChild(cursor);
          }

          let lastMove = performance.now();

          const updatePosition = (event) => {
            cursor.style.opacity = '1';
            cursor.style.transform = 'translate(' + event.clientX + 'px,' + event.clientY + 'px)';
            lastMove = performance.now();
          };

          document.addEventListener('mousemove', updatePosition, { passive: true });

          const fadeLoop = () => {
            if (performance.now() - lastMove > 1800) {
              cursor.style.opacity = '0';
            }
            requestAnimationFrame(fadeLoop);
          };
          fadeLoop();
        };

        if (document.readyState === 'complete' || document.readyState === 'interactive') {
          ensureHighlight();
        } else {
          document.addEventListener('DOMContentLoaded', ensureHighlight, { once: true });
        }
      })();
    `;

    await this.page.addInitScript(script);
    await this.page.evaluate(script).catch(() => {});
  }

  getStatus() {
    return {
      status: this.status,
      isRunning: this.isRunning,
      currentUrl: this.currentUrl,
      title: this.title,
      timestamp: new Date().toISOString()
    };
  }
}