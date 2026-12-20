/**
 * Native bridge: the one place the web Portal and a native shell (the Mac app)
 * agree on the messages between them. ADR-0006, decision 7.
 *
 * Eight messages. Shell to page: `shell.hello`, `navigate`, `runnerActionResult`.
 * Page to shell: `attention`, `openExternal`, `webUpdateReady`, `updateNow`,
 * `restartRunner`. The Swift copy in `swift/` decodes the same examples in
 * `fixtures/messages.json`; a change here changes all three.
 *
 * Only the shell sync module in PortalShell imports this. Pages ask
 * useShell() instead. Plain ESM with no imports, like runner-protocol.
 */

/** Bump only with a matching Swift change. A page refuses a newer hello. */
export const BRIDGE_VERSION = 1;

/** `runnerControl`: the shell takes `updateNow` and `restartRunner` from a staff page. */
export const SHELL_CAPABILITIES = Object.freeze(['badge', 'notify', 'openExternal', 'runnerControl']);
export const ALERT_KINDS = Object.freeze(['ask', 'readyToShip']);
/** Why a blocked Ask's task stopped (its Blocked cause). Only on an `ask` alert for a Blocked task. */
export const ALERT_CAUSES = Object.freeze(['needs_input', 'failed', 'stalled']);
export const PORTAL_LINK_SCHEME = 'warehaus:';
/** A runner id in the hello: the same shape the runner and the Portal accept (RUNNER_ID_PATTERN). */
export const RUNNER_ID = /^[a-z0-9][a-z0-9-]{1,39}$/;
/** At most this many alerts in one attention message. */
export const MAX_ALERTS = 20;
/** What a staff page can ask the Mac app to do to its runner. */
export const RUNNER_ACTIONS = Object.freeze(['updateNow', 'restartRunner']);
/** The outcomes the shell reports for each runner action. */
export const RUNNER_ACTION_OUTCOMES = Object.freeze({
  updateNow: Object.freeze(['upToDate', 'updating', 'failed', 'refused']),
  restartRunner: Object.freeze(['restarted', 'failed', 'refused']),
});
/** Longest `reason` and `version` in a runner action result. */
export const RUNNER_REASON_MAX = 200;
export const RUNNER_VERSION_MAX = 32;

/**
 * Transport. The shell adds a WKWebView script message handler with this name;
 * the page posts with `window.webkit.messageHandlers.warehaus.postMessage(msg)`.
 */
export const SHELL_HANDLER_NAME = 'warehaus';
/** The shell sends to the page by dispatching a CustomEvent with this name on window; `detail` is the message. */
export const SHELL_EVENT = 'warehaus:shell';

const SHELL_TO_PAGE = new Set(['shell.hello', 'navigate', 'runnerActionResult']);
const PAGE_TO_SHELL = new Set(['attention', 'openExternal', 'webUpdateReady', 'updateNow', 'restartRunner']);

const fail = (reason) => ({ ok: false, reason });
const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v) => typeof v === 'string' && v.trim().length > 0;

function urlWithScheme(value, scheme) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return url.protocol === scheme ? url : null;
  } catch {
    return null;
  }
}

function decodeHello(m) {
  if (m.bridgeVersion !== BRIDGE_VERSION) return fail(`bridgeVersion must be ${BRIDGE_VERSION}`);
  if (m.platform !== 'macos') return fail('platform must be macos');
  if (typeof m.appVersion !== 'string' || !/^\d{1,3}\.\d{1,3}\.\d{1,4}$/.test(m.appVersion)) {
    return fail('appVersion must look like 1.4.0');
  }
  if (!Array.isArray(m.capabilities) || !m.capabilities.every((c) => SHELL_CAPABILITIES.includes(c))) {
    return fail(`capabilities must be from ${SHELL_CAPABILITIES.join(', ')}`);
  }
  if (m.runnerId !== undefined && (typeof m.runnerId !== 'string' || !RUNNER_ID.test(m.runnerId))) {
    return fail('runnerId must be a runner id like peter-mac');
  }
  return {
    ok: true,
    message: {
      type: 'shell.hello',
      bridgeVersion: BRIDGE_VERSION,
      platform: 'macos',
      appVersion: m.appVersion,
      capabilities: [...new Set(m.capabilities)],
      ...(m.runnerId !== undefined ? { runnerId: m.runnerId } : {}),
    },
  };
}

function decodeNavigate(m) {
  if (!urlWithScheme(m.url, PORTAL_LINK_SCHEME)) return fail('url must be a warehaus:// link');
  return { ok: true, message: { type: 'navigate', url: m.url } };
}

function decodeAlert(a) {
  if (!isObject(a)) return null;
  if (!isText(a.id) || !isText(a.title)) return null;
  if (!ALERT_KINDS.includes(a.kind)) return null;
  if (!urlWithScheme(a.url, PORTAL_LINK_SCHEME)) return null;
  if (typeof a.createdAt !== 'number' || !Number.isFinite(a.createdAt)) return null;
  const alert = { id: a.id, kind: a.kind, title: a.title, url: a.url, createdAt: a.createdAt };
  if (a.cause == null) return alert;
  if (a.kind !== 'ask' || !ALERT_CAUSES.includes(a.cause)) return null;
  return { ...alert, cause: a.cause };
}

function decodeAttention(m) {
  if (!Number.isInteger(m.count) || m.count < 0) return fail('count must be a whole number from 0');
  if (!Array.isArray(m.alerts) || m.alerts.length > MAX_ALERTS) return fail(`alerts must be a list of at most ${MAX_ALERTS}`);
  const alerts = [];
  for (const raw of m.alerts) {
    const alert = decodeAlert(raw);
    if (!alert) return fail('each alert needs an id, a known kind, a title, a warehaus:// url and createdAt, and a known cause if it has one');
    alerts.push(alert);
  }
  return { ok: true, message: { type: 'attention', count: m.count, alerts } };
}

function decodeOpenExternal(m) {
  if (!urlWithScheme(m.url, 'https:')) return fail('url must be an https link');
  return { ok: true, message: { type: 'openExternal', url: m.url } };
}

const COMMIT_SHA = /^[0-9a-f]{40}$/;

/**
 * A newer web Portal is live: `commit` is the deployed commit, which is not the
 * one this page was built from. `typing` and `modalOpen` say whether reloading
 * now would lose something; the page sends it again when they change.
 */
function decodeWebUpdateReady(m) {
  if (typeof m.commit !== 'string' || !COMMIT_SHA.test(m.commit)) return fail('commit must be a 40 character commit sha');
  if (typeof m.typing !== 'boolean' || typeof m.modalOpen !== 'boolean') return fail('typing and modalOpen must be true or false');
  return { ok: true, message: { type: 'webUpdateReady', commit: m.commit, typing: m.typing, modalOpen: m.modalOpen } };
}

/**
 * Update now: check for a new Mac app, and install one at the next safe moment
 * (no run in progress), sending the runner's hold again if it never confirmed.
 * Restart runner: the supervisor stops the runner and starts it again.
 * The shell takes them only from the Portal's main frame on a staff page, and
 * answers each with `runnerActionResult`. Neither carries anything.
 */
const decodeRunnerAction = (m) => ({ ok: true, message: { type: m.type } });

const isShortText = (v, max) => isText(v) && v.length <= max;

/**
 * The shell's answer to `updateNow` or `restartRunner`. `updating` may carry
 * the incoming `version`; `failed` and `refused` carry a plain `reason`.
 */
function decodeRunnerActionResult(m) {
  if (!RUNNER_ACTIONS.includes(m.action)) return fail(`action must be from ${RUNNER_ACTIONS.join(', ')}`);
  const outcomes = RUNNER_ACTION_OUTCOMES[m.action];
  if (!outcomes.includes(m.outcome)) return fail(`outcome for ${m.action} must be from ${outcomes.join(', ')}`);
  const message = { type: 'runnerActionResult', action: m.action, outcome: m.outcome };
  if (m.outcome === 'failed' || m.outcome === 'refused') {
    if (!isShortText(m.reason, RUNNER_REASON_MAX)) return fail(`${m.outcome} needs a reason of at most ${RUNNER_REASON_MAX} characters`);
    return { ok: true, message: { ...message, reason: m.reason } };
  }
  if (m.outcome === 'updating' && m.version != null) {
    if (!isShortText(m.version, RUNNER_VERSION_MAX)) return fail(`version must be text of at most ${RUNNER_VERSION_MAX} characters`);
    return { ok: true, message: { ...message, version: m.version } };
  }
  return { ok: true, message };
}

const DECODERS = {
  'shell.hello': decodeHello,
  navigate: decodeNavigate,
  attention: decodeAttention,
  openExternal: decodeOpenExternal,
  webUpdateReady: decodeWebUpdateReady,
  updateNow: decodeRunnerAction,
  restartRunner: decodeRunnerAction,
  runnerActionResult: decodeRunnerActionResult,
};

function decode(value, allowed, direction) {
  if (!isObject(value)) return fail('message must be an object');
  if (!(value.type in DECODERS)) return fail('unknown message type');
  if (!allowed.has(value.type)) return fail(`${value.type} is not a ${direction} message`);
  return DECODERS[value.type](value);
}

/** Reads a message the shell sent to the page. Anything off is refused with one plain reason. */
export function decodeShellMessage(value) {
  return decode(value, SHELL_TO_PAGE, 'shell to page');
}

/** Reads a message the page sent to the shell. The Swift copy does the same on its side. */
export function decodePageMessage(value) {
  return decode(value, PAGE_TO_SHELL, 'page to shell');
}
