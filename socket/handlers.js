/**
 * WebSocket Handlers
 * 
 * Handles WebSocket connections and manages process state for each connection.
 */

/**
 * Setup WebSocket connection handlers
 * 
 * @param {Server} io - Socket.IO server instance
 * @param {object} appState - AppState instance
 */
export function setupSocketHandlers(io, appState) {
  io.on('connection', (socket) => {
    console.log('[Socket] Client connected:', socket.id);
    
    // Get session from socket handshake (if available)
    const session = socket.request?.session;
    
    // Create process state for this connection
    const processState = appState.createProcess(socket.id, session || {}, io);
    
    // Update metadata with connection info
    appState.updateProcessMetadata(socket.id, {
      userAgent: socket.request?.headers['user-agent'] || null,
      ipAddress: socket.request?.connection?.remoteAddress || null
    });
    
    // Handle session updates
    socket.on('session_update', (sessionData) => {
      const process = appState.getProcess(socket.id);
      if (process) {
        process.session = {
          userId: sessionData?.user?.email || null,
          sessionId: sessionData?.id || null,
          authenticated: sessionData?.tokens ? true : false
        };
      }
    });
    
    socket.on('disconnect', async () => {
      console.log('[Socket] Client disconnected:', socket.id);
      
      // Cleanup process state
      await appState.removeProcess(socket.id);
    });
  });
}
