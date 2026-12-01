// Verifies the smooth scroll engine, scroll_up / scroll_down tools, direction-aware
// container resolution, overflow-locked documents, boundaries, and inPageScrollPage self-containment.
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));

async function loadModule(relPath) {
  const result = await build({
    entryPoints: [`${repoRoot}${relPath}`],
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
    logLevel: 'silent',
    plugins: [
      {
        name: 'asset-url',
        setup(b) {
          b.onResolve({ filter: /\?url$/ }, (args) => ({ path: args.path, namespace: 'asset-url' }));
          b.onLoad({ filter: /.*/, namespace: 'asset-url' }, () => ({ contents: 'export default ""', loader: 'js' }));
        },
      },
    ],
  });
  return import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`);
}

let failures = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` - ${detail}` : ''}`);
  if (!ok) failures++;
}

// Minimal DOM environment for scroll-engine tests
function createScrollEnv({
  docOverflow = 'auto',
  docScrollHeight = 2400,
  viewportHeight = 800,
  containers = [],
} = {}) {
  let scrollY = 0;
  const events = [];

  class FakeHTMLElement {
    constructor(opts) {
      this.tagName = (opts.tagName || 'DIV').toUpperCase();
      this.id = opts.id || '';
      this.scrollTop = opts.scrollTop || 0;
      this.scrollHeight = opts.scrollHeight || 500;
      this.clientHeight = opts.clientHeight || 400;
      this.clientWidth = opts.clientWidth || 600;
      this._style = {
        display: 'block',
        visibility: 'visible',
        opacity: '1',
        overflowY: opts.overflowY || 'auto',
        ...(opts.style || {}),
      };
      this._attrs = opts.attrs || {};
      this.parentElement = opts.parentElement || null;
      this._rect = opts.rect || { left: 40, top: 60, width: this.clientWidth, height: this.clientHeight };
      this._children = opts.children || [];
      this.shadowRoot = opts.shadowRoot || null;
      this.style = {};
    }
    getAttribute(k) { return this._attrs[k] ?? null; }
    getBoundingClientRect() { return this._rect; }
    querySelectorAll(sel) {
      if (sel === '*') return this._children;
      return this._children.filter((c) => matches(c, sel));
    }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
    dispatchEvent(ev) { events.push({ target: this.id || this.tagName, type: ev.type }); return true; }
    scrollIntoView() {}
  }

  function matches(el, sel) {
    if (sel.startsWith('#')) return el.id === sel.slice(1);
    if (sel.includes('[data-testid=')) {
      const m = sel.match(/\[data-testid="([^"]+)"\]/);
      return m ? el.getAttribute('data-testid') === m[1] : false;
    }
    if (sel.includes('div, section')) return ['DIV', 'SECTION', 'MAIN', 'ARTICLE', 'ASIDE', 'UL', 'OL'].includes(el.tagName);
    return false;
  }

  const elementList = containers.map((c) => new FakeHTMLElement(c));
  const docEl = new FakeHTMLElement({
    tagName: 'HTML',
    scrollHeight: docScrollHeight,
    clientHeight: viewportHeight,
    overflowY: docOverflow,
  });
  Object.defineProperty(docEl, 'scrollTop', {
    get: () => scrollY,
    set: (v) => { scrollY = Math.max(0, Math.min(Math.max(0, docScrollHeight - viewportHeight), v)); },
  });

  const body = new FakeHTMLElement({
    tagName: 'BODY',
    scrollHeight: docScrollHeight,
    clientHeight: viewportHeight,
    overflowY: docOverflow,
  });

  const fakeDoc = {
    documentElement: docEl,
    body,
    scrollingElement: docEl,
    activeElement: body,
    querySelector: (sel) => elementList.find((e) => matches(e, sel)) || null,
    querySelectorAll: (sel) => (sel === '*' ? elementList : elementList.filter((e) => matches(e, sel))),
  };

  const fakeWin = {
    innerHeight: viewportHeight,
    innerWidth: 1280,
    get scrollY() { return scrollY; },
    get pageYOffset() { return scrollY; },
    scrollTo: (arg1, arg2) => {
      const top = typeof arg1 === 'object' ? arg1.top : arg2;
      scrollY = Math.max(0, Math.min(Math.max(0, docScrollHeight - viewportHeight), Math.round(top)));
    },
    getComputedStyle: (el) => el._style || { display: 'block', visibility: 'visible', opacity: '1', overflowY: 'visible' },
    __OPENBUA_CURSOR__: {
      scrollCalls: [],
      animateScroll(dir, opts) { this.scrollCalls.push({ dir, opts }); return Promise.resolve(); },
      highlightElement() {},
    },
  };

  globalThis.window = fakeWin;
  globalThis.document = fakeDoc;
  globalThis.HTMLElement = FakeHTMLElement;
  globalThis.Element = FakeHTMLElement;
  globalThis.Event = class Event { constructor(type) { this.type = type; } };
  globalThis.WheelEvent = class WheelEvent { constructor(type, init) { this.type = type; Object.assign(this, init); } };
  globalThis.KeyboardEvent = class KeyboardEvent { constructor(type, init) { this.type = type; Object.assign(this, init); } };
  // Execute scroll synchronously in unit tests
  globalThis.requestAnimationFrame = undefined;

  return { fakeWin, fakeDoc, elementList, events, getScrollY: () => scrollY, setScrollY: (v) => { scrollY = v; } };
}

const scrollEngine = await loadModule('src/content/scroll-engine.ts');

// 1. Standard window scrolling both down and up
{
  const env = createScrollEnv({ docOverflow: 'auto', docScrollHeight: 2400, viewportHeight: 800 });
  const down1 = await scrollEngine.scrollPageSmart({ direction: 'down' });
  check('window scroll down moves by 75% viewport (600px)', down1.success && down1.movedPx === 600 && down1.afterTop === 600, JSON.stringify(down1));
  check('window scroll down invokes connected cursor scroll animation', env.fakeWin.__OPENBUA_CURSOR__.scrollCalls.length >= 1);

  const down2 = await scrollEngine.scrollPageSmart({ direction: 'down', amount: 1200 });
  check('window scroll down clamps at maxScroll (1600) and flags atBottom', down2.afterTop === 1600 && down2.atBottom === true && down2.progressPercent === 100, JSON.stringify(down2));

  const atBottomAgain = await scrollEngine.scrollPageSmart({ direction: 'down' });
  check('scrolling down at bottom reports Already at the bottom', atBottomAgain.movedPx === 0 && /Already at the bottom/i.test(atBottomAgain.message), atBottomAgain.message);

  const up1 = await scrollEngine.scrollPageSmart({ direction: 'up', pages: 0.5 });
  check('window scroll up by 0.5 pages moves -400px cleanly', up1.movedPx === -400 && up1.afterTop === 1200 && !up1.atBottom, JSON.stringify(up1));

  const toTop = await scrollEngine.scrollPageSmart({ direction: 'top' });
  check('window scroll to top returns to 0 with atTop=true', toTop.afterTop === 0 && toTop.atTop === true && toTop.progressPercent === 0, JSON.stringify(toTop));

  const atTopAgain = await scrollEngine.scrollPageSmart({ direction: 'up' });
  check('scrolling up at top reports Already at the top', atTopAgain.movedPx === 0 && /Already at the top/i.test(atTopAgain.message), atTopAgain.message);
}

// 2. Overflow-hidden SPA document picks inner scrollable container instead of stuck window
{
  const env = createScrollEnv({
    docOverflow: 'hidden',
    docScrollHeight: 1000,
    viewportHeight: 800,
    containers: [
      { id: 'app-feed', overflowY: 'overlay', scrollHeight: 3000, clientHeight: 700, clientWidth: 900, scrollTop: 0 },
    ],
  });
  check('isDocumentScrollable returns false when html/body overflowY is hidden', scrollEngine.isDocumentScrollable() === false);
  const res = await scrollEngine.scrollPageSmart({ direction: 'down', amount: 500 });
  check('SPA scrolls inner overlay container when document is overflow-hidden', res.container === '#app-feed' && res.movedPx === 500 && env.elementList[0].scrollTop === 500, JSON.stringify(res));

  const resUp = await scrollEngine.scrollPageSmart({ direction: 'up', amount: 250 });
  check('SPA scrolls inner container back up cleanly', resUp.container === '#app-feed' && resUp.movedPx === -250 && env.elementList[0].scrollTop === 250, JSON.stringify(resUp));
}

// 3. Direction-aware container prioritization (chaining past a container already at its boundary)
{
  const env = createScrollEnv({
    docOverflow: 'auto',
    docScrollHeight: 2600,
    viewportHeight: 800,
    containers: [
      // Focused nested container that is ALREADY at its bottom (scrollTop = 300, max = 300)
      { id: 'inner-box', overflowY: 'auto', scrollHeight: 600, clientHeight: 300, clientWidth: 400, scrollTop: 300 },
    ],
  });
  env.fakeDoc.activeElement = env.elementList[0];
  const resDown = await scrollEngine.scrollPageSmart({ direction: 'down', amount: 400 });
  check('scroll down chains to window when inner container is already at bottom', resDown.container === 'window' && resDown.movedPx === 400, JSON.stringify(resDown));

  const resUp = await scrollEngine.scrollPageSmart({ direction: 'up', amount: 150 });
  check('scroll up uses inner-box when inner-box has room to scroll up', resUp.container === '#inner-box' && resUp.movedPx === -150, JSON.stringify(resUp));
}

// 4. Verify scroll_down, scroll_up, and scroll_page tools exist in createAgentTools
{
  const toolsMod = await loadModule('src/agent/tools.ts');
  const tools = toolsMod.createAgentTools('test_session');
  const names = tools.map((t) => t.name);
  check('scroll_down tool is registered in createAgentTools', names.includes('scroll_down'));
  check('scroll_up tool is registered in createAgentTools', names.includes('scroll_up'));
  check('scroll_page tool remains registered in createAgentTools', names.includes('scroll_page'));
}

// 5. Verify inPageScrollPage in browser-bridge.ts is completely self-contained (zero external refs)
{
  const compiled = await build({
    entryPoints: [`${repoRoot}src/agent/browser-bridge.ts`],
    bundle: false,
    write: false,
    format: 'esm',
    target: 'es2020',
    logLevel: 'silent',
  });
  const text = compiled.outputFiles[0].text;
  const start = text.indexOf('async function inPageScrollPage(');
  check('inPageScrollPage found in compiled browser-bridge.ts', start >= 0);
  if (start >= 0) {
    let i = text.indexOf('(', start);
    let depth = 0;
    for (; i < text.length; i++) {
      if (text[i] === '(') depth++;
      else if (text[i] === ')') { depth--; if (depth === 0) break; }
    }
    const bodyStart = text.indexOf('{', i);
    depth = 0;
    for (i = bodyStart; i < text.length; i++) {
      if (text[i] === '{') depth++;
      else if (text[i] === '}') { depth--; if (depth === 0) break; }
    }
    const fnSrc = text.slice(start, i + 1);
    const env = createScrollEnv({ docOverflow: 'auto', docScrollHeight: 2000, viewportHeight: 800 });
    const rebuilt = new Function(
      'window',
      'document',
      'Element',
      'HTMLElement',
      'Event',
      'WheelEvent',
      'requestAnimationFrame',
      `return (${fnSrc});`
    )(env.fakeWin, env.fakeDoc, globalThis.Element, globalThis.HTMLElement, globalThis.Event, globalThis.WheelEvent, undefined);
    const r1 = await rebuilt('down', '', 500, 0);
    const r2 = await rebuilt('up', '', 200, 0);
    check('serialized inPageScrollPage runs down & up with zero ReferenceError', r1.success && r1.movedPx === 500 && r2.success && r2.movedPx === -200, JSON.stringify({ r1: r1.movedPx, r2: r2.movedPx }));
  }
}

console.log(failures === 0 ? '\nALL SCROLL ENGINE CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
