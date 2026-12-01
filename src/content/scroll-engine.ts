/**
 * OpenBUA Smooth Scroll Engine
 *
 * Fixes container detection, up/down direction awareness, Shadow DOM traversal,
 * modal filtering, smooth rAF scrolling without instant-snap conflicts, and
 * accurate boundary/progress reporting.
 */

export type ScrollDirection = 'up' | 'down' | 'top' | 'bottom' | 'element';

export interface ScrollOptions {
  direction: ScrollDirection;
  selector?: string;
  amount?: number;
  pages?: number;
  durationMs?: number;
}

export interface ScrollMetrics {
  scrollTop: number;
  maxScroll: number;
  clientHeight: number;
  scrollHeight: number;
  atTop: boolean;
  atBottom: boolean;
  progressPercent: number;
}

export interface ScrollResult {
  success: boolean;
  direction: ScrollDirection;
  container: string;
  movedPx: number;
  beforeTop: number;
  afterTop: number;
  maxScroll: number;
  progressPercent: number;
  atTop: boolean;
  atBottom: boolean;
  message: string;
}

function collectRoots(root: ParentNode = document): ParentNode[] {
  const result: ParentNode[] = [root];
  const seen = new Set<ParentNode>([root]);
  const walk = (node: ParentNode) => {
    if (typeof Element !== 'undefined' && node instanceof Element && node.shadowRoot && !seen.has(node.shadowRoot)) {
      seen.add(node.shadowRoot);
      result.push(node.shadowRoot);
      walk(node.shadowRoot);
    }
    const children = typeof (node as any).querySelectorAll === 'function' ? Array.from((node as any).querySelectorAll('*')) : [];
    for (const el of children as Element[]) {
      if (el.shadowRoot && !seen.has(el.shadowRoot)) {
        seen.add(el.shadowRoot);
        result.push(el.shadowRoot);
        walk(el.shadowRoot);
      }
    }
  };
  try {
    walk(root);
  } catch {}
  return result;
}

export function querySelectorDeep<T extends Element = HTMLElement>(selector: string): T | null {
  for (const scope of collectRoots(document)) {
    try {
      const hit = (scope as ParentNode).querySelector<T>(selector);
      if (hit) return hit;
    } catch {}
  }
  return null;
}

export function querySelectorAllDeep<T extends Element = HTMLElement>(selector: string): T[] {
  const seen = new Set<T>();
  const out: T[] = [];
  for (const scope of collectRoots(document)) {
    try {
      const hits = Array.from((scope as ParentNode).querySelectorAll<T>(selector));
      for (const hit of hits) {
        if (!seen.has(hit)) {
          seen.add(hit);
          out.push(hit);
        }
      }
    } catch {}
  }
  return out;
}

function isVisibleContainer(el: HTMLElement | null): boolean {
  if (!el) return false;
  try {
    const style = window.getComputedStyle(el);
    if (
      style.display === 'none' ||
      style.visibility === 'hidden' ||
      style.visibility === 'collapse' ||
      style.opacity === '0'
    ) {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 12 && rect.height > 12;
  } catch {
    return false;
  }
}

export function isScrollableOverflow(overflowY: string | undefined): boolean {
  return overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay';
}

export function isScrollableElement(el: HTMLElement | null, minOverflow = 10): boolean {
  if (!el) return false;
  try {
    const style = window.getComputedStyle(el);
    if (!isScrollableOverflow(style.overflowY)) return false;
    return el.scrollHeight > el.clientHeight + minOverflow;
  } catch {
    return false;
  }
}

export function getDocumentScrollingElement(): HTMLElement {
  return (document.scrollingElement || document.documentElement || document.body) as HTMLElement;
}

export function isDocumentScrollable(minOverflow = 16): boolean {
  try {
    const docEl = document.documentElement;
    const body = document.body;
    const htmlStyle = docEl ? window.getComputedStyle(docEl) : null;
    const bodyStyle = body ? window.getComputedStyle(body) : null;

    const htmlLocked = htmlStyle?.overflowY === 'hidden' || htmlStyle?.overflowY === 'clip';
    const bodyLocked = bodyStyle?.overflowY === 'hidden' || bodyStyle?.overflowY === 'clip';
    if (htmlLocked && (bodyLocked || !bodyStyle || bodyStyle.overflowY === 'visible')) {
      return false;
    }

    const scroller = getDocumentScrollingElement();
    const clientHeight = window.innerHeight || scroller.clientHeight || 0;
    const scrollHeight = Math.max(
      scroller.scrollHeight || 0,
      docEl?.scrollHeight || 0,
      body?.scrollHeight || 0
    );
    return scrollHeight > clientHeight + minOverflow;
  } catch {
    return true;
  }
}

export function getScrollMetrics(container: HTMLElement | Window): ScrollMetrics {
  if (container === window) {
    const scroller = getDocumentScrollingElement();
    const clientHeight = window.innerHeight || scroller.clientHeight || 0;
    const scrollHeight = Math.max(
      scroller.scrollHeight || 0,
      document.documentElement?.scrollHeight || 0,
      document.body?.scrollHeight || 0
    );
    const maxScroll = Math.max(0, scrollHeight - clientHeight);
    const scrollTop = Math.max(0, window.scrollY ?? window.pageYOffset ?? scroller.scrollTop ?? 0);
    const atTop = scrollTop <= 1;
    const atBottom = maxScroll <= 1 || scrollTop >= maxScroll - 2;
    const progressPercent = maxScroll > 0 ? Math.min(100, Math.max(0, Math.round((scrollTop / maxScroll) * 100))) : 100;
    return { scrollTop, maxScroll, clientHeight, scrollHeight, atTop, atBottom, progressPercent };
  }

  const el = container as HTMLElement;
  const clientHeight = el.clientHeight || 0;
  const scrollHeight = el.scrollHeight || 0;
  const maxScroll = Math.max(0, scrollHeight - clientHeight);
  const scrollTop = Math.max(0, el.scrollTop || 0);
  const atTop = scrollTop <= 1;
  const atBottom = maxScroll <= 1 || scrollTop >= maxScroll - 2;
  const progressPercent = maxScroll > 0 ? Math.min(100, Math.max(0, Math.round((scrollTop / maxScroll) * 100))) : 100;
  return { scrollTop, maxScroll, clientHeight, scrollHeight, atTop, atBottom, progressPercent };
}

export function canScrollInDirection(container: HTMLElement | Window, direction: ScrollDirection): boolean {
  if (direction === 'element') return true;
  const metrics = getScrollMetrics(container);
  if (metrics.maxScroll <= 2) return false;
  if (direction === 'up' || direction === 'top') {
    return !metrics.atTop;
  }
  return !metrics.atBottom;
}

/**
 * Resolve an ordered list of scrollable container candidates, prioritizing
 * containers that can genuinely move in the requested direction.
 */
export function resolveScrollableContainers(
  selector?: string,
  direction: ScrollDirection = 'down'
): Array<HTMLElement | Window> {
  const candidates: Array<HTMLElement | Window> = [];
  const pushUnique = (target: HTMLElement | Window | null | undefined) => {
    if (!target) return;
    if (!candidates.includes(target)) {
      candidates.push(target);
    }
  };

  // 1. Explicit selector if provided
  if (selector) {
    const el = querySelectorDeep<HTMLElement>(selector);
    if (el) {
      if (isScrollableElement(el, 8)) {
        pushUnique(el);
      }
      const scrollableChild = Array.from(el.querySelectorAll<HTMLElement>('*')).find((c) =>
        isVisibleContainer(c) && isScrollableElement(c, 8)
      );
      if (scrollableChild) pushUnique(scrollableChild);

      let p = el.parentElement;
      while (p && p !== document.body && p !== document.documentElement) {
        if (isScrollableElement(p, 8)) {
          pushUnique(p);
          break;
        }
        p = p.parentElement;
      }
      pushUnique(el);
      return candidates;
    }
  }

  // 2. Active genuinely visible modal / dialog scroll container (ignoring tiny toasts/banners)
  const dialogs = querySelectorAllDeep<HTMLElement>(
    'div[role="dialog"]:not([aria-hidden="true"]), dialog[open], [aria-modal="true"], .artdeco-modal, .modal'
  ).filter((d) => {
    if (!isVisibleContainer(d)) return false;
    const r = d.getBoundingClientRect();
    return r.width >= 180 && r.height >= 140;
  });

  for (const activeDialog of dialogs) {
    const dialogScrollables = Array.from(activeDialog.querySelectorAll<HTMLElement>('*')).filter(
      (c) => isVisibleContainer(c) && isScrollableElement(c, 16)
    );
    dialogScrollables.sort((a, b) => b.clientHeight * b.clientWidth - a.clientHeight * a.clientWidth);
    for (const sc of dialogScrollables) pushUnique(sc);
    if (isScrollableElement(activeDialog, 16)) {
      pushUnique(activeDialog);
    }
  }

  // 3. Google Docs canvas editor viewport
  const docsEditor = querySelectorDeep<HTMLElement>('.kix-appview-editor');
  if (docsEditor && isVisibleContainer(docsEditor) && docsEditor.scrollHeight > docsEditor.clientHeight + 16) {
    pushUnique(docsEditor);
  }

  // 4. WhatsApp Web active conversation messages panel (#main)
  const mainPane = querySelectorDeep<HTMLElement>('#main');
  if (mainPane && isVisibleContainer(mainPane)) {
    const whatsappSelectors = [
      '#main div[data-testid="conversation-panel-messages"]',
      '#main div[role="application"]',
      '#main .copyable-area > div[tabindex="0"]',
      '#main .copyable-area > div:nth-child(2)',
      '#main .copyable-area > div',
    ];
    for (const sel of whatsappSelectors) {
      const el = querySelectorDeep<HTMLElement>(sel);
      if (el && el.scrollHeight > el.clientHeight + 20) {
        pushUnique(el);
      }
    }
    for (const child of Array.from(mainPane.querySelectorAll<HTMLElement>('*'))) {
      if (isScrollableElement(child, 24)) {
        pushUnique(child);
      }
    }
  }

  // 5. Focused element's scrollable ancestor chain (only if it has meaningful height, to allow scroll chaining)
  const activeEl = document.activeElement as HTMLElement | null;
  if (activeEl && activeEl !== document.body && activeEl !== document.documentElement) {
    let p: HTMLElement | null = activeEl;
    while (p && p !== document.body && p !== document.documentElement) {
      if (isVisibleContainer(p) && isScrollableElement(p, 16) && p.clientHeight >= 100) {
        pushUnique(p);
      }
      p = p.parentElement;
    }
  }

  // 6. Common web app chat, feed, and workspace scrollers
  const commonAppSelectors = [
    '#pane-side',
    'div[data-testid="chat-list"]',
    '[data-qa="slack_kit_scrollbar"]',
    '[data-qa="message_pane"]',
    '[class*="messagesWrapper"]',
    '[class*="chatContent"]',
    '.messages-container',
    '#comments #contents',
    'ytd-item-section-renderer #contents',
    '[role="feed"]',
    '[role="log"]',
    'main',
  ];
  for (const sel of commonAppSelectors) {
    const el = querySelectorDeep<HTMLElement>(sel);
    if (el && isVisibleContainer(el) && isScrollableElement(el, 20)) {
      pushUnique(el);
    }
  }

  // 7. Main document window (if genuinely scrollable and not overflow-locked)
  if (isDocumentScrollable(16)) {
    pushUnique(window);
  }

  // 8. Largest visible scrollable container across document + open shadow roots
  const allContainers = querySelectorAllDeep<HTMLElement>('div, section, main, article, aside, ul, ol')
    .filter((el) => {
      if (el.clientHeight < 140 || el.clientWidth < 140) return false;
      if (!isVisibleContainer(el)) return false;
      return isScrollableElement(el, 24);
    })
    .sort((a, b) => b.clientHeight * b.clientWidth - a.clientHeight * a.clientWidth);

  for (const el of allContainers.slice(0, 5)) {
    pushUnique(el);
  }

  // Always include window as final fallback
  pushUnique(window);

  // Direction-aware prioritization: put containers that CAN move in `direction` first,
  // preserving their relative priority order.
  const movable = candidates.filter((c) => canScrollInDirection(c, direction));
  const atEdge = candidates.filter((c) => !canScrollInDirection(c, direction));
  return [...movable, ...atEdge];
}
