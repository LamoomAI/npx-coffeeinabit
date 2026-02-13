export const mouseState = {
  x: 0,
  y: 0,
  initialized: false
};

const easeInOutSine = (t) => -(Math.cos(Math.PI * t) - 1) / 2;

export const randomBetween = (min, max) => min + Math.random() * (max - min);

const sleep = async (page, min = 20, max = 60) => {
  const duration = randomBetween(min, max);
  await page.waitForTimeout(duration);
};

const getViewportSize = async (page) => {
  const viewportGetter = page.viewportSize;
  if (typeof viewportGetter === 'function') {
    const viewport = viewportGetter.call(page);
    if (viewport) {
      return viewport;
    }
  } else if (viewportGetter && viewportGetter.width && viewportGetter.height) {
    return viewportGetter;
  }
  try {
    return await page.evaluate('(() => ({ width: window.innerWidth, height: window.innerHeight }))()');
  } catch (_) {
    return { width: 1280, height: 720 };
  }
};

export const resetHumanMouseState = () => {
  mouseState.initialized = false;
  mouseState.x = 0;
  mouseState.y = 0;
};

export const waitRandom = async (min, max, page) => {
  const delay = randomBetween(min, max);
  if (page && page.waitForTimeout) {
    await page.waitForTimeout(delay);
  } else {
    await new Promise(resolve => setTimeout(resolve, delay));
  }
  return delay;
};

export const humanLikeMouseMove = async (page, targetX, targetY, options = {}) => {
  if (!page) {
    return;
  }

  const speedRange = Array.isArray(options.speedRange) ? options.speedRange : [45, 110];

  if (!mouseState.initialized) {
    const viewport = await getViewportSize(page);
    const originX = randomBetween(viewport.width * 0.25, viewport.width * 0.75);
    const originY = randomBetween(viewport.height * 0.25, viewport.height * 0.75);
    await page.mouse.move(originX, originY, { steps: 12 + Math.floor(Math.random() * 8) });
    await sleep(page, 80, 140);
    mouseState.initialized = true;
    mouseState.x = originX;
    mouseState.y = originY;
  }

  const startX = mouseState.x;
  const startY = mouseState.y;

  const distance = Math.hypot(targetX - startX, targetY - startY);
  const autoSegments = Math.floor(distance / 120) + 6;
  const segments = Math.max(6, Math.min(14, options.segments ?? autoSegments));
  const jitter = options.jitter ?? Math.min(distance * 0.12, 18);

  for (let i = 1; i <= segments; i++) {
    const progress = i / segments;
    const eased = easeInOutSine(progress);
    const deviation = jitter * 0.6;
    const intermediateX = startX + (targetX - startX) * eased + randomBetween(-deviation, deviation);
    const intermediateY = startY + (targetY - startY) * eased + randomBetween(-deviation, deviation);
    await page.mouse.move(intermediateX, intermediateY, {
      steps: 3 + Math.floor(Math.random() * 4)
    });
    await sleep(page, speedRange[0], speedRange[1]);
  }

  const settleX = targetX + randomBetween(-2.2, 2.2);
  const settleY = targetY + randomBetween(-2.2, 2.2);
  await page.mouse.move(settleX, settleY, { steps: 2 + Math.floor(Math.random() * 3) });
  await sleep(page, speedRange[0], speedRange[1]);

  mouseState.x = settleX;
  mouseState.y = settleY;
};

export const humanLikeClick = async (page, locator, options = {}) => {
  if (!page || !locator) {
    console.error('[humanLikeClick] Missing page or locator');
    return false;
  }

  const timeout = options.timeout ?? 10000;
  const postClickDelay = options.postClickDelay ?? [140, 280];
  const fallbackOptions = options.fallback;
  const button = options.button ?? 'left';
  const hoverDelay = options.hoverDelay ?? [150, 300];

  await locator.scrollIntoViewIfNeeded();
  await locator.waitFor({ state: 'visible', timeout });

  const handle = await locator.elementHandle();
  if (!handle) {
    if (fallbackOptions) {
      await locator.click({ timeout, ...fallbackOptions });
      console.warn('[humanLikeClick] Locator handle not found, used fallback click');
      return true;
    }
    console.error('[humanLikeClick] Locator handle not found, click failed');
    return false;
  }

  let box = await handle.boundingBox();
  console.log('[humanLikeClick] Element bounding box:', box);
  if (!box) {
    await page.waitForTimeout(50);
    box = await handle.boundingBox();
  }

  if (!box) {
    if (fallbackOptions) {
      await locator.click({ timeout, ...fallbackOptions });
      console.warn('[humanLikeClick] Bounding box not found, used fallback click');
      return true;
    }
    await locator.click({ timeout });
    console.warn('[humanLikeClick] Bounding box not found, used direct click');
    return true;
  }

  console.log('[humanLikeClick] Moving mouse to element and clicking');
  const paddingX = Math.min(box.width * 0.3, 12);
  const paddingY = Math.min(box.height * 0.3, 12);

  const targetX = randomBetween(box.x + paddingX, box.x + box.width - paddingX);
  const targetY = randomBetween(box.y + paddingY, box.y + box.height - paddingY);

  await humanLikeMouseMove(page, targetX, targetY, {
    jitter: Math.min(box.width, box.height) * 0.15,
    segments: 5 + Math.floor(Math.random() * 4)
  });

  for (let i = 0; i < 2; i++) {
    const jitterX = targetX + randomBetween(-2.5, 2.5);
    const jitterY = targetY + randomBetween(-2.5, 2.5);
    await page.mouse.move(jitterX, jitterY, { steps: 2 + Math.floor(Math.random() * 3) });
    await sleep(page, 15, 45);
  }

  await sleep(page, hoverDelay[0], hoverDelay[1]);
  await page.mouse.down({ button });
  await sleep(page, 60, 180);
  await page.mouse.up({ button });

  const delayRange = Array.isArray(postClickDelay) ? postClickDelay : [postClickDelay, postClickDelay];
  await sleep(page, delayRange[0], delayRange[1]);

  return true;
};

export const humanLikeAmbientMove = async (page) => {
  if (!page) return;

  let viewport = page.viewportSize();
  if (!viewport) {
    viewport = await page.evaluate('(() => ({ width: window.innerWidth, height: window.innerHeight }))()'
      
    ).catch(() => ({ width: 1280, height: 720 }));
  }

  const safeMargin = 80;
  const targetX = randomBetween(safeMargin, Math.max(safeMargin + 10, viewport.width - safeMargin));
  const targetY = randomBetween(safeMargin, Math.max(safeMargin + 10, viewport.height - safeMargin));

  await humanLikeMouseMove(page, targetX, targetY, {
    jitter: 12,
    segments: 4 + Math.floor(Math.random() * 4)
  });
  await sleep(page, 40, 120);
};

