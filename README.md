# coffeeinabit

LinkedIn automation tool powered by Playwright. Runs as a local Express server with Socket.IO for real-time communication with a cloud backend.

## Architecture

```
server.js                  Express + Socket.IO server
  ├── cloud_auth.js        AWS Cognito authentication
  ├── linkedin_automation.js   Orchestrates browser automation
  ├── tools/               Individual automation actions
  │   ├── send_linkedin_message.js
  │   ├── send_connection_request.js
  │   ├── get_new_engagers.js
  │   ├── get_message_threads.js
  │   ├── get_new_messages.js
  │   ├── get_profile.js
  │   ├── get_linkedin_search_results.js
  │   ├── get_linkedin_updates.js
  │   ├── get_daily_linkedin_connections.js
  │   ├── comment_post.js
  │   ├── like_post.js
  │   └── ...
  ├── routes/              Express route handlers
  ├── socket/              Socket.IO event handlers
  ├── middleware/           Auth middleware
  ├── helpers/             Utilities (logging, version check, auto-start)
  └── state/               Application state management
```

## Prerequisites

- Node.js 18+
- Playwright (installed automatically via `postinstall`)

## Setup

1. Clone the repository:
   ```bash
   git clone <repo-url>
   cd win_app
   ```

2. Install dependencies:
   ```bash
   npm install
   ```

3. Create a `.env` file:
   ```env
   PORT=323
   ```

4. Provide a Playwright storage state file (exported LinkedIn session):
   ```bash
   # Default path: ./context/storage_state.json
   # Or set via environment variable:
   export STORAGE_STATE_PATH=/path/to/your/storage_state.json
   ```

## Running

```bash
npm start
```

The server starts on `http://localhost:323` (or the port specified in `.env`).

## Testing

Test scripts are in `test/`. They use Playwright to run automation actions directly.

```bash
# Start a persistent browser server for tests
node test/browser_server.js

# Run individual test scripts (connects to the browser server)
node test/test_get_new_engagers.js
node test/test_get_message_threads.js
node test/test_message_simple.js
node test/test_send_message.js
```

Set `STORAGE_STATE_PATH` to point to your Playwright storage state file before running tests.

## License

MIT
