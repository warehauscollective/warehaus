import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, it } from 'node:test';
import React, { act, createElement, useState, type ComponentProps, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

Object.assign(globalThis, { React });
const { PortalModal, PortalModalStack } = await import('./PortalModal');
const { runnerPairCloseHref } = await import('../projects/RunnerPairLink');
const { RUNNER_PAIR_QUERY } = await import('@warehaus/runner-protocol');
const Modal = PortalModal as (props: Omit<ComponentProps<typeof PortalModal>, 'children'> & { children?: unknown }) => ReactElement;

/**
 * Closing a modal is local state. A scrim click, Escape, Close and Cancel call
 * `onClose` and nothing else: no router.push, router.replace or history entry,
 * so the page under the modal is the page the user comes back to.
 */
type Call = { via: string; args: unknown[] };
let calls: Call[] = [];
const record = (via: string) => (...args: unknown[]) => { calls.push({ via, args }); };
const router = {
  push: record('router.push'),
  replace: record('router.replace'),
  back: record('router.back'),
  forward: record('router.forward'),
  refresh: record('router.refresh'),
  prefetch: () => undefined,
};

type Way = 'scrim' | 'escape' | 'close' | 'cancel';
const WAYS: Way[] = ['scrim', 'escape', 'close', 'cancel'];

describe('closing a modal never changes the route', () => {
  let root: Root | null = null;
  let document: TestDoc;

  beforeEach(() => {
    calls = [];
    document = installDom(router);
  });
  afterEach(async () => {
    await act(async () => {
      root?.unmount();
    });
    root = null;
  });

  async function mount(element: ReactElement) {
    const container = document.createElement('div');
    document.body.appendChild(container);
    await act(async () => {
      root = createRoot(container as unknown as Element);
      root.render(element);
    });
    return container;
  }

  async function closeBy(way: Way) {
    const scrim = find(document.body, (node) => node.attributes['data-portal-scrim'] !== undefined);
    assert.ok(scrim, 'the modal is open');
    await act(async () => {
      if (way === 'scrim') scrim.dispatchEvent(domEvent('click', scrim));
      if (way === 'escape') document.dispatchEvent(domEvent('keydown', document, 'Escape'));
      if (way === 'close') {
        const close = find(scrim, (node) => node.attributes['data-testid'] === 'portal-modal-close');
        assert.ok(close, 'Close button');
        close.dispatchEvent(domEvent('click', close));
      }
      if (way === 'cancel') {
        const cancel = find(scrim, (node) => node.nodeName === 'BUTTON' && textOf(node) === 'Cancel');
        assert.ok(cancel, 'Cancel button');
        cancel.dispatchEvent(domEvent('click', cancel));
      }
    });
  }

  function Single() {
    const [open, setOpen] = useState(true);
    return open
      ? createElement(Modal, {
          label: 'New project',
          header: 'default',
          showFooter: true,
          onConfirm: () => undefined,
          onClose: () => {
            calls.push({ via: 'onClose', args: [] });
            setOpen(false);
          },
        }, createElement('p', null, 'Body'))
      : createElement('p', null, 'closed');
  }

  function Stacked() {
    const [open, setOpen] = useState(true);
    const onClose = () => {
      calls.push({ via: 'onClose', args: [] });
      setOpen(false);
    };
    return createElement(PortalModalStack, {
      frames: [{
        key: 'task',
        open,
        node: createElement(Modal, { label: 'Task', header: 'default', showFooter: true, onClose }, createElement('p', null, 'Task body')),
      }],
    });
  }

  for (const way of WAYS) {
    it(`PortalModal: ${way} calls only onClose`, async () => {
      const container = await mount(createElement(Single));
      await closeBy(way);
      assert.deepEqual(calls.map((call) => call.via), ['onClose']);
      assert.match(textOf(container), /closed/);
    });

    it(`PortalModalStack frame: ${way} calls only onClose`, async () => {
      await mount(createElement(Stacked));
      await closeBy(way);
      assert.deepEqual(calls.map((call) => call.via), ['onClose']);
    });
  }

  it('PortalModal and PortalModalStack hold no router or history call', () => {
    const source = readFileSync(new URL('./PortalModal.tsx', import.meta.url), 'utf8');
    assert.equal(source.includes('next/navigation'), false);
    assert.equal(/\bhistory\.|\blocation\.|useRouter/.test(source), false);
  });
});

describe('modal callers close without navigating', () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const files = walk(root).filter((file) => file.endsWith('.tsx') && readFileSync(file, 'utf8').includes('<PortalModal'));
  // The task dialog restores its origin route on close (TaskDetailModal and
  // the task return helpers). Search navigates only when a hit is chosen.
  const ROUTED = new Set(['tasks/TaskDetailModal.tsx', 'search/PortalSearch.tsx', 'projects/RunnerPairLink.tsx']);

  it('finds the known callers', () => {
    const names = files.map((file) => file.slice(root.length));
    for (const known of [
      'projects/DeployModal.tsx',
      'projects/GrillSessionModal.tsx',
      'projects/DesignChangesDialog.tsx',
      'projects/NewProjectControl.tsx',
      'tasks/NewTaskControl.tsx',
      'resources/ResourceEditorSheet.tsx',
      'search/PortalSearch.tsx',
      'pages/TeamInvites.tsx',
      'projects/RunnerPairLink.tsx',
    ]) assert.ok(names.includes(known), known);
  });

  it('no other caller uses the router or pushes history', () => {
    for (const file of files) {
      const name = file.slice(root.length);
      if (ROUTED.has(name)) continue;
      const source = readFileSync(file, 'utf8');
      assert.equal(/useRouter\(|router\.(push|replace|back)|history\.(pushState|replaceState|back)|location\.(assign|replace)\(/.test(source.replace(/window\.location\.assign\(MAC_APP_DOWNLOAD_PATH\)/g, '')), false, name);
    }
  });

  it('search closes by dropping only its own ?q= in place', () => {
    const source = readFileSync(new URL('../search/PortalSearch.tsx', import.meta.url), 'utf8');
    const close = source.slice(source.indexOf('const close = useCallback'), source.indexOf('const loadRecents'));
    assert.match(close, /clearSearchParam\('q'\)/);
    assert.equal(/router\./.test(close), false);
  });

  it('the runner pair link clears only its own query on the same path, without scrolling', () => {
    assert.equal(runnerPairCloseHref('/projects/warehaus', `${RUNNER_PAIR_QUERY}=K7QM-4XPA`), '/projects/warehaus');
    assert.equal(runnerPairCloseHref('/', `tab=activity&${RUNNER_PAIR_QUERY}=K7QM-4XPA&q=x`), '/?tab=activity&q=x');
    const source = readFileSync(new URL('../projects/RunnerPairLink.tsx', import.meta.url), 'utf8');
    assert.match(source, /router\.replace\(runnerPairCloseHref\(pathname, params\.toString\(\)\), \{ scroll: false \}\)/);
    assert.equal((source.match(/router\.(push|replace)/g) ?? []).length, 1);
  });
});

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

type TestNode = {
  nodeType: number;
  nodeName: string;
  tagName?: string;
  childNodes: TestNode[];
  children: TestNode[];
  style: Record<string, unknown>;
  attributes: Record<string, string>;
  parentNode: TestNode | null;
  parentElement: TestNode | null;
  ownerDocument: TestDoc | null;
  textContent: string;
  namespaceURI: string;
  nextSibling: TestNode | null;
  listeners: Record<string, Array<(event: EventLike) => void>>;
  setAttribute: (name: string, value: string) => void;
  getAttribute: (name: string) => string | null;
  removeAttribute: (name: string) => void;
  hasAttribute: (name: string) => boolean;
  appendChild: (child: TestNode) => TestNode;
  removeChild: (child: TestNode) => TestNode;
  insertBefore: (child: TestNode, before: TestNode | null) => TestNode;
  addEventListener: (type: string, fn: (event: EventLike) => void) => void;
  removeEventListener: (type: string, fn: (event: EventLike) => void) => void;
  dispatchEvent: (event: EventLike) => boolean;
  contains: (node: TestNode | null) => boolean;
  focus: () => void;
  querySelector: (selector: string) => TestNode | null;
  querySelectorAll: (selector: string) => TestNode[];
};

type TestDoc = TestNode & {
  createElement: (tag: string) => TestNode;
  createElementNS: (ns: string, tag: string) => TestNode;
  createTextNode: (text: string) => TestNode;
  body: TestNode;
  activeElement: TestNode | null;
};

type EventLike = {
  type: string;
  key?: string;
  bubbles: boolean;
  defaultPrevented: boolean;
  cancelBubble?: boolean;
  target: TestNode | null;
  currentTarget: TestNode | null;
  preventDefault: () => void;
  stopPropagation: () => void;
};

function domEvent(type: string, target: TestNode, key?: string): EventLike {
  return {
    type,
    key,
    bubbles: true,
    defaultPrevented: false,
    target,
    currentTarget: null,
    preventDefault() { this.defaultPrevented = true; },
    stopPropagation() { this.cancelBubble = true; },
  };
}

function createNode(tag: string): TestNode {
  const node: TestNode = {
    nodeType: tag === '#text' ? 3 : 1,
    nodeName: tag.toUpperCase(),
    tagName: tag === '#text' ? undefined : tag.toUpperCase(),
    childNodes: [],
    children: [],
    style: {
      setProperty(name: string, value: string) { (this as Record<string, unknown>)[name] = value; },
      getPropertyValue(name: string) { return String((this as Record<string, unknown>)[name] ?? ''); },
    },
    attributes: {},
    parentNode: null,
    parentElement: null,
    ownerDocument: null,
    textContent: '',
    namespaceURI: 'http://www.w3.org/1999/xhtml',
    nextSibling: null,
    listeners: {},
    setAttribute(name, value) { this.attributes[name] = String(value); },
    getAttribute(name) { return this.attributes[name] ?? null; },
    removeAttribute(name) { delete this.attributes[name]; },
    hasAttribute(name) { return name in this.attributes; },
    appendChild(child) {
      child.parentNode?.removeChild(child);
      child.parentNode = this;
      child.parentElement = this.nodeType === 1 ? this : null;
      this.childNodes.push(child);
      if (child.nodeType === 1) this.children.push(child);
      return child;
    },
    removeChild(child) {
      this.childNodes = this.childNodes.filter((item) => item !== child);
      this.children = this.children.filter((item) => item !== child);
      child.parentNode = null;
      child.parentElement = null;
      return child;
    },
    insertBefore(child, before) {
      child.parentNode?.removeChild(child);
      child.parentNode = this;
      child.parentElement = this.nodeType === 1 ? this : null;
      const index = before ? this.childNodes.indexOf(before) : -1;
      if (index < 0) this.childNodes.push(child);
      else this.childNodes.splice(index, 0, child);
      if (child.nodeType === 1) this.children = this.childNodes.filter((item) => item.nodeType === 1);
      return child;
    },
    addEventListener(type, fn) {
      this.listeners[type] = this.listeners[type] ?? [];
      this.listeners[type].push(fn);
    },
    removeEventListener(type, fn) {
      this.listeners[type] = (this.listeners[type] ?? []).filter((item) => item !== fn);
    },
    dispatchEvent(event) {
      event.target = event.target ?? this;
      for (const fn of [...(this.listeners[event.type] ?? [])]) {
        event.currentTarget = this;
        fn(event);
      }
      if (event.bubbles && !event.cancelBubble && this.parentNode) this.parentNode.dispatchEvent(event);
      return true;
    },
    contains(other) {
      if (!other) return false;
      if (other === this) return true;
      return this.childNodes.some((child) => child.contains(other));
    },
    focus() {
      if (this.ownerDocument) this.ownerDocument.activeElement = this;
    },
    querySelector() { return null; },
    querySelectorAll() { return []; },
  };
  return node;
}

function installDom(mockRouter: typeof router): TestDoc {
  const document = createNode('#document') as TestDoc;
  document.nodeType = 9;
  document.createElement = (tag) => {
    const node = createNode(tag);
    node.ownerDocument = document;
    return node;
  };
  document.createElementNS = (_ns, tag) => document.createElement(tag);
  document.createTextNode = (text) => {
    const node = createNode('#text');
    node.textContent = text;
    node.ownerDocument = document;
    return node;
  };
  document.body = document.createElement('body');
  document.activeElement = null;
  // Any route change would land here: the mocked router and the History API.
  const history = {
    pushState: (...args: unknown[]) => calls.push({ via: 'history.pushState', args }),
    replaceState: (...args: unknown[]) => calls.push({ via: 'history.replaceState', args }),
    back: () => calls.push({ via: 'history.back', args: [] }),
    forward: () => calls.push({ via: 'history.forward', args: [] }),
    go: (...args: unknown[]) => calls.push({ via: 'history.go', args }),
  };
  const location = {
    href: 'http://portal.test/projects/warehaus',
    pathname: '/projects/warehaus',
    search: '',
    hash: '',
    assign: (...args: unknown[]) => calls.push({ via: 'location.assign', args }),
    replace: (...args: unknown[]) => calls.push({ via: 'location.replace', args }),
  };
  const view = {
    document,
    history,
    location,
    router: mockRouter,
    HTMLElement: function HTMLElement() {},
    HTMLIFrameElement: function HTMLIFrameElement() {},
    Element: function Element() {},
    SVGElement: function SVGElement() {},
    Node: function Node() {},
    scrollY: 0,
    scrollTo: (...args: unknown[]) => calls.push({ via: 'window.scrollTo', args }),
    addEventListener() {},
    removeEventListener() {},
    requestAnimationFrame: (callback: () => void) => setTimeout(callback, 0),
    cancelAnimationFrame: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
    getSelection: () => null,
  };
  (document as TestDoc & { defaultView: typeof view }).defaultView = view;
  const target = globalThis as Record<string, unknown>;
  target.window = view;
  target.document = document;
  target.HTMLElement = view.HTMLElement;
  target.HTMLIFrameElement = view.HTMLIFrameElement;
  target.Element = view.Element;
  target.SVGElement = view.SVGElement;
  target.Node = view.Node;
  target.IS_REACT_ACT_ENVIRONMENT = true;
  return document;
}

function find(node: TestNode, match: (node: TestNode) => boolean): TestNode | null {
  if (node.nodeType === 1 && match(node)) return node;
  for (const child of node.childNodes) {
    const found = find(child, match);
    if (found) return found;
  }
  return null;
}

function textOf(node: TestNode): string {
  if (node.childNodes.length > 0) return node.childNodes.map((child) => textOf(child)).join('');
  return node.textContent ?? '';
}
