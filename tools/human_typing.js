export async function humanLikeType(element, text, mistypeProbability = 0.04) {
  // Burst typing: type a few chars quickly, then pause
  let burstRemaining = randomInt(3, 8);

  for (const char of text) {
    // Whitespace chars: type and add a natural pause
    if (char === ' ' || char === '\n') {
      const charDelay = randomInt(40, 120);
      await element.type(char, { delay: charDelay });
      // Longer pause after newlines (thinking pause)
      if (char === '\n') {
        await sleep(randomInt(300, 800));
      }
      continue;
    }

    // Randomly mistype then backspace-correct
    if (Math.random() < mistypeProbability) {
      const wrongChar = getRandomMistypeChar(char);
      await element.type(wrongChar, { delay: randomInt(40, 100) });
      // Pause as if noticing the mistake
      await sleep(randomInt(200, 500));
      await element.press('Backspace', { delay: randomInt(30, 70) });
      await sleep(randomInt(80, 200));
    }

    // Type the correct character
    // Burst: fast chars, then a pause when burst ends
    const charDelay = burstRemaining > 0 ? randomInt(35, 120) : randomInt(60, 180);
    await element.type(char, { delay: charDelay });

    burstRemaining--;
    if (burstRemaining <= 0) {
      // Pause between bursts
      await sleep(randomInt(150, 600));
      burstRemaining = randomInt(2, 7);
    }
  }

  // Final pause after typing
  await sleep(randomInt(300, 600));
}

function randomInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

export async function pasteText(element, text) {
  // Set content, place caret at end, and dispatch events so React/LinkedIn recognize the change
  await element.evaluate((el, textToPaste) => {
    el.focus();
    // Clear and insert plain text node
    el.innerHTML = '';
    const textNode = document.createTextNode(textToPaste);
    el.appendChild(textNode);
    
    // Trigger input events to ensure LinkedIn detects the change
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true }));
    el.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true }));
  }, text);
  
  // Small delay to let events process
  await new Promise((resolve) => setTimeout(resolve, 200));
}

function getRandomMistypeChar(correctChar) {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz';
  const numbers = '012389';
  const specialChars = '!@';
  
  let pool = alphabet;
  if (/\d/.test(correctChar)) {
    pool = numbers;
  } else if (/[!@#$%^&*()_+\-=\[\]{}|;:,.<>?]/.test(correctChar)) {
    pool = specialChars;
  }
  
  let wrongChar;
  do {
    wrongChar = pool[Math.floor(Math.random() * pool.length)];
  } while (wrongChar === correctChar && pool.length > 1);
  
  return wrongChar;
}

export async function readLinkedInCredentials() {
  const fs = (await import('fs')).default;
  const path = (await import('path')).default;
  
  const credentialsPath = path.join(process.cwd(), 'credentials', 'linkedin.json');
  
  if (!fs.existsSync(credentialsPath)) {
    throw new Error(`Credentials file not found at: ${credentialsPath}. Please create it with your LinkedIn email and password.`);
  }
  
  const credentialsData = fs.readFileSync(credentialsPath, 'utf-8');
  const credentials = JSON.parse(credentialsData);
  
  if (!credentials.email || !credentials.password) {
    throw new Error('Credentials file must contain "email" and "password" fields');
  }
  
  return credentials;
}
