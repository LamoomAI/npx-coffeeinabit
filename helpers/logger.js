/**
 * Logging utility with timestamp support
 */

/**
 * Format timestamp for logging
 * @returns {string} Formatted timestamp string
 */
function getTimestamp() {
  const now = new Date();
  return now.toISOString();
}

/**
 * Add timestamp to log message
 * @param {...any} args - Log arguments
 * @returns {Array} Arguments with timestamp prefix
 */
function formatLogMessage(...args) {
  const timestamp = getTimestamp();
  return [`[${timestamp}]`, ...args];
}

/**
 * Logging utilities with timestamps
 */
export const logger = {
  log: (...args) => {
    console.log(...formatLogMessage(...args));
  },
  
  error: (...args) => {
    console.error(...formatLogMessage(...args));
  },
  
  warn: (...args) => {
    console.warn(...formatLogMessage(...args));
  },
  
  info: (...args) => {
    console.info(...formatLogMessage(...args));
  }
};
