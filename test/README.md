# LinkedIn Test Scripts

## Quick Start

### 1. Dry Run Test (Safe - No Spam)
```bash
node test_send_message.js
```
✅ Tests all steps
✅ Verifies Send button is clickable
❌ Does NOT send message

### 2. Live Test (Actually Sends)
Edit `test_send_message.js`:
```javascript
dryRun: false  // Change to false
```
Then run:
```bash
node test_send_message.js
```

### 3. Manual Browser Testing
```bash
node browser_runner.js
# Browser stays open for manual testing
# Press Ctrl+C to close
```

## Configuration

Edit these in `test_send_message.js`:
```javascript
const CONFIG = {
    targetProfile: 'alena-borykava',  // LinkedIn username
    message: 'Hey, how are you?',     // Message to send
    dryRun: true,                      // true = safe, false = send
    headless: false                    // true = no window
};
```

## Debug Files

When errors occur, check:
- `./debug_snapshots/*.png` - Screenshots
- `./debug_snapshots/*.html` - Full page HTML
- `./debug_snapshots/*_analysis.txt` - Button/form analysis

## Test Steps

1. **Launch Browser** - Load auth from storage_state
2. **Navigate** - Go to profile page
3. **Click Message** - Open chat window
4. **Type Message** - Insert text (DOM manipulation)
5. **Check Send Button** - Verify clickable (dry-run stops here)
6. **Cleanup** - Close browser

## Dry Run vs Live

| Mode | Dry Run | Live |
|------|---------|------|
| Opens browser | ✅ | ✅ |
| Navigates to profile | ✅ | ✅ |
| Types message | ✅ | ✅ |
| Checks button | ✅ | ✅ |
| **Sends message** | ❌ | ✅ |

## Avoiding Spam Detection

✅ Use `dryRun: true` for testing
✅ DOM manipulation (instant like paste)
❌ Don't use character-by-character typing
❌ Don't run too frequently
