import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { shellBootScript } from './shellBoot';
import {
  MAC_SHELL_WAITING,
  MODAL_SELECTOR,
  WEB_SHELL,
  hasMacHandler,
  openExternalMessage,
  pageActivity,
  shellAfterMessage,
  shellKindFromAttribute,
  shellNavigateHref,
  webUpdateMessage,
} from './shellState';

const hello = {
  type: 'shell.hello',
  bridgeVersion: 1,
  platform: 'macos',
  appVersion: '1.2.0',
  capabilities: ['badge', 'openExternal'],
};

describe('shell detection', () => {
  it('reads mac only from data-shell="mac"', () => {
    assert.equal(shellKindFromAttribute('mac'), 'mac');
    assert.equal(shellKindFromAttribute(undefined), 'web');
    assert.equal(shellKindFromAttribute('ios'), 'web');
  });

  it('finds the warehaus message handler and nothing else', () => {
    assert.equal(hasMacHandler({ webkit: { messageHandlers: { warehaus: {} } } }), true);
    assert.equal(hasMacHandler({ webkit: { messageHandlers: { other: {} } } }), false);
    assert.equal(hasMacHandler({}), false);
    assert.equal(hasMacHandler(null), false);
  });
});

describe('shell state after a message', () => {
  it('takes capabilities and version from a valid hello', () => {
    const next = shellAfterMessage(MAC_SHELL_WAITING, hello);
    assert.deepEqual(next, {
      kind: 'mac',
      isMacApp: true,
      appVersion: '1.2.0',
      runnerId: null,
      can: { badge: true, notify: false, openExternal: true, runnerControl: false },
    });
  });

  it('takes runner control from a hello that claims it', () => {
    const next = shellAfterMessage(MAC_SHELL_WAITING, { ...hello, capabilities: ['badge', 'runnerControl'] });
    assert.equal(next.can.runnerControl, true);
  });

  it('takes the runner the app supervises from its hello, and refuses a hello with a bad one', () => {
    assert.equal(shellAfterMessage(MAC_SHELL_WAITING, { ...hello, runnerId: 'peter-mac' }).runnerId, 'peter-mac');
    assert.equal(shellAfterMessage(MAC_SHELL_WAITING, { ...hello, runnerId: 'Peter Mac' }), MAC_SHELL_WAITING);
  });

  it('promises nothing before hello', () => {
    assert.deepEqual(MAC_SHELL_WAITING.can, { badge: false, notify: false, openExternal: false, runnerControl: false });
    assert.equal(shellAfterMessage(MAC_SHELL_WAITING, undefined), MAC_SHELL_WAITING);
  });

  it('ignores a hello on the web', () => {
    assert.equal(shellAfterMessage(WEB_SHELL, hello), WEB_SHELL);
  });

  it('ignores invalid and non-hello messages', () => {
    assert.equal(shellAfterMessage(MAC_SHELL_WAITING, { ...hello, bridgeVersion: 2 }), MAC_SHELL_WAITING);
    assert.equal(shellAfterMessage(MAC_SHELL_WAITING, { type: 'navigate', url: 'warehaus://milestone/a' }), MAC_SHELL_WAITING);
  });
});

describe('shell boot script', () => {
  it('names the transport constants', () => {
    assert.match(shellBootScript, /"warehaus"/);
    assert.match(shellBootScript, /"warehaus:shell"/);
  });

  it('sets data-shell and keeps the hello inside the Mac app', () => {
    const listeners: Record<string, (e: unknown) => void> = {};
    const win: Record<string, unknown> = {
      webkit: { messageHandlers: { warehaus: {} } },
      addEventListener: (name: string, fn: (e: unknown) => void) => { listeners[name] = fn; },
    };
    const doc = { documentElement: { dataset: {} as Record<string, string> } };
    new Function('window', 'document', shellBootScript)(win, doc);
    assert.equal(doc.documentElement.dataset.shell, 'mac');
    listeners['warehaus:shell']({ detail: hello });
    assert.deepEqual(win.__warehausShellHello, hello);
    const early = { type: 'navigate', url: 'warehaus://task/t1' };
    listeners['warehaus:shell']({ detail: early });
    assert.deepEqual(win.__warehausShellNavigate, early);
  });

  it('does nothing in a browser', () => {
    const doc = { documentElement: { dataset: {} as Record<string, string> } };
    new Function('window', 'document', shellBootScript)({}, doc);
    assert.equal(doc.documentElement.dataset.shell, undefined);
  });
});

describe('navigate from the shell', () => {
  const navigate = { type: 'navigate', url: 'warehaus://milestone/nn77zctgc8wm54zmdkfxr5zntd8jwsh4?project=k975vmerwebjswcbmh27gbp6tx8h175e' };

  it('resolves a navigate inside the Mac app', () => {
    assert.equal(
      shellNavigateHref(MAC_SHELL_WAITING, navigate),
      '/projects/k975vmerwebjswcbmh27gbp6tx8h175e?milestone=nn77zctgc8wm54zmdkfxr5zntd8jwsh4',
    );
    assert.equal(shellNavigateHref(MAC_SHELL_WAITING, { type: 'navigate', url: 'warehaus://task/t1' }), '/tasks/t1');
  });

  it('ignores a navigate on the web', () => {
    assert.equal(shellNavigateHref(WEB_SHELL, navigate), null);
  });

  it('ignores other messages, refused messages and unknown links', () => {
    assert.equal(shellNavigateHref(MAC_SHELL_WAITING, hello), null);
    assert.equal(shellNavigateHref(MAC_SHELL_WAITING, { type: 'navigate', url: 'https://example.com' }), null);
    assert.equal(shellNavigateHref(MAC_SHELL_WAITING, { type: 'navigate', url: 'warehaus://settings/x' }), null);
    assert.equal(shellNavigateHref(MAC_SHELL_WAITING, 'navigate'), null);
  });
});

describe('web update for the Mac app', () => {
  const build = '1debf1f0c2a9e6b3d4f5a6b7c8d9e0f1a2b3c4d5';
  const deployed = 'e4c042a0c2a9e6b3d4f5a6b7c8d9e0f1a2b3c4d5';
  const idle = { typing: false, modalOpen: false };
  const mac = shellAfterMessage(MAC_SHELL_WAITING, hello);

  it('asks the Mac app to reload when production runs another commit', () => {
    assert.deepEqual(webUpdateMessage(mac, build, deployed, idle), {
      type: 'webUpdateReady',
      commit: deployed,
      typing: false,
      modalOpen: false,
    });
    assert.deepEqual(webUpdateMessage(MAC_SHELL_WAITING, build, deployed, { typing: true, modalOpen: true }), {
      type: 'webUpdateReady',
      commit: deployed,
      typing: true,
      modalOpen: true,
    });
  });

  it('says nothing on the web, on the same commit, or with a commit missing', () => {
    assert.equal(webUpdateMessage(WEB_SHELL, build, deployed, idle), null);
    assert.equal(webUpdateMessage(mac, build, build, idle), null);
    assert.equal(webUpdateMessage(mac, build.toUpperCase(), build, idle), null);
    assert.equal(webUpdateMessage(mac, '', deployed, idle), null);
    assert.equal(webUpdateMessage(mac, undefined, deployed, idle), null);
    assert.equal(webUpdateMessage(mac, build, null, idle), null);
  });

  it('sends nothing the bridge would refuse', () => {
    assert.equal(webUpdateMessage(mac, build, 'not-a-sha', idle), null);
  });
});

describe('page activity', () => {
  const doc = (activeElement: unknown, modal = false) => ({
    activeElement,
    querySelector: (selector: string) => (modal && selector === MODAL_SELECTOR ? {} : null),
  });

  it('is typing in a text input, a textarea or contenteditable', () => {
    assert.equal(pageActivity(doc({ tagName: 'INPUT', type: 'text' })).typing, true);
    assert.equal(pageActivity(doc({ tagName: 'INPUT' })).typing, true);
    assert.equal(pageActivity(doc({ tagName: 'INPUT', type: 'search' })).typing, true);
    assert.equal(pageActivity(doc({ tagName: 'TEXTAREA' })).typing, true);
    assert.equal(pageActivity(doc({ tagName: 'DIV', isContentEditable: true })).typing, true);
  });

  it('is not typing on a button, a checkbox or the body', () => {
    assert.equal(pageActivity(doc({ tagName: 'BUTTON' })).typing, false);
    assert.equal(pageActivity(doc({ tagName: 'INPUT', type: 'checkbox' })).typing, false);
    assert.equal(pageActivity(doc({ tagName: 'BODY', isContentEditable: false })).typing, false);
    assert.equal(pageActivity(doc(null)).typing, false);
  });

  it('sees an open modal', () => {
    assert.deepEqual(pageActivity(doc(null, true)), { typing: false, modalOpen: true });
    assert.deepEqual(pageActivity(doc(null, false)), { typing: false, modalOpen: false });
    assert.match(MODAL_SELECTOR, /aria-modal="true"/);
    assert.match(MODAL_SELECTOR, /dialog\[open\]/);
  });
});

describe('openExternal from the page', () => {
  const ready = shellAfterMessage(MAC_SHELL_WAITING, hello);
  const github = 'https://github.com/native-io-team/mogbot';

  it('builds the existing bridge message inside the Mac app once the hello offered openExternal', () => {
    assert.deepEqual(openExternalMessage(ready, github), { type: 'openExternal', url: github });
  });

  it('gives nothing on the web, before the hello, or when the shell did not offer it', () => {
    assert.equal(openExternalMessage(WEB_SHELL, github), null);
    assert.equal(openExternalMessage(MAC_SHELL_WAITING, github), null);
    const noOpen = shellAfterMessage(MAC_SHELL_WAITING, { ...hello, capabilities: ['badge'] });
    assert.equal(openExternalMessage(noOpen, github), null);
  });

  it('gives nothing for a link the bridge refuses, so a mogbot:// link stays a normal link', () => {
    assert.equal(openExternalMessage(ready, 'mogbot://open?repo=a%2Fb&branch=milestone%2Fx'), null);
    assert.equal(openExternalMessage(ready, 'http://example.com'), null);
  });
});
