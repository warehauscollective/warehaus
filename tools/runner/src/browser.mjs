// A headless Chrome for the design check, driven over the Chrome DevTools
// Protocol with Node's own WebSocket and fetch. No browser library is
// installed: the runner ships with Node and nothing else.
//
// The runner starts one Chrome per check and signs in once. The capture
// script (scripts/design-capture.mjs) then opens a tab per screenshot in that
// same Chrome, so the session never touches a file the agent reads.

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** Where Chrome is looked for, after CHROME_PATH. */
export const CHROME_PATHS = Object.freeze([
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
]);

/** The first Chrome on this machine, or null. */
export function findChrome(env = process.env, exists = existsSync) {
  const named = (env.CHROME_PATH ?? '').trim();
  if (named) return exists(named) ? named : null;
  return CHROME_PATHS.find((path) => exists(path)) ?? null;
}

/** The viewport for a frame: the frame's width, a desktop or a phone height. */
export function frameViewport(frame) {
  const phone = frame.width <= 480;
  return { width: frame.width, height: phone ? 844 : 900, deviceScaleFactor: 1, mobile: phone };
}

/** The tallest screenshot taken, in CSS pixels. A longer page is cut there. */
export const CAPTURE_MAX_HEIGHT = 6000;

/** The part of the page a screenshot covers: the whole page, up to CAPTURE_MAX_HEIGHT. */
export function captureClip(viewport, contentHeight) {
  const height = Math.max(viewport.height, Math.min(Math.ceil(Number(contentHeight) || 0), CAPTURE_MAX_HEIGHT));
  return { x: 0, y: 0, width: viewport.width, height, scale: 1 };
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/**
 * Starts headless Chrome on its own empty profile and waits for its DevTools
 * port. Returns `{ port, close }`. The port listens on 127.0.0.1 only.
 */
export async function launchChrome({ chromePath, profileDir, timeoutMs = 20_000 }) {
  mkdirSync(profileDir, { recursive: true });
  const child = spawn(
    chromePath,
    [
      '--headless=new',
      '--remote-debugging-port=0',
      '--remote-debugging-address=127.0.0.1',
      `--user-data-dir=${profileDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--disable-background-networking',
      '--hide-scrollbars',
      '--mute-audio',
      'about:blank',
    ],
    { stdio: 'ignore' },
  );
  let exited = false;
  child.on('exit', () => {
    exited = true;
  });
  child.on('error', () => {
    exited = true;
  });
  const close = () => {
    if (!exited) child.kill('SIGKILL');
  };
  const portFile = join(profileDir, 'DevToolsActivePort');
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (exited) throw new Error('Chrome did not start');
    if (existsSync(portFile)) {
      const port = Number(readFileSync(portFile, 'utf8').split('\n')[0]);
      if (Number.isInteger(port) && port > 0) return { port, close };
    }
    await sleep(100);
  }
  close();
  throw new Error('Chrome did not open its DevTools port');
}

/**
 * One tab in a running Chrome. `send(method, params)` answers with the
 * result; `once(event)` resolves on the next event of that name.
 */
export async function openTab(port, { timeoutMs = 30_000 } = {}) {
  const made = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' });
  if (!made.ok) throw new Error('Chrome did not open a tab');
  const target = await made.json();
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((done, fail) => {
    socket.addEventListener('open', done, { once: true });
    socket.addEventListener('error', () => fail(new Error('Could not reach the Chrome tab')), { once: true });
  });
  let nextId = 0;
  const pending = new Map();
  const waiting = new Map();
  socket.addEventListener('message', (message) => {
    const data = JSON.parse(String(message.data));
    if (data.id != null) {
      const call = pending.get(data.id);
      if (!call) return;
      pending.delete(data.id);
      if (data.error) call.fail(new Error(data.error.message ?? 'Chrome refused the call'));
      else call.done(data.result ?? {});
      return;
    }
    const waiters = waiting.get(data.method);
    if (!waiters) return;
    waiting.delete(data.method);
    for (const done of waiters) done(data.params ?? {});
  });
  function send(method, params = {}) {
    const id = (nextId += 1);
    return new Promise((done, fail) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        fail(new Error(`Chrome did not answer ${method}`));
      }, timeoutMs);
      pending.set(id, {
        done: (value) => (clearTimeout(timer), done(value)),
        fail: (error) => (clearTimeout(timer), fail(error)),
      });
      socket.send(JSON.stringify({ id, method, params }));
    });
  }
  function once(event, waitMs = timeoutMs) {
    return new Promise((done) => {
      const timer = setTimeout(() => done(null), waitMs);
      const list = waiting.get(event) ?? [];
      list.push((params) => (clearTimeout(timer), done(params)));
      waiting.set(event, list);
    });
  }
  /** Runs an expression in the page and returns its value. A promise is awaited. */
  async function evaluate(expression) {
    const answer = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (answer.exceptionDetails) throw new Error('The page refused a script');
    return answer.result?.value;
  }
  async function close() {
    socket.close();
    await fetch(`http://127.0.0.1:${port}/json/close/${target.id}`).catch(() => {});
  }
  return { send, once, evaluate, close };
}

/**
 * Waits until the page stops changing: the count of elements and the length
 * of its text hold still for `quietMs`, or `maxMs` passes. Data that arrives
 * after load (the Portal reads Convex over a socket) is on the page by then.
 */
export async function settle(tab, { quietMs = 1_000, maxMs = 15_000, stepMs = 250 } = {}) {
  const started = Date.now();
  let last = '';
  let since = Date.now();
  while (Date.now() - started < maxMs) {
    const now = await tab
      .evaluate(
        'document.fonts.status + ":" + document.getElementsByTagName("*").length + ":" + (document.body ? document.body.innerText.length : 0)',
      )
      .catch(() => '');
    if (now !== last) {
      last = now;
      since = Date.now();
    } else if (now.startsWith('loaded') && Date.now() - since >= quietMs) return true;
    await sleep(stepMs);
  }
  return false;
}

/** Goes to a URL and waits for the load event, then for the page to settle. */
export async function goTo(tab, url) {
  await tab.send('Page.enable');
  const loaded = tab.once('Page.loadEventFired', 45_000);
  const went = await tab.send('Page.navigate', { url });
  if (went.errorText) throw new Error(`The page did not load: ${went.errorText}`);
  await loaded;
  await settle(tab);
}

/**
 * Signs in once, in the browser, so the session cookie lives in this Chrome
 * and nowhere else. Posts the email and password to the app's own sign-in
 * route from a page on the same origin. Returns the HTTP status.
 */
export async function signIn(port, { baseUrl, signInPath, email, password }) {
  const tab = await openTab(port);
  try {
    await goTo(tab, baseUrl);
    const body = JSON.stringify({ email, password });
    return await tab.evaluate(
      `fetch(${JSON.stringify(signInPath)}, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: ${JSON.stringify(body)} }).then((answer) => answer.status, () => 0)`,
    );
  } finally {
    await tab.close();
  }
}

/**
 * One screenshot: a new tab at the frame's width and theme, the page loaded
 * and settled, any clicks made, then the whole page written to `file` as PNG.
 * `themeStorage` names a localStorage key the app reads its theme from; the
 * system colour scheme is set as well, for an app that follows it.
 * Returns where the page ended up, its title, and optionally its links.
 */
export async function captureFrame(port, { url, frame, file, themeStorage = '', clicks = [], links = false }) {
  const tab = await openTab(port);
  try {
    const viewport = frameViewport(frame);
    await tab.send('Emulation.setDeviceMetricsOverride', viewport);
    await tab.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: frame.theme }] });
    if (themeStorage) {
      await tab.send('Page.addScriptToEvaluateOnNewDocument', {
        source: `try { localStorage.setItem(${JSON.stringify(themeStorage)}, ${JSON.stringify(frame.theme)}); } catch {}`,
      });
    }
    await goTo(tab, url);
    for (const selector of clicks) {
      const clicked = await tab.evaluate(
        `(() => { const found = document.querySelector(${JSON.stringify(selector)}); if (!found) return false; found.click(); return true; })()`,
      );
      if (!clicked) throw new Error(`Nothing on the page matches ${selector}`);
      await settle(tab, { maxMs: 8_000 });
    }
    const metrics = await tab.send('Page.getLayoutMetrics');
    const clip = captureClip(viewport, metrics.cssContentSize?.height);
    const shot = await tab.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip });
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, Buffer.from(shot.data, 'base64'));
    const page = await tab.evaluate(
      `({ url: location.href, title: document.title, links: ${links ? '[...new Set([...document.querySelectorAll("a[href]")].map((a) => a.getAttribute("href")).filter((href) => href && href.startsWith("/")))].slice(0, 200)' : 'null'} })`,
    );
    return { finalUrl: page.url, title: page.title, height: clip.height, ...(page.links ? { links: page.links } : {}) };
  } finally {
    await tab.close();
  }
}
