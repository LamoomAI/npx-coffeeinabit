import { LinkedInAutomation } from '../linkedin_automation.js';

/**
 * Global Application State Manager
 * 
 * Manages state for multiple concurrent LinkedIn automation processes.
 * Each process is associated with a WebSocket connection (tab) and has its own
 * LinkedInAutomation instance, user session, and status.
 * 
 * Design Principles:
 * - Single Responsibility: Manages only state tracking
 * - Encapsulation: Private state with controlled access methods
 * - Scalability: Supports multiple concurrent processes
 * - Cleanup: Automatic cleanup on disconnect
 */
export class AppState {
  constructor() {
    // Private state: Map of socketId -> process state
    this._processes = new Map();
    
    // Dependencies for token re-sync (set externally)
    this._cloudAuth = null;
    this._sessionStore = null;
    
    // Statistics
    this._stats = {
      totalProcessesCreated: 0,
      totalProcessesDestroyed: 0,
      activeProcesses: 0
    };
  }

  /**
   * Set dependencies for token re-sync
   * @param {object} cloudAuth - CloudAuth instance
   * @param {object} sessionStore - Session store instance
   */
  setTokenResyncDependencies(cloudAuth, sessionStore) {
    this._cloudAuth = cloudAuth;
    this._sessionStore = sessionStore;
  }

  /**
   * Create a new automation process for a socket connection
   * @param {string} socketId - WebSocket connection ID
   * @param {object} session - Express session object
   * @param {Server} io - Socket.IO server instance
   * @returns {object} Process state object
   */
  createProcess(socketId, session, io) {
    if (this._processes.has(socketId)) {
      console.warn(`[AppState] Process already exists for socket ${socketId}`);
      return this._processes.get(socketId);
    }

    const automation = new LinkedInAutomation(io);
    
    // Set up token re-sync callback if dependencies are available
    if (this._cloudAuth && this._sessionStore) {
      const userEmail = session?.user?.email;
      automation.setTokenResyncCallback(async () => {
        try {
          if (!userEmail) {
            return null;
          }

          // Try to get tokens from session store for this user
          if (typeof this._sessionStore.all === 'function') {
            return new Promise((resolve) => {
              this._sessionStore.all((err, sessions) => {
                if (err || !sessions) {
                  resolve(null);
                  return;
                }

                // Find a session for this user
                for (const sessionId in sessions) {
                  const sess = sessions[sessionId];
                  if (sess && sess.user && sess.user.email === userEmail) {
                    // Ensure tokens are valid
                    this._cloudAuth.ensureValidToken(sess).then(result => {
                      if (result.valid && sess.tokens) {
                        resolve({
                          idToken: sess.tokens.idToken,
                          refreshToken: sess.tokens.refreshToken
                        });
                      } else {
                        resolve(null);
                      }
                    }).catch(() => resolve(null));
                    return;
                  }
                }
                resolve(null);
              });
            });
          }
        } catch (error) {
          console.error('[AppState] Error in token re-sync callback:', error.message);
          return null;
        }
        return null;
      });
    }

    const processState = {
      socketId,
      automation,
      session: {
        userId: session?.user?.email || null,
        sessionId: session?.id || null,
        authenticated: session?.tokens ? true : false
      },
      status: {
        phase: 'idle',
        isRunning: false,
        startedAt: null,
        lastActivityAt: new Date().toISOString()
      },
      metadata: {
        createdAt: new Date().toISOString(),
        userAgent: null,
        ipAddress: null
      }
    };

    this._processes.set(socketId, processState);
    this._stats.totalProcessesCreated++;
    this._stats.activeProcesses = this._processes.size;

    console.log(`[AppState] Created process for socket ${socketId} (total active: ${this._stats.activeProcesses})`);
    return processState;
  }

  /**
   * Get process state by socket ID
   * @param {string} socketId - WebSocket connection ID
   * @returns {object|null} Process state or null if not found
   */
  getProcess(socketId) {
    return this._processes.get(socketId) || null;
  }

  /**
   * Get all active processes
   * @returns {Array} Array of process state objects
   */
  getAllProcesses() {
    return Array.from(this._processes.values());
  }

  /**
   * Get processes by user email
   * @param {string} userEmail - User email address
   * @returns {Array} Array of process state objects for the user
   */
  getProcessesByUser(userEmail) {
    return this.getAllProcesses().filter(
      process => process.session.userId === userEmail
    );
  }

  /**
   * Update process status
   * @param {string} socketId - WebSocket connection ID
   * @param {object} updates - Status updates
   */
  updateProcessStatus(socketId, updates) {
    const process = this._processes.get(socketId);
    if (!process) {
      console.warn(`[AppState] Cannot update status - process not found for socket ${socketId}`);
      return;
    }

    Object.assign(process.status, updates);
    process.status.lastActivityAt = new Date().toISOString();
  }

  /**
   * Update process metadata
   * @param {string} socketId - WebSocket connection ID
   * @param {object} metadata - Metadata updates
   */
  updateProcessMetadata(socketId, metadata) {
    const process = this._processes.get(socketId);
    if (!process) {
      console.warn(`[AppState] Cannot update metadata - process not found for socket ${socketId}`);
      return;
    }

    Object.assign(process.metadata, metadata);
  }

  /**
   * Remove and cleanup a process
   * @param {string} socketId - WebSocket connection ID
   * @returns {boolean} True if process was removed, false if not found
   */
  async removeProcess(socketId) {
    const process = this._processes.get(socketId);
    if (!process) {
      return false;
    }

    // Cleanup automation if running
    if (process.automation && process.automation.isRunning) {
      try {
        console.log(`[AppState] Stopping automation for socket ${socketId} before cleanup`);
        await process.automation.stopAutomation();
      } catch (error) {
        console.error(`[AppState] Error stopping automation during cleanup:`, error.message);
      }
    }

    this._processes.delete(socketId);
    this._stats.totalProcessesDestroyed++;
    this._stats.activeProcesses = this._processes.size;

    console.log(`[AppState] Removed process for socket ${socketId} (total active: ${this._stats.activeProcesses})`);
    return true;
  }

  /**
   * Get application-wide statistics
   * @returns {object} Statistics object
   */
  getStats() {
    return {
      ...this._stats,
      activeProcesses: this._processes.size,
      processesByUser: this._getProcessesByUserCount()
    };
  }

  /**
   * Get count of processes per user
   * @private
   * @returns {object} Map of userEmail -> count
   */
  _getProcessesByUserCount() {
    const counts = {};
    this._processes.forEach(process => {
      const userId = process.session.userId || 'anonymous';
      counts[userId] = (counts[userId] || 0) + 1;
    });
    return counts;
  }

  /**
   * Get summary of all processes (for debugging/monitoring)
   * @returns {object} Summary object
   */
  getSummary() {
    const processes = this.getAllProcesses();
    return {
      total: processes.length,
      byStatus: processes.reduce((acc, p) => {
        const status = p.status.phase || 'unknown';
        acc[status] = (acc[status] || 0) + 1;
        return acc;
      }, {}),
      byUser: this._getProcessesByUserCount(),
      processes: processes.map(p => ({
        socketId: p.socketId,
        userId: p.session.userId,
        status: p.status.phase,
        isRunning: p.status.isRunning,
        startedAt: p.status.startedAt,
        createdAt: p.metadata.createdAt
      }))
    };
  }
}
