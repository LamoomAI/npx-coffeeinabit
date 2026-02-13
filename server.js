#!/usr/bin/env node
import express from 'express';
import session from 'express-session';
import FileStore from 'session-file-store';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { createServer } from 'http';
import { Server } from 'socket.io';

import { CloudAuth } from './cloud_auth.js';
import { LinkedInAutomation } from './linkedin_automation.js';
import { getContextDirectory } from './tools/context_paths.js';
import { AppState } from './state/app_state.js';
import { createAutoRefreshTokenMiddleware } from './middleware/auth.js';
import { createAuthRoutes } from './routes/auth.js';
import { createAutomationRoutes, createStateRoutes } from './routes/automation.js';
import { setupSocketHandlers } from './socket/handlers.js';
import { tryAutoStartAutomation } from './helpers/auto_start.js';
import { checkAndUpdateVersion } from './helpers/version_check.js';
import { logger } from './helpers/logger.js';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Initialize Express app and HTTP server
const app = express();
const server = createServer(app);
const io = new Server(server);
const PORT = process.env.PORT || 323;

// Initialize core services
const cloudAuth = new CloudAuth();
const appState = new AppState();

// Legacy single automation instance (for backward compatibility during migration)
// TODO: Remove after full migration to multi-process state
const linkedinAutomation = new LinkedInAutomation(io);

// Set up token re-sync callback for legacy automation instance
// This allows the automation to re-sync tokens from the session store when they expire
linkedinAutomation.setTokenResyncCallback(async () => {
  try {
    // Try to get tokens from session store for the user
    if (!linkedinAutomation._currentUserEmail) {
      return null;
    }

    // Get all sessions and find one for this user
    if (typeof sessionStore.all === 'function') {
      return new Promise((resolve) => {
        sessionStore.all((err, sessions) => {
          if (err || !sessions) {
            resolve(null);
            return;
          }

          // Find a session for this user
          for (const sessionId in sessions) {
            const session = sessions[sessionId];
            if (session && session.user && session.user.email === linkedinAutomation._currentUserEmail) {
              // Ensure tokens are valid
              cloudAuth.ensureValidToken(session).then(result => {
                if (result.valid && session.tokens) {
                  resolve({
                    idToken: session.tokens.idToken,
                    refreshToken: session.tokens.refreshToken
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
    logger.error('[Server] Error in token re-sync callback:', error.message);
    return null;
  }
  return null;
});

// Initialize session store
const FileStoreSession = FileStore(session);
const contextDir = getContextDirectory();
const sessionStore = new FileStoreSession({
  path: contextDir,
  ttl: 30 * 24 * 60 * 60,
  retries: 0
});

// Configure Express middleware
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

app.use(session({
  store: sessionStore,
  secret: cloudAuth.sessionSecret,
  resave: false,
  saveUninitialized: false,
  cookie: {
    secure: false,
    httpOnly: true,
    maxAge: 30 * 24 * 60 * 60 * 1000
  }
}));

// Apply authentication middleware
app.use(createAutoRefreshTokenMiddleware(cloudAuth, appState, linkedinAutomation));

// Basic routes
app.get('/', (req, res) => {
  if (cloudAuth.isAuthenticated(req.session)) {
    res.sendFile(path.join(__dirname, 'public', 'dashboard.html'));
  } else {
    res.sendFile(path.join(__dirname, 'public', 'login.html'));
  }
});

app.get('/login', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'login.html'));
});

app.get('/dashboard', (req, res) => {
  if (cloudAuth.isAuthenticated(req.session)) {
    res.sendFile(path.join(__dirname, 'public', 'dashboard.html'));
  } else {
    res.redirect('/login');
  }
});

// API routes
app.use('/auth', createAuthRoutes(cloudAuth, PORT, appState, linkedinAutomation));
app.use('/api/automation', createAutomationRoutes(cloudAuth, appState, linkedinAutomation, io));
app.use('/api/state', createStateRoutes(cloudAuth, appState));

// Set up token re-sync dependencies for AppState
appState.setTokenResyncDependencies(cloudAuth, sessionStore);

// Setup WebSocket handlers
setupSocketHandlers(io, appState);

// Start server
server.listen(PORT, async () => {
  logger.log('');
  logger.log(` Server running: http://localhost:${PORT}`);
  logger.log(' Press Ctrl+C to stop');
  logger.log('');
  
  // Check for updates on startup (non-blocking)
  checkAndUpdateVersion('coffeeinabit', true).catch(err => {
    logger.error('[Server] Version check failed:', err.message);
  });
  
  // Wait a bit for everything to initialize, then try to auto-start automation
  setTimeout(() => {
    tryAutoStartAutomation(sessionStore, contextDir, cloudAuth, linkedinAutomation);
  }, 1000);
});
