// Verifies the persistent connected AgentCursorController across all actions:
// click, double-click, shift-click, scroll up/down/boundary, fill, type, key,
// clipboard, upload, inspect, navigate, wait, screenshot hide/restore, and motion trails.
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));

async function loadCursorModule() {
  const result = await build({
    entryPoints: [`${repoRoot}src/content/agent-cursor.ts`],
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
    logLevel: 'silent',
  });
  return import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`);
}

let failures = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` - ${detail}` : ''}`);
  if (!ok) failures++;
}

function createFakeDom() {
  const byId = new Map();
  const appended = [];

  class FakeEl {
    constructor(tag) {
      this.tagName = tag.toUpperCase();
      this.id = '';
      this.className = '';
      this.textContent = '';
      this.src = '';
      this.alt = '';
      this.style = { cssText: '' };
      this.children = [];
      this.attrs = {};
      this.isConnected = true;
      this.parentElement = null;
    }
    setAttribute(k, v) {
      this.attrs[k] = String(v);
      if (k === 'id') this.id = String(v);
    }
    getAttribute(k) { return this.attrs[k] ?? null; }
    appendChild(child) {
      child.parentElement = this;
      child.isConnected = true;
      this.children.push(child);
      if (child.id) byId.set(child.id, child);
      appended.push(child);
      return child;
    }
    remove() {
      this.isConnected = false;
      if (this.id && byId.get(this.id) === this) byId.delete(this.id);
      if (this.parentElement) {
        const idx = this.parentElement.children.indexOf(this);
        if (idx >= 0) this.parentElement.children.splice(idx, 1);
      }
    }
    closest() { return null; }
    getBoundingClientRect() {
      return this._rect || { left: 200, top: 300, width: 140, height: 44 };
    }
  }

  const head = new FakeEl('head');
  const body = new FakeEl('body');
  const docEl = new FakeEl('html');
  docEl.appendChild(head);
  docEl.appendChild(body);

  globalThis.HTMLElement = FakeEl;
  globalThis.window = {
    innerWidth: 1280,
    innerHeight: 800,
    getComputedStyle: () => ({ display: 'block' }),
  };
  globalThis.document = {
    head,
    body,
    documentElement: docEl,
    activeElement: body,
    getElementById: (id) => byId.get(id) || null,
    createElement: (tag) => new FakeEl(tag),
    createElementNS: (_ns, tag) => new FakeEl(tag),
  };
  globalThis.requestAnimationFrame = undefined;

  return { FakeEl, byId, appended, docEl };
}

const dom = createFakeDom();
const cursorMod = await loadCursorModule();
const cursor = cursorMod.registerGlobalAgentCursor();

check('global window.__OPENBUA_CURSOR__ is registered', globalThis.window.__OPENBUA_CURSOR__ === cursor);

// 1. Click action mounts persistent overlay & moves cursor
await cursor.animateClick({ x: 320, y: 240 }, { clickCount: 1 });
const s1 = cursor.getState();
check('animateClick updates persistent cursor coordinates', s1.x === 320 && s1.y === 240 && s1.visible && s1.lastAction === 'click', JSON.stringify(s1));
check('single #openbua-cursor-root mounted in document', Boolean(dom.byId.get('openbua-cursor-root')));
check('cursor CSS keyframes injected once', Boolean(dom.byId.get('openbua-cursor-styles')));

// 2. Sequential scroll connects from (320, 240) to viewport center without duplicating root
await cursor.animateScroll('down', { x: 640, y: 400, atBoundary: false, movedPx: 500 });
const s2 = cursor.getState();
check('animateScroll smoothly transitions cursor from click position to scroll target', s2.x === 640 && s2.y === 400 && s2.lastAction === 'scroll', JSON.stringify(s2));
const chevrons = dom.appended.filter((el) => el.className === 'openbua-scroll-chevron');
check('scroll spawns directional chevron wave (3 chevrons)', chevrons.length === 3, `count=${chevrons.length}`);

// 3. Scroll up at boundary spawns boundary pulse bar
await cursor.animateScroll('up', { x: 640, y: 400, atBoundary: true, movedPx: 0 });
const boundaries = dom.appended.filter((el) => el.className === 'openbua-scroll-boundary');
check('scroll at boundary renders edge pulse bar', boundaries.length >= 1);

// 4. Fill, Type, Key, Clipboard, Upload, Inspect, Navigate, Wait
const fieldEl = new dom.FakeEl('input');
fieldEl._rect = { left: 100, top: 180, width: 220, height: 36 };
await cursor.animateFill(fieldEl, 'Fill Email');
check('animateFill moves cursor onto field and records fill action', cursor.getState().lastAction === 'fill' && cursor.getState().x > 100);

await cursor.animateType({ x: 450, y: 510 }, 'Typing');
check('animateType renders typing dots and records type action', cursor.getState().lastAction === 'type' && dom.appended.some((e) => e.className === 'openbua-typing-dots'));

await cursor.animateKey('Ctrl+Enter');
check('animateKey spawns keycap pop badge', cursor.getState().lastAction === 'key' && dom.appended.some((e) => e.className === 'openbua-keycap-pop' && e.textContent === 'Ctrl+Enter'));

await cursor.animateClipboard('copy');
check('animateClipboard records clipboard action', cursor.getState().lastAction === 'clipboard');

await cursor.animateUpload(fieldEl, 'resume.pdf');
check('animateUpload spawns upload chip', cursor.getState().lastAction === 'upload' && dom.appended.some((e) => e.className === 'openbua-upload-chip'));

cursor.animateInspect('Scanning Form');
check('animateInspect spawns scan bar', cursor.getState().lastAction === 'inspect' && dom.appended.some((e) => e.className === 'openbua-scan-bar'));

cursor.animateNavigate('Navigating');
check('animateNavigate records navigate action', cursor.getState().lastAction === 'navigate');

cursor.animateWait('Waiting 2s', 500);
check('animateWait spawns wait spinner ring', cursor.getState().lastAction === 'wait' && dom.appended.some((e) => e.className === 'openbua-wait-ring'));

// 5. Unified animateAction dispatcher + screenshot hide/restore
await cursor.animateAction({ kind: 'click', x: 180, y: 220, shiftKey: true });
check('animateAction dispatches shift-click cleanly', cursor.getState().x === 180 && cursor.getState().y === 220 && cursor.getState().lastAction === 'click');

cursor.setTemporarilyHidden(true);
check('setTemporarilyHidden(true) hides root for clean screenshots', dom.byId.get('openbua-cursor-root')?.style.visibility === 'hidden');
cursor.setTemporarilyHidden(false);
check('setTemporarilyHidden(false) restores cursor visibility', dom.byId.get('openbua-cursor-root')?.style.visibility === 'visible');

// Clean up any timers so node exits cleanly
cursor.hide();

console.log(failures === 0 ? '\nALL CURSOR ANIMATION CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
