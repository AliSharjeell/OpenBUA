import { getBrowserWindowId, assertOwnedTab } from './window-context';
import { inspectAutocomplete } from './autocomplete';
import {inPageCompletedFields,mergeCompletedFields} from './native-field-state';
import { captureScheduled } from './screenshot-capture';
import { writeRedditDraft } from './reddit-editor';
import { PageFormSummary, FormElementDescriptor, FormFillResult, UserDocument } from '../types';
import { loadGlobalMemories, loadTabMemories, getActiveSessionIdState } from '../services/storage';
import { tryLoadFileFromLocalPath, extractTextWithVlm } from '../services/pdf-parser';
import { attemptVisibleCaptcha } from './captcha-auto';
import { injectFileIntoTab, resolveFileSource, type FileSource } from './file-injection';
import { imageDimensions, mapScreenshotPoint, sameScreenshotViewport, type ScreenshotGeometry, type ScreenshotViewport } from './screenshot-coordinates';

const screenshotGeometry = new Map<number, ScreenshotGeometry>();
export function getScreenshotGeometry(tabId: number) { return screenshotGeometry.get(tabId); }
async function readScreenshotViewport(tabId: number): Promise<ScreenshotViewport> {
  const [result] = await chrome.scripting.executeScript({ target: { tabId }, func: () => ({ width: innerWidth, height: innerHeight,
    devicePixelRatio, scrollX, scrollY, scale: visualViewport?.scale || 1, url: location.href }) });
  if (!result?.result) throw new Error('Cannot verify the screenshot viewport.');
  return { ...result.result, documentId: result.documentId };
}
export async function resolveScreenshotClick(tabId: number, x: number, y: number) {
  const geometry = screenshotGeometry.get(tabId);
  if (!geometry) throw new Error('No verified screenshot geometry for this tab. Inspect DOM controls first; use a screenshot only when needed.');
  return { ...mapScreenshotPoint(geometry, await readScreenshotViewport(tabId), x, y), viewport: geometry.viewport };
}


export interface TabInfo {
  id: number;
  title: string;
  url: string;
  active: boolean;
  favIconUrl?: string;
}

const myExtensionId = typeof chrome !== 'undefined' ? chrome.runtime?.id || '' : '';

export function isExtensionPage(tab?: chrome.tabs.Tab | null): boolean {
  if (!tab) return true;
  const url = tab.url || tab.pendingUrl || '';
  if (!url) return false;
  return (
    url.startsWith('chrome-extension://') &&
    (url.includes(myExtensionId) || url.includes('sidepanel.html'))
  );
}

export async function getActiveTab(timeoutMs = 1500): Promise<chrome.tabs.Tab | null> {
  if (typeof chrome === 'undefined' || !chrome.tabs) {
    return null;
  }
  const windowId = getBrowserWindowId();
  if (windowId !== undefined) {
    return Promise.race([chrome.tabs.query({ windowId, active: true }).then(tabs => tabs.find(t => !isExtensionPage(t)) || null).catch(() => null), new Promise<null>(resolve => setTimeout(() => resolve(null), timeoutMs))]);
  }
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      resolve(null);
    }, timeoutMs);

    const safeResolve = (tab: chrome.tabs.Tab | null) => {
      clearTimeout(timer);
      resolve(tab);
    };

    // 1. In Side Panel (Chrome), lastFocusedWindow targets the main browser window tab
    chrome.tabs.query({ active: true, lastFocusedWindow: true }, (tabs) => {
      const validLast = (tabs || []).find((t) => !isExtensionPage(t));
      if (validLast) {
        return safeResolve(validLast);
      }

      // 2. In Arc Browser or floating window mode, query normal browser windows
      chrome.tabs.query({ active: true, windowType: 'normal' }, (normalTabs) => {
        const validNormal = (normalTabs || []).find((t) => !isExtensionPage(t));
        if (validNormal) {
          return safeResolve(validNormal);
        }

        // 3. Fallback: query any active non-extension tab
        chrome.tabs.query({ active: true }, (tabs3) => {
          const validAnyActive = (tabs3 || []).find((t) => !isExtensionPage(t));
          if (validAnyActive) {
            return safeResolve(validAnyActive);
          }

          // 4. Last resort: any non-extension tab in the browser
          chrome.tabs.query({}, (allTabs) => {
            const anyValid = (allTabs || []).find((t) => !isExtensionPage(t));
            safeResolve(anyValid || null);
          });
        });
      });
    });
  });
}

export async function ensureContentScriptInjected(tabId: number, timeoutMs = 2500): Promise<boolean> {
  if (typeof chrome === 'undefined' || !chrome.scripting) {
    return false;
  }
  return Promise.race([
    (async () => {
      try {
        const check = await chrome.scripting.executeScript({
          target: { tabId },
          func: () => Boolean((window as any).__OPENBUA_CONTENT_SCRIPT_INITIALIZED__),
        });
        if (check && check[0] && check[0].result) {
          return true; // Already alive; avoid duplicate injection
        }
        await chrome.scripting.executeScript({
          target: { tabId },
          files: ['content.js'],
        });
        await new Promise((r) => setTimeout(r, 100));
        return true;
      } catch (e: any) {
        console.warn('[OpenBUA] Content script injection notice:', e?.message || e);
        return false;
      }
    })(),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), timeoutMs)),
  ]);
}

export async function sendMessageToTab<T = any>(tabId: number, message: any, timeoutMs = 3000): Promise<T> {
  if (typeof chrome === 'undefined' || !chrome.tabs) {
    throw new Error('Chrome extension APIs not available in current environment');
  }

  await assertOwnedTab(tabId);
  return new Promise((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      settled = true;
      clearTimeout(timer);
    };

    const timer = setTimeout(() => {
      if (!settled) {
        cleanup();
        reject(new Error(`Timeout waiting for response from tab ${tabId} (${timeoutMs}ms)`));
      }
    }, timeoutMs);

    try {
      chrome.tabs.sendMessage(tabId, message, async (response) => {
        if (settled) return;

        if (chrome.runtime.lastError) {
          if (message.action === 'CLICK_ELEMENT' && !/receiving end does not exist/i.test(chrome.runtime.lastError.message || '')) {
            cleanup();
            reject(new Error('Click response lost'));
            return;
          }
          // Tab might not have content script yet; try injecting once
          try {
            const injected = await ensureContentScriptInjected(tabId, 2000);
            if (injected && !settled) {
              chrome.tabs.sendMessage(tabId, message, (retryResponse) => {
                if (settled) return;
                cleanup();
                if (chrome.runtime.lastError) {
                  reject(new Error(chrome.runtime.lastError.message));
                } else {
                  resolve(retryResponse);
                }
              });
              return;
            }
          } catch {
            // ignore
          }

          if (!settled) {
            cleanup();
            reject(new Error(chrome.runtime.lastError.message));
          }
        } else {
          cleanup();
          resolve(response);
        }
      });
    } catch (e: any) {
      if (!settled) {
        cleanup();
        reject(e);
      }
    }
  });
}

// In-page fallback script for direct DOM inspection without relying on message ports
function inPageInspectForm(containerSelector?: string): PageFormSummary {
  function createDomQuery(root: ParentNode = document) {
    function roots(node: ParentNode): ParentNode[] {
      const result: ParentNode[] = [node];
      if (node instanceof Element && node.shadowRoot) result.push(...roots(node.shadowRoot));
      for (const host of Array.from(node.querySelectorAll('*'))) {
        if (host.shadowRoot) result.push(...roots(host.shadowRoot));
      }
      return result;
    }
    return {
      querySelectorAll<T extends Element = Element>(selector: string): T[] {
        return [...new Set(roots(root).flatMap(scope => Array.from(scope.querySelectorAll<T>(selector))))];
      },
      querySelector<T extends Element = Element>(selector: string): T | null {
        for (const scope of roots(root)) {
          const element = scope.querySelector<T>(selector);
          if (element) return element;
        }
        return null;
      },
      shadowText(): string {
        const text = roots(root).filter(scope => scope instanceof ShadowRoot).flatMap(scope =>
          Array.from(scope.querySelectorAll<HTMLElement>('h1,h2,h3,h4,label,p,button,input,textarea,[role="dialog"],[role="button"]'))
            .filter(el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden' && getComputedStyle(el).display !== 'none')
            .map(el => el.innerText?.trim() || el.getAttribute('aria-label') || el.getAttribute('placeholder') || '')
            .filter(Boolean));
        return [...new Set(text)].join('\n').slice(0, 8000);
      },
    };
  }

  const dom = createDomQuery();
  // Self-contained because this function is serialized into the page.
  function generateRefId(el: HTMLElement): string {
    const existing = el.getAttribute('data-autoform-ref');
    if (existing && /^(?:af_(?:btn_)?\d+|jobref_[a-f0-9]{12}|choice_\d+)$/.test(existing) && dom.querySelector(`[data-autoform-ref="${existing}"]`) === el) return existing;
    let counter = Number(document.documentElement.getAttribute('data-autoform-counter')) || 0;
    dom.querySelectorAll('[data-autoform-ref]').forEach(node => {
      counter = Math.max(counter, Number(node.getAttribute('data-autoform-ref')?.match(/^af_(?:btn_)?(\d+)$/)?.[1]) || 0);
    });
    const refId = `af_${counter + 1}`;
    document.documentElement.setAttribute('data-autoform-counter', String(counter + 1));
    el.setAttribute('data-autoform-ref', refId);
    return refId;
  }

  let root: ParentNode = document;
  if (containerSelector) {
    const customRoot = dom.querySelector(containerSelector);
    if (customRoot) root = customRoot;
  }

  const scopedDom = createDomQuery(root);
  const rawElements = Array.from(scopedDom.querySelectorAll<HTMLElement>(
    'input:not([type="hidden"]), textarea, select, [contenteditable="true"], [contenteditable=""], [role="textbox"], [role="combobox"], [role="checkbox"]'
  ));

  // Prioritize active dialogs / modals
  const elements = rawElements.sort((a, b) => {
    const aInDialog = a.closest('[role="dialog"], dialog, .M9, [aria-modal="true"], .modal') ? 1000 : 0;
    const bInDialog = b.closest('[role="dialog"], dialog, .M9, [aria-modal="true"], .modal') ? 1000 : 0;
    const aIsText = a.tagName === 'TEXTAREA' || a.isContentEditable || a.getAttribute('role') === 'textbox' ? 100 : 0;
    const bIsText = b.tagName === 'TEXTAREA' || b.isContentEditable || b.getAttribute('role') === 'textbox' ? 100 : 0;
    return (bInDialog + bIsText) - (aInDialog + aIsText);
  });

  const fields: FormElementDescriptor[] = [];

  elements.forEach((elem) => {
    const tagName = elem.tagName.toLowerCase();
    const type = (elem.getAttribute('type') || (tagName === 'textarea' ? 'textarea' : tagName === 'select' ? 'select' : elem.isContentEditable ? 'contenteditable' : 'text')).toLowerCase();
    if (['submit', 'reset', 'button', 'image'].includes(type)) return;

    const refId = generateRefId(elem);

    // Label lookup
    let label = '';
    for (let parent = elem.parentElement, depth = 0; parent && depth < 5; parent = parent.parentElement, depth++) {
      if (parent.querySelectorAll('input:not([type="hidden"]), textarea, select, [contenteditable="true"]').length !== 1) break;
      const question = Array.from(parent.querySelectorAll('label, h2, h3, h4, h5, p, [class*="label"], [class*="title"]'))
        .find(node => node !== elem && !node.contains(elem) && Boolean(node.compareDocumentPosition(elem) & Node.DOCUMENT_POSITION_FOLLOWING) && Boolean(node.textContent?.trim()));
      const text = question?.textContent?.trim();
      if (text && text.length <= 300) { label = text; break; }
    }
    const labelledBy = elem.getAttribute('aria-labelledby');
    if (!label && labelledBy) {
      const l = document.getElementById(labelledBy);
      if (l) label = l.textContent?.trim() || '';
    }
    if (!label && elem.getAttribute('aria-label')) {
      label = elem.getAttribute('aria-label') || '';
    }
    if (!label && elem.id) {
      try {
        const l = dom.querySelector(`label[for="${CSS.escape(elem.id)}"]`);
        if (l) label = l.textContent?.trim() || '';
      } catch {
        // ignore invalid selector syntax
      }
    }
    if (!label) {
      const parentLabel = elem.closest('label');
      if (parentLabel) label = parentLabel.textContent?.replace(elem.textContent || '', '').trim() || '';
    }
    if (!label && elem.previousElementSibling) {
      const prev = elem.previousElementSibling;
      if (['LABEL', 'SPAN', 'DIV', 'P'].includes(prev.tagName)) {
        label = prev.textContent?.trim().slice(0, 80) || '';
      }
    }

    let value = '';
    let checked: boolean | undefined = undefined;
    let options: Array<{ value: string; label: string; selected: boolean }> | undefined = undefined;

    if (tagName === 'input') {
      const inp = elem as HTMLInputElement;
      if (type === 'checkbox' || type === 'radio') {
        checked = inp.checked;
        value = inp.value || (inp.checked ? 'true' : 'false');
      } else {
        value = inp.value || '';
      }
    } else if (tagName === 'textarea') {
      value = (elem as HTMLTextAreaElement).value || '';
    } else if (tagName === 'select') {
      const sel = elem as HTMLSelectElement;
      value = sel.value || '';
      options = Array.from(sel.options).map((o) => ({
        value: o.value,
        label: o.text.trim(),
        selected: o.selected,
      }));
    } else if (elem.isContentEditable) {
      value = elem.innerText || elem.textContent || '';
    }

    let visible = false;
    if (elem.offsetWidth > 0 || elem.offsetHeight > 0 || elem.getClientRects().length > 0) {
      try {
        visible = window.getComputedStyle(elem).display !== 'none';
      } catch {
        visible = true;
      }
    }

    fields.push({
      refId,
      tagName,
      type,
      id: elem.id || '',
      name: elem.getAttribute('name') || '',
      label,
      placeholder: elem.getAttribute('placeholder') || '',
      value,
      checked,
      required: elem.hasAttribute('required') || elem.getAttribute('aria-required') === 'true',
      disabled: (elem as HTMLInputElement).disabled || false,
      readonly: (elem as HTMLInputElement).readOnly || false,
      isVisible: visible,
      accept: type === 'file' ? elem.getAttribute('accept') || '*/*' : undefined,
      selector: `[data-autoform-ref="${refId}"]`,
      options,
    });
  });

  const buttons: Array<{ refId: string; text: string; type: string; isSubmit: boolean; isNext: boolean; isPrevious: boolean }> = [];
  const rawButtons = Array.from(dom.querySelectorAll<HTMLElement>(
    'button, input[type="submit"], input[type="button"], a[role="button"], [role="button"], [role="tab"], tp-yt-paper-tab, yt-tab-shape, ytd-button-renderer, yt-button-shape'
  )).filter((el) => {
    if (el.closest('.sbdd_a, .sbsb_a, [role="listbox"], #complete-list')) return false;
    if (el.closest('.message-in, .message-out, [data-id*="false_"], [data-id*="true_"], [data-pre-plain-text], .chat-message, [role="row"] .copyable-text')) return false;
    const t = (el.textContent || '').trim();
    if (/^\d{1,2}:\d{2}(?:\s*(?:am|pm))?$/i.test(t)) return false;
    if (t.startsWith('reaction ') && t.includes('View reactions')) return false;
    return true;
  });

  rawButtons.forEach((btn) => {
    const text = (btn.textContent || (btn as HTMLInputElement).value || btn.getAttribute('aria-label') || '').trim();
    if (!text || text.length > 50) return;
    const lower = `${text} ${btn.getAttribute('aria-label') || ''}`.toLowerCase();
    const refId = generateRefId(btn);

    const isTab = btn.getAttribute('role') === 'tab' ||
      btn.tagName.toLowerCase() === 'tp-yt-paper-tab' ||
      btn.tagName.toLowerCase() === 'yt-tab-shape' ||
      lower.includes('popular') ||
      lower.includes('latest') ||
      lower.includes('videos');

    buttons.push({
      refId,
      text,
      type: isTab ? 'tab' : (btn.getAttribute('type') || 'button'),
      isSubmit: lower.includes('submit') || lower.includes('send') || lower.includes('finish') || lower.includes('complete'),
      isNext: lower.includes('next') || lower.includes('continue') || lower.includes('proceed'),
      isPrevious: lower.includes('back') || lower.includes('prev'),
    });
  });

  const stepIndicators: string[] = [];
  dom.querySelectorAll('[class*="step"], [class*="progress"]').forEach((el) => {
    const t = el.textContent?.replace(/\s+/g, ' ').trim();
    if (t && t.length > 3 && t.length < 80 && !stepIndicators.includes(t)) {
      stepIndicators.push(t);
    }
  });

  return {
    title: document.title,
    url: window.location.href,
    fields,
    stepIndicators: stepIndicators.slice(0, 5),
    buttons: buttons.slice(0, 30),
  };
}

// In-page fallback script for directly setting field values in tab
function inPageFillForm(
  assignments: Array<{ refId?: string; selector?: string; value: string; pressEnter?: boolean }>,
  pressEnterAll?: boolean
): {
  successCount: number;
  errors: string[];
  verifications: Array<{
    refId: string;
    selector?: string;
    requestedValue: string;
    actualValue: string;
    verified: boolean;
    elementFound: boolean;
  }>;
} {
  function createDomQuery(root: ParentNode = document) {
    function roots(node: ParentNode): ParentNode[] {
      const result: ParentNode[] = [node];
      if (node instanceof Element && node.shadowRoot) result.push(...roots(node.shadowRoot));
      for (const host of Array.from(node.querySelectorAll('*'))) {
        if (host.shadowRoot) result.push(...roots(host.shadowRoot));
      }
      return result;
    }
    return {
      querySelectorAll<T extends Element = Element>(selector: string): T[] {
        return [...new Set(roots(root).flatMap(scope => Array.from(scope.querySelectorAll<T>(selector))))];
      },
      querySelector<T extends Element = Element>(selector: string): T | null {
        for (const scope of roots(root)) {
          const element = scope.querySelector<T>(selector);
          if (element) return element;
        }
        return null;
      },
      shadowText(): string {
        const text = roots(root).filter(scope => scope instanceof ShadowRoot).flatMap(scope =>
          Array.from(scope.querySelectorAll<HTMLElement>('h1,h2,h3,h4,label,p,button,input,textarea,[role="dialog"],[role="button"]'))
            .filter(el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden' && getComputedStyle(el).display !== 'none')
            .map(el => el.innerText?.trim() || el.getAttribute('aria-label') || el.getAttribute('placeholder') || '')
            .filter(Boolean));
        return [...new Set(text)].join('\n').slice(0, 8000);
      },
    };
  }

  const dom = createDomQuery();
  let successCount = 0;
  const errors: string[] = [];
  const verifications: Array<{
    refId: string;
    selector?: string;
    requestedValue: string;
    actualValue: string;
    verified: boolean;
    elementFound: boolean;
  }> = [];

  for (const item of assignments) {
    let target: HTMLElement | null = null;
    if (item.refId) {
      target = dom.querySelector(`[data-autoform-ref="${CSS.escape(item.refId)}"]`);
      if (!target) {
        target = document.getElementById(item.refId);
      }
      if (!target) {
        target = dom.querySelector(`[name="${CSS.escape(item.refId)}"]`);
      }
    }
    if (!target && item.selector) {
      target = dom.querySelector(item.selector);
    }

    if (!target) {
      errors.push(`Field not found: ${item.refId || item.selector}`);
      verifications.push({
        refId: item.refId || '',
        selector: item.selector,
        requestedValue: item.value,
        actualValue: '',
        verified: false,
        elementFound: false,
      });
      continue;
    }

    try {
      const tagName = target.tagName.toLowerCase();
      const isContentEditable = target.isContentEditable || target.getAttribute('contenteditable') === 'true' || target.getAttribute('role') === 'textbox';

      // Rich text placeholder activation (YouTube, etc.)
      if (isContentEditable || tagName === 'div') {
        const parentBox = target.closest('ytd-commentbox, ytd-comments-header-renderer, #simple-box, .comment-simplebox') || target.parentElement;
        if (parentBox) {
          const placeholder = parentBox.querySelector<HTMLElement>('#simplebox-placeholder, #placeholder, [id*="placeholder"]');
          if (placeholder && placeholder !== target) {
            placeholder.click();
            placeholder.focus();
          }
        }
      }

      target.focus();

      if (tagName === 'input') {
        const input = target as HTMLInputElement;
        const type = (input.getAttribute('type') || 'text').toLowerCase();
        if (type === 'file') {
          try {
            let fileObj: File | null = null;
            const fileData = (item as any).fileData;
            if (fileData?.dataUrl) {
              const parts = fileData.dataUrl.split(',');
              const mime = fileData.mimeType || 'application/octet-stream';
              const bstr = atob(parts[1] || '');
              let n = bstr.length;
              const u8arr = new Uint8Array(n);
              while (n--) u8arr[n] = bstr.charCodeAt(n);
              const defaultName = mime.startsWith('video/') ? 'video.mp4' : mime.startsWith('image/') ? 'image.png' : 'upload.pdf';
              fileObj = new File([u8arr], fileData.fileName || defaultName, { type: mime });
            } else if (item.value && item.value.startsWith('data:')) {
              const parts = item.value.split(',');
              const mimeMatch = parts[0]?.match(/:(.*?);/);
              const mime = mimeMatch ? mimeMatch[1] : 'application/octet-stream';
              const bstr = atob(parts[1] || '');
              let n = bstr.length;
              const u8arr = new Uint8Array(n);
              while (n--) u8arr[n] = bstr.charCodeAt(n);
              const defaultName = mime.startsWith('video/') ? 'video.mp4' : mime.startsWith('image/') ? 'image.png' : 'upload.pdf';
              fileObj = new File([u8arr], fileData?.fileName || defaultName, { type: mime });
            }
            if (fileObj) {
              const dt = new DataTransfer();
              dt.items.add(fileObj);
              input.files = dt.files;
              input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
              input.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
              const dropzone =
                input.closest('.dropzone, [data-testid="dropzone"], [class*="upload"], [class*="drop"], [role="button"]') ||
                dom.querySelector('[data-testid="dropzone"], div[data-dropzone="true"]') ||
                input.parentElement;
              if (dropzone && dropzone !== input) {
                try {
                  dropzone.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, composed: true, dataTransfer: dt }));
                  dropzone.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, composed: true, dataTransfer: dt }));
                  dropzone.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, composed: true, dataTransfer: dt }));
                } catch {}
              }
            }
          } catch (fileErr) {
            console.warn('[AutoForm AI] Error attaching file in fallback:', fileErr);
          }
        } else if (type === 'checkbox' || type === 'radio') {
          const boolVal = item.value === 'true' || item.value === '1' || item.value === 'yes' || item.value === 'on';
          const desc = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'checked');
          if (desc?.set) desc.set.call(input, boolVal);
          else input.checked = boolVal;
        } else {
          const desc = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');
          if (desc?.set) desc.set.call(input, item.value);
          else input.value = item.value;
        }
      } else if (tagName === 'textarea') {
        const desc = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value');
        if (desc?.set) desc.set.call(target, item.value);
        else (target as HTMLTextAreaElement).value = item.value;
      } else if (tagName === 'select') {
        const sel = target as HTMLSelectElement;
        const valLower = item.value.toLowerCase().trim();
        let idx = -1;
        for (let i = 0; i < sel.options.length; i++) {
          const opt = sel.options[i];
          if (opt.value.toLowerCase().trim() === valLower || opt.text.toLowerCase().trim() === valLower || opt.text.toLowerCase().includes(valLower)) {
            idx = i;
            break;
          }
        }
        if (idx >= 0) {
          sel.selectedIndex = idx;
          const desc = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value');
          if (desc?.set) desc.set.call(sel, sel.options[idx].value);
          else sel.value = sel.options[idx].value;
        } else {
          sel.value = item.value;
        }
      } else if (isContentEditable) {
        // Selection replacement and insertText for rich text editors
        target.focus();

        // 1. Clear any existing content cleanly
        const editorRoot = target.getRootNode() as ShadowRoot & { getSelection?: () => Selection | null };
        const sel = editorRoot.getSelection?.() || window.getSelection();
        if (sel) {
          const range = document.createRange();
          range.selectNodeContents(target);
          sel.removeAllRanges();
          sel.addRange(range);
        }
        try {
          document.execCommand('delete', false, undefined);
        } catch {}

        if ((target.innerText || target.textContent || '').trim()) {
          throw new Error('Editor did not clear. No replacement text inserted; inspect the exact editor before retrying.');
        }

        // 2. Insert text via browser's native text insertion command (single clean execution)
        let inserted = false;
        try {
          inserted = document.execCommand('insertText', false, item.value);
        } catch {}

        // Fallback only if execCommand completely failed and element has no children
        if (!inserted && !target.hasChildNodes()) {
          target.textContent = item.value;
        }

        // Always dispatch standard input/change events once
        target.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: item.value }));
        target.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
      } else {
        target.textContent = item.value;
      }

      // Event dispatching
      if (!isContentEditable) {
        try { (window as any).__OPENBUA_CURSOR__?.animateFill?.(target, 'Fill'); } catch {}
        target.dispatchEvent(new Event('focus', { bubbles: true }));
        target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true }));
        target.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: item.value }));
        target.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, cancelable: true }));
        target.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
        target.dispatchEvent(new Event('blur', { bubbles: true }));
      }

      // Some Reddit composers update their dirty state only after an editor
      // transaction. Wake this editor once without Enter or a submit shortcut.
      if (/reddit\.com$/i.test(location.hostname) && /\/comments\//.test(location.pathname) && item.value.trim() && (tagName === 'textarea' || isContentEditable)) {
        let scope: Element = target;
        for (let depth = 0; depth < 6; depth++) {
          const parent = scope.parentElement || (scope.getRootNode() as ShadowRoot).host;
          if (!parent) break;
          scope = parent;
          if (scope.matches('form,shreddit-comment-composer,shreddit-composer')) break;
        }
        const buttons = (root: ParentNode): Element[] => Array.from(root.querySelectorAll('button,input[type="submit"]')).concat(
          Array.from(root.querySelectorAll('*')).flatMap(el => el.shadowRoot ? buttons(el.shadowRoot) : [])
        );
        const ready = buttons(scope).some(button => /^(comment|reply|post)$/i.test((button.textContent || button.getAttribute('value') || '').trim()) && button.getClientRects().length && !button.hasAttribute('disabled') && button.getAttribute('aria-disabled') !== 'true');
        if (!ready) {
          target.focus();
          const event = (key: string, type: string) => target!.dispatchEvent(new KeyboardEvent(type, { key, code: key === ' ' ? 'Space' : 'Backspace', bubbles: true, composed: true }));
          if (tagName === 'textarea') {
            const field = target as HTMLTextAreaElement;
            const end = field.value.length;
            field.setSelectionRange(end, end);
            event(' ', 'keydown'); field.setRangeText(' ', end, end, 'end');
            field.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: ' ' })); event(' ', 'keyup');
            event('Backspace', 'keydown'); field.setRangeText('', end, end + 1, 'end');
            field.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'deleteContentBackward' })); event('Backspace', 'keyup');
          } else {
            const root = target.getRootNode() as ShadowRoot & { getSelection?: () => Selection | null };
            const selection = root.getSelection?.() || window.getSelection();
            if (selection) {
              const range = document.createRange(); range.selectNodeContents(target); range.collapse(false);
              selection.removeAllRanges(); selection.addRange(range);
              event(' ', 'keydown');
              const inserted = document.execCommand('insertText', false, ' ');
              event(' ', 'keyup');
              if (inserted) { event('Backspace', 'keydown'); document.execCommand('delete', false); event('Backspace', 'keyup'); }
            }
          }
        }
      }

      // Visual flash highlight
      target.style.outline = '2px solid #22c55e';
      setTimeout(() => {
        target!.style.outline = '';
      }, 1500);

      // Verify DOM actual value
      let actualVal = '';
      if (tagName === 'input') {
        const inp = target as HTMLInputElement;
        if (inp.type === 'file') {
          actualVal = Array.from(inp.files || []).map((f) => f.name).join(', ') || inp.value || '';
        } else if (inp.type === 'checkbox' || inp.type === 'radio') {
          actualVal = String(inp.checked);
        } else {
          actualVal = inp.value;
        }
      } else if (tagName === 'textarea') {
        actualVal = (target as HTMLTextAreaElement).value;
      } else if (tagName === 'select') {
        const sel = target as HTMLSelectElement;
        const curOpt = sel.options[sel.selectedIndex];
        actualVal = curOpt?.text || sel.value || '';
      } else {
        actualVal = target.innerText || target.textContent || '';
        if (!actualVal && (isContentEditable || target.getAttribute('role') === 'textbox')) {
          const innerP = target.querySelector('p, span, .selectable-text');
          if (innerP) actualVal = (innerP.textContent || '').trim();
        }
      }

      const cleanActual = actualVal.toLowerCase().trim();
      const cleanRequested = item.value.toLowerCase().trim();

      // Check digits equality for formatted phone numbers, SSNs, credit cards, dates, zip codes
      const digitsActual = cleanActual.replace(/\D/g, '');
      const digitsRequested = cleanRequested.replace(/\D/g, '');
      const isDigitsMatch = digitsActual.length > 2 && digitsRequested.length > 2 && digitsActual === digitsRequested;

      // Select element verification: match by value, label, or valid selection
      let isSelectMatch = false;
      if (tagName === 'select') {
        const sel = target as HTMLSelectElement;
        const curOpt = sel.options[sel.selectedIndex];
        const curVal = (curOpt?.value || sel.value || '').toLowerCase().trim();
        const curText = (curOpt?.text || '').toLowerCase().trim();
        isSelectMatch =
          curVal === cleanRequested ||
          curText === cleanRequested ||
          curText.includes(cleanRequested) ||
          cleanRequested.includes(curText) ||
          curVal.includes(cleanRequested) ||
          cleanRequested.includes(curVal) ||
          (sel.selectedIndex > 0 && !cleanRequested.includes('select'));
      }

      const isFileInput = target.tagName.toLowerCase() === 'input' && (target as HTMLInputElement).type === 'file';
      const isFileAttached = isFileInput && ((target as HTMLInputElement).files?.length ?? 0) > 0;

      const verified = isContentEditable || tagName === 'textarea'
        ? actualVal.replace(/\r\n/g, '\n').trim() === item.value.replace(/\r\n/g, '\n').trim()
        :
        isFileAttached ||
        isDigitsMatch ||
        isSelectMatch ||
        (cleanActual.length > 0 && (
          cleanActual.includes(cleanRequested.slice(0, 15)) ||
          cleanRequested.includes(cleanActual.slice(0, 15)) ||
          cleanActual === cleanRequested ||
          (target as HTMLInputElement).type === 'checkbox' ||
          (target as HTMLInputElement).type === 'radio'
        ));

      verifications.push({
        refId: item.refId || '',
        selector: item.selector,
        requestedValue: item.value,
        actualValue: actualVal,
        verified,
        elementFound: true,
      });

      if (verified) {
        successCount++;
        if (item.pressEnter || pressEnterAll) {
          try {
            target.focus();
            const eventInit: KeyboardEventInit = {
              key: 'Enter',
              code: 'Enter',
              keyCode: 13,
              which: 13,
              bubbles: true,
              cancelable: true,
              composed: true,
            };
            target.dispatchEvent(new KeyboardEvent('keydown', eventInit));
            target.dispatchEvent(new KeyboardEvent('keypress', eventInit));
            target.dispatchEvent(new KeyboardEvent('keyup', eventInit));

            const form = target.closest('form');
            if (form) {
              try {
                if (typeof form.requestSubmit === 'function') form.requestSubmit();
                else form.submit();
              } catch {}
            }

            setTimeout(() => {
              // 1. If target text is already cleared, Enter already sent the message! Never click anything.
              const remaining = (
                (target as HTMLInputElement).value !== undefined
                  ? (target as HTMLInputElement).value
                  : (target.innerText || target.textContent || '')
              ).replace(/[\u200B-\u200D\uFEFF]/g, '').trim();

              if (remaining.length === 0) {
                return; // Message already sent and compose box cleared
              }

              // 2. Only look for genuine Send buttons (NEVER match data-tab="11" or voice buttons)
              const sendBtn = dom.querySelector<HTMLElement>(
                'button[aria-label*="Send" i], span[data-icon="send"], [data-icon="send"], button[data-testid*="send" i]'
              );
              if (!sendBtn) return;

              // 3. Absolute safety: NEVER click microphone, voice note, or PTT buttons!
              const isVoiceOrMic =
                Boolean(sendBtn.querySelector('[data-icon="ptt"], [data-icon="mic"], [aria-label*="voice" i], [aria-label*="record" i]')) ||
                sendBtn.matches('[data-icon="ptt"], [data-icon="mic"]') ||
                /\b(voice|record|ptt|mic|microphone)\b/i.test(sendBtn.getAttribute('aria-label') || '');

              if (isVoiceOrMic) return;

              const clickTarget = sendBtn.closest('button') || sendBtn;
              clickTarget.click();
            }, 100);
          } catch {}
        }
      } else {
        errors.push(`Field ${item.refId || item.selector} DOM value remained empty or mismatch`);
      }
    } catch (e: any) {
      errors.push(`Error filling ${item.refId}: ${e?.message || e}`);
      verifications.push({
        refId: item.refId || '',
        selector: item.selector,
        requestedValue: item.value,
        actualValue: '',
        verified: false,
        elementFound: true,
      });
    }
  }

  return { successCount, errors, verifications };
}

// In-page fallback script for clicking buttons
function inPageClickElement(refId?: string, selector?: string, text?: string): { success: boolean; message: string } {
  function createDomQuery(root: ParentNode = document) {
    function roots(node: ParentNode): ParentNode[] {
      const result: ParentNode[] = [node];
      if (node instanceof Element && node.shadowRoot) result.push(...roots(node.shadowRoot));
      for (const host of Array.from(node.querySelectorAll('*'))) {
        if (host.shadowRoot) result.push(...roots(host.shadowRoot));
      }
      return result;
    }
    return {
      querySelectorAll<T extends Element = Element>(selector: string): T[] {
        return [...new Set(roots(root).flatMap(scope => Array.from(scope.querySelectorAll<T>(selector))))];
      },
      querySelector<T extends Element = Element>(selector: string): T | null {
        for (const scope of roots(root)) {
          const element = scope.querySelector<T>(selector);
          if (element) return element;
        }
        return null;
      },
      shadowText(): string {
        const text = roots(root).filter(scope => scope instanceof ShadowRoot).flatMap(scope =>
          Array.from(scope.querySelectorAll<HTMLElement>('h1,h2,h3,h4,label,p,button,input,textarea,[role="dialog"],[role="button"]'))
            .filter(el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden' && getComputedStyle(el).display !== 'none')
            .map(el => el.innerText?.trim() || el.getAttribute('aria-label') || el.getAttribute('placeholder') || '')
            .filter(Boolean));
        return [...new Set(text)].join('\n').slice(0, 8000);
      },
    };
  }

  const dom = createDomQuery();
  let target: HTMLElement | null = null;
  if (refId) {
    target = dom.querySelector(`[data-autoform-ref="${CSS.escape(refId)}"]`);
  }
  if (!target && selector) {
    try {
      target = dom.querySelector(selector);
    } catch {}
    // If selector had an absolute URL e.g. a[href="https://www.youtube.com/@MrBeast"], also try relative pathname
    if (!target && /href=["']https?:\/\/[^/]+(\/[^"']+)["']/i.test(selector)) {
      const pathMatch = selector.match(/href=["']https?:\/\/[^/]+(\/[^"']+)["']/i);
      if (pathMatch) {
        try {
          target = dom.querySelector(`a[href="${pathMatch[1]}"], a[href*="${pathMatch[1]}"]`);
        } catch {}
      }
    }
  }
  if (!target && text) {
    const rawCandidates = Array.from(dom.querySelectorAll<HTMLElement>(
      'button, a, input[type="submit"], input[type="button"], [role="button"], [role="link"], [role="tab"], [role="listitem"], [role="row"], [role="treeitem"], [role="menuitem"], [role="option"], [role="menuitemradio"], [role="combobox"], [aria-haspopup], mat-select, bard-mode-switcher, tp-yt-paper-tab, yt-tab-shape, [contenteditable="true"], [role="textbox"], yt-formatted-string, #video-title, #placeholder-area, #simplebox-placeholder, ytd-channel-name, [data-tooltip], [data-testid*="cell"], [data-testid*="list-item"], [data-testid*="chat-list-item"], span[title], div[title], [aria-label], #pane-side div[tabindex="-1"], #pane-side span'
    ));
    // Filter out search prediction dropdowns / hidden autocomplete popups so we never accidentally click search suggestions
    const candidates = rawCandidates.filter((c) => {
      const inSearchDropdown = c.closest('.sbdd_a, .sbsb_a, #complete-list');
      return !inSearchDropdown && c.getClientRects().length > 0 && getComputedStyle(c).visibility !== 'hidden';
    });

    const tLower = text.toLowerCase().trim();
    const tNormalized = tLower.replace(/\s+/g, '');

    const getElemText = (c: HTMLElement): string => {
      return (
        c.innerText ||
        c.textContent ||
        (c as HTMLInputElement).value ||
        c.getAttribute('aria-label') ||
        c.getAttribute('data-tooltip') ||
        c.getAttribute('title') ||
        ''
      ).toLowerCase().trim();
    };

    // 1. Exact match (highest priority)
    target = candidates.find((c) => {
      const val = getElemText(c);
      const valNorm = val.replace(/\s+/g, '');
      return val === tLower || valNorm === tNormalized;
    }) || null;

    // 2. Exact word boundary match
    if (!target) {
      try {
        const wordRegex = new RegExp(`(^|\\s|[^a-zA-Z0-9])${tLower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|\\s|[^a-zA-Z0-9])`, 'i');
        target = candidates.find((c) => {
          const val = getElemText(c);
          return wordRegex.test(val);
        }) || null;
      } catch {}
    }

    // 3. Substring match, sorted by shortest length (most specific leaf element first)
    if (!target) {
      const matches = candidates
        .map((c) => {
          const val = getElemText(c);
          const valNorm = val.replace(/\s+/g, '');
          return { elem: c, val, valNorm, len: val.length };
        })
        .filter((item) => item.val.includes(tLower) || item.valNorm.includes(tNormalized))
        .sort((a, b) => a.len - b.len);
      if (matches.length > 0) {
        target = matches[0].elem;
      }
    }
  }

  if (!target) {
    return { success: false, message: `Button or element not found: ${refId || selector || text}` };
  }

  const container = target.closest<HTMLElement>(
    'a[href], button, [role="button"], [role="tab"], [role="listitem"], [role="row"], [role="menuitem"], [role="option"], [role="treeitem"], div[data-testid*="cell"], div[data-testid*="list-item"], div[data-testid*="chat-list-item"], tp-yt-paper-tab, yt-tab-shape, ytd-compact-video-renderer, ytd-video-renderer, #pane-side div[tabindex="-1"], [contenteditable="true"]'
  );

  // If target itself is an outer row or list item container, resolve its inner primary interactive leaf (contact name, title, button)
  let leafTarget = target;
  if (target.matches('[role="listitem"], [role="row"], div[data-testid*="cell"], div[data-testid*="list-item"], #pane-side div[tabindex="-1"]')) {
    const innerLeaf = target.querySelector<HTMLElement>(
      'span[title], div[title], [title], a[href], button, [role="button"], [role="gridcell"], .title, [class*="title" i], [class*="name" i]'
    );
    if (innerLeaf) {
      leafTarget = innerLeaf;
    }
  }

  const primary = container || target;

  try {
    primary.scrollIntoView({ behavior: 'instant', block: 'nearest', inline: 'nearest' });
  } catch {}

  // Trigger connected cursor click animation (or fallback inset outline)
  try {
    const cursor = (window as any).__OPENBUA_CURSOR__;
    if (cursor?.animateClick) {
      cursor.animateClick(primary, { label: 'Click', highlight: true });
    } else {
      const prevOutline = primary.style.outline;
      const prevOffset = primary.style.outlineOffset;
      const prevShadow = primary.style.boxShadow;
      const prevTransition = primary.style.transition;
      primary.style.transition = 'all 0.2s cubic-bezier(0.16, 1, 0.3, 1)';
      primary.style.outline = '3px solid #22c55e';
      primary.style.outlineOffset = '-2px';
      primary.style.boxShadow = '0 0 0 2px #22c55e, 0 0 16px rgba(34, 197, 94, 0.7)';
      setTimeout(() => {
        primary.style.outline = prevOutline;
        primary.style.outlineOffset = prevOffset;
        primary.style.boxShadow = prevShadow;
        primary.style.transition = prevTransition;
      }, 1200);
    }
  } catch {}

  // Dispatch full pointer and mouse sequence to trigger React synthetic events
  const rect = leafTarget.getBoundingClientRect();
  const fallbackRect = primary.getBoundingClientRect();
  const effectiveRect = (rect.width > 0 && rect.height > 0) ? rect : fallbackRect;
  const clientX = Math.round(effectiveRect.left + (effectiveRect.width > 0 ? effectiveRect.width / 2 : 10));
  const clientY = Math.round(effectiveRect.top + (effectiveRect.height > 0 ? effectiveRect.height / 2 : 10));

  const mouseInit: MouseEventInit = {
    bubbles: true,
    cancelable: true,
    composed: true,
    view: window,
    detail: 1,
    screenX: window.screenX + clientX,
    screenY: window.screenY + clientY,
    clientX,
    clientY,
    button: 0,
    buttons: 0,
  };

  const pointerInit: PointerEventInit = {
    ...mouseInit,
    pointerId: 1,
    pointerType: 'mouse',
    isPrimary: true,
    width: 1,
    height: 1,
    pressure: 0,
  };

  const dispatchTarget = leafTarget || primary;

  // 1. Hover
  try {
    dispatchTarget.dispatchEvent(new PointerEvent('pointerover', { ...pointerInit, buttons: 0 }));
    dispatchTarget.dispatchEvent(new MouseEvent('mouseover', { ...mouseInit, buttons: 0 }));
    dispatchTarget.dispatchEvent(new PointerEvent('pointerenter', { ...pointerInit, bubbles: false, buttons: 0 }));
  } catch {}

  // 2. Press
  try {
    dispatchTarget.dispatchEvent(new PointerEvent('pointerdown', { ...pointerInit, buttons: 1, pressure: 0.5 }));
    dispatchTarget.dispatchEvent(new MouseEvent('mousedown', { ...mouseInit, buttons: 1 }));
  } catch {}

  // 3. Focus interactive container
  try {
    primary.focus();
  } catch {}

  // 4. Release
  try {
    dispatchTarget.dispatchEvent(new PointerEvent('pointerup', { ...pointerInit, buttons: 0, pressure: 0 }));
    dispatchTarget.dispatchEvent(new MouseEvent('mouseup', { ...mouseInit, buttons: 0 }));
  } catch {}

  // 5. Single atomic click activation
  // Calling primary.click() triggers the browser's native activation behavior AND fires a single bubbling click event.
  // We NEVER dispatch a synthetic click event before or after calling primary.click(), because that would fire 2-3 clicks,
  // causing toggle dropdowns (such as Gemini's model switcher) to immediately open and close!
  let activated = false;
  try {
    if (typeof primary.click === 'function') {
      primary.click();
      activated = true;
    }
  } catch {}

  if (!activated) {
    try {
      dispatchTarget.dispatchEvent(new MouseEvent('click', { ...mouseInit, buttons: 0 }));
    } catch {}
  }

  const label = (primary.textContent || primary.getAttribute('aria-label') || target.getAttribute('title') || '').trim().slice(0, 30);
  return { success: true, message: `Clicked element "${label}"` };
}

// --- Audio Alerts for Human-in-the-Loop Intercept Gate ---
export function playCaptchaAlertSound() {
  try {
    const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioContextClass) return;
    const ctx = new AudioContextClass();
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    const now = ctx.currentTime;
    osc.frequency.setValueAtTime(698.46, now); // F5
    osc.frequency.setValueAtTime(880, now + 0.15); // A5
    gain.gain.setValueAtTime(0.25, now);
    gain.gain.exponentialRampToValueAtTime(0.01, now + 0.4);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.42);
  } catch {}
}

export function playCaptchaSuccessSound() {
  try {
    const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioContextClass) return;
    const ctx = new AudioContextClass();
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    const now = ctx.currentTime;
    const notes = [523.25, 659.25, 783.99]; // C5 -> E5 -> G5
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + idx * 0.1);
      gain.gain.setValueAtTime(0.2, now + idx * 0.1);
      gain.gain.exponentialRampToValueAtTime(0.01, now + idx * 0.1 + 0.18);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.1);
      osc.stop(now + idx * 0.1 + 0.2);
    });
  } catch {}
}

// In-page fallback CAPTCHA detection for direct script execution
function inPageCheckCaptcha(): { detected: boolean; type?: string; selector?: string } {
  const isElementVisible = (el: Element | null): boolean => {
    if (!el) return false;
    if (!(el instanceof HTMLElement)) return true;
    const style = window.getComputedStyle(el);
    if (
      style.display === 'none' ||
      style.visibility === 'hidden' ||
      style.opacity === '0' ||
      style.visibility === 'collapse'
    ) {
      return false;
    }
    const rect = el.getBoundingClientRect();
    if (rect.width <= 5 || rect.height <= 5) return false;
    return true;
  };

  const isInvisibleBadge = (el: Element | null): boolean => {
    if (!el) return false;
    if (el.closest('.grecaptcha-badge, [data-size="invisible"]')) return true;
    if (el.getAttribute('data-size') === 'invisible') return true;
    return false;
  };

  const title = (document.title || '').trim().toLowerCase();
  const bodyText = (document.body ? document.body.innerText || '' : '').toLowerCase().slice(0, 3000);

  // 1. Cloudflare Turnstile & Interactive Challenge
  const cfChallengeRunning = document.querySelector('#challenge-running, #challenge-stage');
  const cfTurnstileFrame = document.querySelector('iframe[src*="challenges.cloudflare.com"]');
  if (
    title.includes('just a moment...') ||
    title.includes('attention required! | cloudflare') ||
    (cfChallengeRunning && isElementVisible(cfChallengeRunning)) ||
    (cfTurnstileFrame && isElementVisible(cfTurnstileFrame)) ||
    (bodyText.includes('checking your browser') && bodyText.includes('cloudflare') && bodyText.length < 1000)
  ) {
    return {
      detected: true,
      type: 'cloudflare',
      selector: '#challenge-form, #challenge-stage, iframe[src*="challenges.cloudflare.com"]',
    };
  }

  // 2. Google reCAPTCHA (only active challenge bframe or visible checkbox, never invisible v3 badges)
  const recaptchaBframe = document.querySelector('iframe[src*="recaptcha/api2/bframe"], iframe[src*="recaptcha/enterprise/bframe"]');
  const recaptchaAnchor = document.querySelector('iframe[src*="recaptcha/api2/anchor"], iframe[src*="recaptcha/enterprise/anchor"]');
  if (
    (recaptchaBframe && isElementVisible(recaptchaBframe)) ||
    (recaptchaAnchor && isElementVisible(recaptchaAnchor) && !isInvisibleBadge(recaptchaAnchor))
  ) {
    return {
      detected: true,
      type: 'recaptcha',
      selector: 'iframe[src*="recaptcha"]',
    };
  }

  // 3. hCaptcha
  const hcaptchaBox = document.querySelector('iframe[src*="hcaptcha.com/box"], iframe[src*="hcaptcha.com"][title*="challenge" i]');
  const hcaptchaAnchor = document.querySelector('iframe[src*="hcaptcha.com"]');
  if (
    (hcaptchaBox && isElementVisible(hcaptchaBox)) ||
    (hcaptchaAnchor && isElementVisible(hcaptchaAnchor) && !isInvisibleBadge(hcaptchaAnchor))
  ) {
    return {
      detected: true,
      type: 'hcaptcha',
      selector: 'iframe[src*="hcaptcha.com"]',
    };
  }

  // 4. Arkose Labs / FunCaptcha
  const arkoseFrame = document.querySelector('#fc-iframe-wrap iframe, iframe[src*="arkoselabs"]');
  if (arkoseFrame && isElementVisible(arkoseFrame)) {
    return {
      detected: true,
      type: 'arkose',
      selector: '#fc-iframe-wrap iframe, iframe[src*="arkoselabs"]',
    };
  }

  // 5. Bing Bot Challenge (visible challenge only, no generic challenge form actions)
  const bingCaptcha = document.querySelector('#b_captcha');
  if (
    (bingCaptcha && isElementVisible(bingCaptcha)) ||
    (bodyText.includes('please solve this puzzle') && bodyText.includes('person') && bodyText.length < 800) ||
    (bodyText.includes('verify that you are human') && (bodyText.includes('bing') || title.includes('bing')) && bodyText.length < 800)
  ) {
    return {
      detected: true,
      type: 'bing_bot',
      selector: '#b_captcha',
    };
  }

  // 6. Generic Anti-Bot Challenge (must be dedicated interstitial page with short content)
  if (
    title === 'robot check' ||
    title.includes('robot check') ||
    title === 'security check' ||
    title === 'human verification' ||
    title === 'bot verification' ||
    ((bodyText.includes('verify you are human') || bodyText.includes('confirm you are not a robot')) && bodyText.length < 500 && !document.querySelector('main, article'))
  ) {
    return {
      detected: true,
      type: 'generic',
      selector: 'body',
    };
  }

  return { detected: false };
}

async function normalizeCaptchaDetection(tabId:number, check:{detected:boolean;type?:string;selector?:string}) {
  if(!check.detected || !['recaptcha','hcaptcha','cloudflare'].includes(check.type || '')) return check;
  try {
    const proof=await chrome.scripting.executeScript({target:{tabId},args:[check.type || ''],func:(type:string)=>{
      const selectors:Record<string,string>={recaptcha:'[name="g-recaptcha-response"]',hcaptcha:'[name="h-captcha-response"]',cloudflare:'[name="cf-turnstile-response"]'};
      const hasResponse=Array.from(document.querySelectorAll(selectors[type])).some(el=>Boolean((el as HTMLInputElement).value?.trim()));
      const puzzle=Array.from(document.querySelectorAll('iframe[src*="/bframe"], iframe[title*="challenge" i], #challenge-stage'))
        .some(el=>el.getClientRects().length>0 && getComputedStyle(el).visibility!=='hidden');
      return hasResponse && !puzzle;
    }});
    return proof[0]?.result ? {detected:false} : check;
  } catch {return check;}
}

export async function checkActiveTabCaptcha(tabId?: number): Promise<{ detected: boolean; type?: string; selector?: string }> {
  let targetTabId = tabId;
  if (!targetTabId) {
    const activeTab = await getActiveTab();
    targetTabId = activeTab?.id;
  }
  if (!targetTabId || typeof chrome === 'undefined' || !chrome.tabs) {
    return { detected: false };
  }

  // 1. Try sendMessageToTab first
  try {
    const res = await sendMessageToTab<{ success: boolean; data: { detected: boolean; type?: string; selector?: string } }>(
      targetTabId,
      { action: 'CHECK_CAPTCHA' },
      1000
    );
    if (res && res.success && res.data) {
      return normalizeCaptchaDetection(targetTabId, res.data);
    }
  } catch {
    // Fall back to direct executeScript
  }

  // 2. Direct executeScript fallback
  if (chrome.scripting) {
    try {
      const results = await chrome.scripting.executeScript({
        target: { tabId: targetTabId },
        func: inPageCheckCaptcha,
      });
      if (results && results[0] && results[0].result) {
        return normalizeCaptchaDetection(targetTabId, results[0].result as { detected: boolean; type?: string; selector?: string });
      }
    } catch {
      // Ignore
    }
  }

  return { detected: false };
}

// Route visible CAPTCHA clicks into their frame instead of clicking the iframe
// element in the parent page. No challenge scripts or response tokens are altered.
async function clickVisibleCaptchaPoint(tabId:number,x:number,y:number):Promise<boolean> {
  try {
    const hit=await chrome.scripting.executeScript({target:{tabId},args:[x,y],func:(x:number,y:number)=>{
      const d=window.devicePixelRatio||1,el=document.elementFromPoint(x/d,y/d);
      if(!(el instanceof HTMLIFrameElement)) return null;
      const r=el.getBoundingClientRect();
      return {src:el.src,x:x/d-r.x,y:y/d-r.y,width:r.width,height:r.height};
    }});
    const frame=hit[0]?.result;
    if(!frame) return (await clickAtPosition({tabId,x,y})).success;
    const frames=await chrome.scripting.executeScript({target:{tabId,allFrames:true},func:()=>({url:location.href,width:innerWidth,height:innerHeight})});
    const matches=frames.filter(entry=>entry.frameId!==0 && entry.result?.url===frame.src);
    if(matches.length!==1 || !frame.width || !frame.height) return false;
    const selected=matches[0];
    const result=await chrome.scripting.executeScript({target:{tabId,frameIds:[selected.frameId]},func:inPageClickAtPoint,
      args:[frame.x*selected.result!.width/frame.width,frame.y*selected.result!.height/frame.height,1,0,false]});
    return Boolean(result[0]?.result?.success);
  } catch {return false;}
}

// Failed automatic attempts are not repeated for the same page in a tight loop.
const captchaAutoAttempts = new Map<string, {at:number; result:Promise<boolean>}>();
async function tryCaptchaBeforeHumanGate(tabId:number, url:string):Promise<boolean> {
  const key = `${tabId}:${url}`;
  const previous = captchaAutoAttempts.get(key);
  if(previous && Date.now()-previous.at<120000) return previous.result;
  for(const [id,entry] of captchaAutoAttempts) if(Date.now()-entry.at>=120000) captchaAutoAttempts.delete(id);
  const result = attemptVisibleCaptcha({
    current: async()=>{ const tab=await getActiveTab();return tab?.id===tabId && tab.url===url; },
    detected: async()=> (await checkActiveTabCaptcha(tabId)).detected,
    snapshot: async()=>{
      const check=await checkActiveTabCaptcha(tabId);
      const results=await chrome.scripting.executeScript({target:{tabId},args:[check.selector || ''],func:(selector:string)=>{
        if(!selector) return [];
        return Array.from(document.querySelectorAll(selector)).filter(el=>el.getClientRects().length && getComputedStyle(el).visibility!=='hidden')
          .map(el=>{const r=el.getBoundingClientRect(),d=window.devicePixelRatio||1;return {x:r.x*d,y:r.y*d,width:r.width*d,height:r.height*d};});
      }});
      return {image:await captureTabScreenshot(),boxes:results[0]?.result || []};
    },
    vision:(image,prompt,signal)=>extractTextWithVlm(image,'image/jpeg',prompt,signal),
    click:(x,y)=>clickVisibleCaptchaPoint(tabId,x,y),
  });
  captchaAutoAttempts.set(key,{at:Date.now(),result});
  const solved=await result;
  if(solved) captchaAutoAttempts.delete(key);
  return solved;
}

// --- Human-in-the-Loop (HITL) 10-Second CAPTCHA Intercept Gate Manager ---
export interface CaptchaState {
  isActive: boolean;
  isManualSolving?: boolean;
  type: string;
  url: string;
  remainingSeconds: number;
}

type CaptchaListener = (state: CaptchaState) => void;

class CaptchaGateManager {
  private activeState: CaptchaState = {
    isActive: false,
    isManualSolving: false,
    type: '',
    url: '',
    remainingSeconds: 0,
  };
  private listeners = new Set<CaptchaListener>();
  private activeResolver: ((value: { solved: boolean; message: string }) => void) | null = null;
  private countdownTimer: any = null;
  private pollInterval: any = null;

  public getState(): CaptchaState {
    return { ...this.activeState };
  }

  public subscribe(cb: CaptchaListener): () => void {
    this.listeners.add(cb);
    cb(this.getState());
    return () => this.listeners.delete(cb);
  }

  private notify() {
    const state = this.getState();
    this.listeners.forEach((cb) => cb(state));
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('openbua_captcha_state', { detail: state }));
    }
  }

  public pauseForManualSolving() {
    if (!this.activeState.isActive) return;
    if (this.countdownTimer) {
      clearInterval(this.countdownTimer);
      this.countdownTimer = null;
    }
    this.activeState.isManualSolving = true;
    this.notify();
  }

  private gateSafetyTimer: ReturnType<typeof setTimeout> | null = null;

  public resolveActiveGate(solved: boolean, customMessage?: string) {
    if (!this.activeState.isActive || !this.activeResolver) return;

    if (this.countdownTimer) clearInterval(this.countdownTimer);
    if (this.pollInterval) clearInterval(this.pollInterval);
    if (this.gateSafetyTimer) clearTimeout(this.gateSafetyTimer);
    this.gateSafetyTimer = null;
    this.countdownTimer = null;
    this.pollInterval = null;

    if (solved) {
      playCaptchaSuccessSound();
    }

    const resolver = this.activeResolver;
    this.activeResolver = null;
    this.activeState = {
      isActive: false,
      isManualSolving: false,
      type: '',
      url: '',
      remainingSeconds: 0,
    };
    this.notify();

    resolver({
      solved,
      message:
        customMessage ||
        (solved
          ? 'CAPTCHA was resolved by user. Resuming automation.'
          : 'CAPTCHA challenge skipped by user. ABORT this domain immediately and pivot to an alternate source/query.'),
    });
  }

  public async runGate(tabId: number, type: string, url: string): Promise<{ solved: boolean; message: string }> {
    if (this.activeState.isActive) {
      return { solved: false, message: 'CAPTCHA gate already active.' };
    }

    if (await tryCaptchaBeforeHumanGate(tabId, url)) {
      return {solved:true,message:'CAPTCHA cleared after the automatic visible challenge attempt. Resuming automation.'};
    }
    const currentTab = await getActiveTab();
    if (currentTab?.id !== tabId || currentTab.url !== url) {
      return {solved:false,message:'CAPTCHA attempt stopped because the active page changed. Inspect the current tab before continuing.'};
    }
    if (this.activeState.isActive) return {solved:false,message:'CAPTCHA gate already active.'};
    playCaptchaAlertSound();

    this.activeState = {
      isActive: true,
      isManualSolving: false,
      type: type || 'bot_challenge',
      url,
      remainingSeconds: 10,
    };
    this.notify();

    return new Promise<{ solved: boolean; message: string }>((resolve) => {
      this.activeResolver = resolve;

      // Absolute hard safety timeout (12s) to prevent any possibility of indefinite freezing
      const hardTimeout = setTimeout(() => {
        if (this.activeState.isActive) {
          this.resolveActiveGate(false, 'CAPTCHA challenge timed out after safety period. Resuming automation.');
        }
      }, 12000);
      this.gateSafetyTimer = hardTimeout;

      // 1. Tick countdown every 1 second
      this.countdownTimer = setInterval(() => {
        if (!this.activeState.isActive) {
          clearTimeout(hardTimeout);
          return;
        }
        const nextRemaining = this.activeState.remainingSeconds - 1;
        if (nextRemaining <= 0) {
          clearTimeout(hardTimeout);
          // Timer expired: do a final check to see if human solved it right before expiry
          checkActiveTabCaptcha(tabId)
            .then((check) => {
              if (!check.detected) {
                this.resolveActiveGate(true, 'CAPTCHA challenge solved before 10s timeout expired. Resuming automation.');
              } else {
                this.resolveActiveGate(
                  false,
                  'CAPTCHA challenge timed out after 10s. Human was unable to solve it or chose to pivot. Workaround activated: ABORT current domain/URL immediately and pivot to an alternate source (e.g. Google X-Ray search, web search snippet, or alternate URL). Do NOT attempt to reload this blocked URL.'
                );
              }
            })
            .catch(() => {
              this.resolveActiveGate(false, 'CAPTCHA check failed. Resuming automation.');
            });
        } else {
          this.activeState.remainingSeconds = nextRemaining;
          this.notify();
        }
      }, 1000);

      // 2. Poll every 600ms for DOM detachment / human solving
      this.pollInterval = setInterval(async () => {
        if (!this.activeState.isActive) return;
        try {
          const check = await checkActiveTabCaptcha(tabId);
          if (!check.detected) {
            clearTimeout(hardTimeout);
            this.resolveActiveGate(true, 'CAPTCHA challenge solved by human in browser (DOM challenge cleared). Resuming automation.');
          }
        } catch {
          // ignore transient poll errors
        }
      }, 600);
    });
  }
}

export const captchaManager = new CaptchaGateManager();

// Inspect Form on Active Tab
export async function inspectActiveTabForm(selector?: string): Promise<PageFormSummary> {
  const activeTab = await getActiveTab();
  if (!activeTab || !activeTab.id) {
    return getMockFormSummary();
  }

  if (activeTab.url && (activeTab.url.startsWith('chrome://') || activeTab.url.startsWith('chrome-extension://') || activeTab.url.startsWith('edge://') || activeTab.url.startsWith('about:'))) {
    throw new Error(`Chrome restricts extensions from accessing internal pages (${activeTab.url}). Please open a regular webpage or form (such as test-form.html) in your browser!`);
  }

  // Check for CAPTCHA challenge before inspecting form
  const captcha = await checkActiveTabCaptcha(activeTab.id);
  if (captcha.detected) {
    const gate = await captchaManager.runGate(activeTab.id, captcha.type || 'bot_challenge', activeTab.url || '');
    if (!gate.solved) {
      throw new Error(`[BLOCKED BY CAPTCHA]: ${gate.message}`);
    }
  }

  // 1. Try sendMessageToTab first with generous 4-second timeout for rich SPAs
  try {
    const response = await sendMessageToTab(activeTab.id, { action: 'INSPECT_PAGE_FORM', selector }, 4000);
    if (response && response.success && response.data) {
      return response.data;
    }
  } catch (err: any) {
    console.warn('[OpenBUA] sendMessageToTab failed, falling back to direct executeScript:', err?.message || err);
  }

  // 2. Direct executeScript fallback (never hangs, 100% reliable)
  if (typeof chrome !== 'undefined' && chrome.scripting) {
    try {
      const results = await chrome.scripting.executeScript({
        target: { tabId: activeTab.id },
        func: inPageInspectForm,
        args: selector ? [selector] : [],
      });
      if (results && results[0] && results[0].result) {
        return results[0].result as PageFormSummary;
      }
    } catch (scriptErr: any) {
      const msg = scriptErr?.message || String(scriptErr);
      if (msg.includes('Cannot access contents of url') || msg.includes('file:')) {
        throw new Error(`Permission needed: To allow OpenBUA to inspect local files (file:///...), please open chrome://extensions -> OpenBUA Details -> toggle ON "Allow access to file URLs". Alternatively, test on any http:// or https:// webpage!`);
      }
      throw scriptErr;
    }
  }

  throw new Error('Failed to inspect form fields on the active tab.');
}

async function verifyAutocompleteFill(tabId:number, assignments:Array<{refId?:string;selector?:string;value:string}>, result:FormFillResult):Promise<FormFillResult> {
  if(typeof chrome==='undefined' || !chrome.scripting) return result;
  let observations;
  try {observations=await inspectAutocomplete(tabId,assignments,true);}
  catch {
    // Filling already dispatched. A verification failure must not replay it.
    for(const verification of result.verifications) {verification.verified=false;verification.status='not-inspected';}
    result.successCount=0;
    result.errors.push('Could not inspect selection/validation after filling. Inspect the current field before retrying; the text may already be present.');
    return result;
  }
  for(const observed of observations) {
    if(!observed.autocomplete && !observed.invalid) continue;
    const verification=result.verifications.find(v=>observed.refId ? v.refId===observed.refId : v.selector===observed.selector);
    if(!verification) continue;
    const verified=observed.autocomplete ? Boolean(observed.selected) : !observed.invalid;
    if(verification.verified && !verified) result.successCount--;
    if(!verification.verified && verified) result.successCount++;
    verification.verified=verified;
    verification.actualValue=observed.value;
    verification.status=verified ? 'selected-option' : 'selection-required';
    if(!verified) result.errors.push(`${observed.label || observed.refId}: ${observed.message || 'Autocomplete text is not a selected option'}. Select a matching dropdown option before Next; do not dismiss the popup and repeat Next.`);
  }
  return result;
}

// Fill fields on active tab
export async function fillActiveTabFields(
  assignments: Array<{
    refId?: string;
    selector?: string;
    value: string;
    pressEnter?: boolean;
    fileData?: { fileName: string; mimeType: string; dataUrl: string };
  }>,
  pressEnterAll?: boolean
): Promise<FormFillResult> {
  const activeTab = await getActiveTab();
  if (!activeTab || !activeTab.id) {
    console.log('[Dev Mock] Filled fields:', assignments);
    return {
      successCount: assignments.length,
      totalRequested: assignments.length,
      verifiedCount: assignments.length,
      errors: [],
      verifications: assignments.map(a => ({
        refId: a.refId || '',
        selector: a.selector,
        requestedValue: a.value,
        actualValue: a.value,
        verified: true,
        elementFound: true,
      })),
    };
  }

  if (activeTab.url && (activeTab.url.startsWith('chrome://') || activeTab.url.startsWith('chrome-extension://') || activeTab.url.startsWith('edge://') || activeTab.url.startsWith('about:'))) {
    throw new Error(`Chrome restricts extensions from accessing internal pages (${activeTab.url}). Please open a regular webpage or form (such as test-form.html) in your browser!`);
  }

  // Pre-fetch stored documents to automatically attach raw file binary if assignment targets a file or references a stored file/resume
  if (/^https:\/\/(?:www\.|old\.|new\.)?reddit\.com\/r\/[^/]+\/submit\/?(?:\?|$)/i.test(activeTab.url || '')) {
    const draft = await writeRedditDraft(activeTab.id, assignments);
    if (!('mode' in draft) || !['file-input', 'native-form'].includes(draft.mode)) return { ...draft, totalRequested: assignments.length, verifiedCount: draft.verifications.filter(item => item.verified).length } as FormFillResult;
  }
  const tabKey = getActiveSessionIdState();
  const originalCount=assignments.length;
  let completed:ReturnType<typeof inPageCompletedFields>=[];
  if(!pressEnterAll && typeof chrome!=='undefined' && chrome.scripting) {
    try {completed=(await chrome.scripting.executeScript({target:{tabId:activeTab.id},func:inPageCompletedFields,args:[assignments]}))[0]?.result||[];}catch { /* Normal filling still verifies its own result. */ }
  }
  assignments=assignments.filter((_,index)=>!completed.some(field=>field.index===index));
  if(!assignments.length)return mergeCompletedFields({successCount:0,totalRequested:0,verifiedCount:0,errors:[],verifications:[]},completed,originalCount);
  const [globalDocs, tabDocs] = await Promise.all([
    loadGlobalMemories().catch(() => []),
    loadTabMemories(tabKey).catch(() => []),
  ]);
  const allStoredDocs = [...tabDocs, ...globalDocs].filter(doc => doc.isActiveForContext);

  const cleanAssignments = (assignments || []).map((a) => {
    let fileData = a.fileData;
    if (!fileData) {
      const valLower = String(a.value ?? '').toLowerCase().trim();
      const selLower = String(a.selector ?? '').toLowerCase();
      const refLower = String(a.refId ?? '').toLowerCase();
      const isFileField =
        selLower.includes('file') ||
        selLower.includes('upload') ||
        selLower.includes('resume') ||
        selLower.includes('cv') ||
        refLower.includes('file') ||
        refLower.includes('upload');
      const isFileVal =
        valLower.endsWith('.pdf') ||
        valLower.endsWith('.png') ||
        valLower.endsWith('.jpg') ||
        valLower.endsWith('.jpeg') ||
        valLower.endsWith('.webp') ||
        valLower === 'resume' ||
        valLower === 'my resume' ||
        valLower === 'cv';

      if (isFileField || isFileVal) {
        const genericResume = !valLower || ['resume', 'my resume', 'cv'].includes(valLower);
        const match = allStoredDocs.find(d => d.dataUrl &&
          (d.fileName?.toLowerCase() === valLower || d.id.toLowerCase() === valLower || d.title.toLowerCase() === valLower))
          || (genericResume ? allStoredDocs.find(d => d.dataUrl &&
            (d.fileCategory === 'resume' || d.tags?.includes('resume') || /resume|cv/i.test(d.fileName || d.title))) : undefined);
        if (match && match.dataUrl) {
          fileData = {
            fileName: match.fileName || `${match.title}.${match.type === 'pdf' ? 'pdf' : 'png'}`,
            mimeType: match.mimeType || (match.type === 'pdf' ? 'application/pdf' : 'application/octet-stream'),
            dataUrl: match.dataUrl,
          };
          if (!a.value || a.value === 'resume' || a.value === 'my resume') {
            a.value = fileData.fileName;
          }
        }
      }
    }

    return {
      refId: a.refId || '',
      selector: a.selector || '',
      value: String(a.value ?? ''),
      pressEnter: Boolean(a.pressEnter),
      fileData,
    };
  });

  // Generous timeout for large forms (e.g. 40+ fields on test pages)
  const fillTimeoutMs = Math.max(12000, cleanAssignments.length * 300);

  // 1. Try sendMessageToTab
  try {
    const response = await sendMessageToTab(activeTab.id, {
      action: 'FILL_FORM_FIELDS',
      assignments: cleanAssignments,
      pressEnter: Boolean(pressEnterAll),
    }, fillTimeoutMs);
    if (response && response.success && response.data) {
      return mergeCompletedFields(await verifyAutocompleteFill(activeTab.id, cleanAssignments, response.data as FormFillResult),completed,originalCount);
    }
  } catch (err: any) {
    console.warn('[OpenBUA] sendMessageToTab failed, falling back to direct executeScript:', err?.message || err);
  }

  // 2. Direct executeScript fallback
  if (typeof chrome !== 'undefined' && chrome.scripting) {
    try {
      const results = await chrome.scripting.executeScript({
        target: { tabId: activeTab.id },
        func: inPageFillForm,
        args: [cleanAssignments, Boolean(pressEnterAll)],
      });
      if (results && results[0] && results[0].result) {
        return mergeCompletedFields(await verifyAutocompleteFill(activeTab.id, cleanAssignments, results[0].result as FormFillResult),completed,originalCount);
      }
    } catch (scriptErr: any) {
      const msg = scriptErr?.message || String(scriptErr);
      if (msg.includes('Cannot access contents of url') || msg.includes('file:')) {
        throw new Error(`Permission needed: Please enable "Allow access to file URLs" in chrome://extensions -> OpenBUA Details to interact with local files.`);
      }
      throw scriptErr;
    }
  }

  throw new Error('Failed to fill form fields on active tab');
}

// Programmatically upload a stored raw file (resume, image, PDF, video) to a file input or dropzone on active tab

/** A stored document counts as usable when its raw bytes are reachable. */
function hasRawBytes(m: UserDocument): boolean {
  return Boolean(m.blobKey || m.dataUrl || m.filePath);
}

export interface ResolvedStoredFile {
  doc: UserDocument;
  source: FileSource;
  fileName: string;
  mimeType: string;
}

/**
 * Find the stored document the user means and turn it into bytes we can inject.
 * Videos and other large media come from the blob store, so nothing large is
 * ever held as a base64 string.
 */
export async function resolveStoredFile(options: {
  fileName?: string;
  /** Current tab URL, used to bias toward media when nothing was named. */
  tabUrl?: string;
}): Promise<ResolvedStoredFile | null> {
  const tabKey = getActiveSessionIdState();
  const [globalMems, tabMems] = await Promise.all([
    loadGlobalMemories().catch(() => []),
    loadTabMemories(tabKey).catch(() => []),
  ]);
  const allMems = [...tabMems, ...globalMems].filter(m => m.isActiveForContext)
    .sort((a, b) => Number(Boolean(b.tabUrlPattern === tabKey)) - Number(Boolean(a.tabUrlPattern === tabKey)) || b.createdAt - a.createdAt);
  const requestedName = (options.fileName || '').toLowerCase().trim();

  const isVideoDoc = (m: UserDocument) =>
    hasRawBytes(m) && (m.fileCategory === 'video' || m.type === 'video' || m.tags?.includes('video'));

  let match: UserDocument | undefined;
  if (requestedName) {
    // A named attachment must never fall back to a different resume or video.
    match = allMems.find(m => hasRawBytes(m) &&
      (m.id.toLowerCase() === requestedName || m.fileName?.toLowerCase() === requestedName))
      || allMems.find(m => hasRawBytes(m) &&
        (m.title.toLowerCase() === requestedName || m.filePath?.toLowerCase() === requestedName));
    if (!match) return null;
  } else {
    const isApplication = /linkedin\.com\/jobs|apply|application|careers/i.test(options.tabUrl || '');
    if (!isApplication && SOCIAL_MEDIA_HOST_HINTS.some(hint => (options.tabUrl || '').includes(hint))) {
      match = allMems.find(isVideoDoc);
    }
    match ||= allMems.find(m => hasRawBytes(m) &&
      (m.fileCategory === 'resume' || m.tags?.includes('resume') || /resume|cv/i.test(m.fileName || m.title)));
    match ||= allMems.find(hasRawBytes);
  }

  if (!match) return null;

  // Last resort for documents that only have a local path on disk.
  if (!match.blobKey && !match.dataUrl && match.filePath) {
    const loaded = await tryLoadFileFromLocalPath(match.filePath);
    if (loaded) {
      match = {
        ...match,
        dataUrl: loaded.dataUrl,
        mimeType: loaded.mimeType,
        fileName: match.fileName || loaded.fileName,
      };
    }
  }

  const source = await resolveFileSource(match);
  if (!source) return null;

  return {
    doc: match,
    source,
    fileName: match.fileName || `${match.title}.${extensionForDoc(match)}`,
    mimeType:
      match.mimeType ||
      (match.type === 'pdf'
        ? 'application/pdf'
        : match.type === 'video'
          ? 'video/mp4'
          : match.type === 'image'
            ? 'image/png'
            : 'application/octet-stream'),
  };
}

function extensionForDoc(doc: UserDocument): string {
  if (doc.type === 'pdf') return 'pdf';
  if (doc.type === 'video') return 'mp4';
  if (doc.type === 'image') return 'png';
  if (doc.type === 'markdown') return 'md';
  if (doc.type === 'json') return 'json';
  return 'txt';
}

/** Hosts where a stored video is the media the user most likely means. */
const SOCIAL_MEDIA_HOST_HINTS = [
  'reddit.com',
  'twitter.com',
  'x.com',
  'linkedin.com',
  'facebook.com',
  'instagram.com',
  'threads.net',
  'youtube.com',
  'tiktok.com',
  'bsky.app',
  'mastodon.social',
  'pinterest.com',
  'tumblr.com',
];

export async function uploadFileToActiveTab(options: {
  refId?: string;
  selector?: string;
  fileName?: string;
  fileData?: { fileName: string; mimeType: string; dataUrl: string };
}): Promise<{ success: boolean; message: string; fileName?: string }> {
  const activeTab = await getActiveTab();
  if (!activeTab || !activeTab.id) {
    return { success: false, message: 'No active browser tab found to upload file to.' };
  }

  // Legacy inline payload from fill_form_fields.
  if (options.fileData?.dataUrl) {
    const result = await injectFileIntoTab(
      activeTab.id,
      {
        fileName: options.fileData.fileName,
        mimeType: options.fileData.mimeType || 'application/octet-stream',
        source: { kind: 'dataUrl', dataUrl: options.fileData.dataUrl },
        refId: options.refId,
        selector: options.selector,
      },
      sendMessageToTab
    );
    return { ...result, fileName: options.fileData.fileName };
  }

  const requestedName = (options.fileName || '').toLowerCase().trim();
  const resolved = await resolveStoredFile({ fileName: options.fileName, tabUrl: activeTab.url });
  if (!resolved) {
    return {
      success: false,
      message: `No stored document with raw file attachment or file path was found in Memory${
        requestedName ? ` matching "${requestedName}"` : ''
      }. Please upload your video, resume, or file in the Memory tab first!`,
    };
  }

  const result = await injectFileIntoTab(
    activeTab.id,
    {
      fileName: resolved.fileName,
      mimeType: resolved.mimeType,
      source: resolved.source,
      refId: options.refId,
      selector: options.selector,
    },
    sendMessageToTab
  );

  return {
    ...result,
    success: result.success,
    message: result.success
      ? `${result.message} Source: stored memory "${resolved.doc.title}".`
      : `${result.message} (Tried stored memory "${resolved.doc.title}".)`,
    fileName: resolved.fileName,
  };
}

// Click element on active tab
export async function clickActiveTabElement(options: {
  refId?: string;
  selector?: string;
  text?: string;
}): Promise<{ success: boolean; message: string }> {
  const activeTab = await getActiveTab();
  if (!activeTab || !activeTab.id) {
    return { success: true, message: `[Dev Mock] Clicked element: ${JSON.stringify(options)}` };
  }

  // 1. Try sendMessageToTab
  try {
    const response = await sendMessageToTab(activeTab.id, {
      action: 'CLICK_ELEMENT',
      ...options,
    }, 2000);
    if (response && typeof response.success === 'boolean') return response;
    return { success: false, message: 'Click unconfirmed. Inspect before retrying.' };
  } catch (err) {
    if (!/receiving end does not exist|extension APIs not available|sendMessage is not a function/i.test(String(err))) {
      return { success: false, message: 'Click unconfirmed. Inspect before retrying.' };
    }
  }

  if (typeof chrome !== 'undefined' && chrome.scripting) {
    try {
      const results = await chrome.scripting.executeScript({
        target: { tabId: activeTab.id },
        func: inPageClickElement,
        args: [options.refId || '', options.selector || '', options.text || ''],
      });
      if (results && results[0] && results[0].result) {
        return results[0].result as { success: boolean; message: string };
      }
    } catch {
      // Fall through
    }
  }

  return { success: false, message: 'Could not click element on active tab' };
}

// ---------------------------------------------------------------------------
// Canvas-editor input (Google Docs, Sheets, Figma, Canva, Word Online)
//
// These editors paint text onto a <canvas> and consume a trusted `beforeinput`
// on a hidden same-origin iframe. The normal element tools cannot reach either,
// so caret placement is done with a real mouse sequence at coordinates and
// typing is done through execCommand('insertText').
//
// The inPage* fallbacks below are shipped via chrome.scripting.executeScript,
// which serializes exactly one function: every helper they need is declared
// inside their own body. Do not hoist anything out of them.
// ---------------------------------------------------------------------------

/* eslint-disable @typescript-eslint/no-explicit-any */
function inPageClickAtPoint(
  x: number,
  y: number,
  clickCount: number,
  button: number,
  shiftKey: boolean
): { success: boolean; message: string; element: string; viewport?: { width: number; height: number; devicePixelRatio: number } } {
  const count = Math.max(1, clickCount || 1);
  const btn = button ?? 0;
  // Always report the viewport so a miss is diagnosable without guessing.
  const viewport = {
    width: window.innerWidth,
    height: window.innerHeight,
    devicePixelRatio: window.devicePixelRatio || 1,
  };
  const target = document.elementFromPoint(x, y) as HTMLElement | null;
  if (!target) {
    return {
      success: false,
      message:
        `Nothing at (${Math.round(x)}, ${Math.round(y)}) in CSS pixels. ` +
        `The viewport is only ${viewport.width}x${viewport.height} CSS px at devicePixelRatio ${viewport.devicePixelRatio}. ` +
        `If you read these coordinates from a screenshot, remember screenshots are ${viewport.devicePixelRatio}x larger. ` +
        `Either re-read the coordinate and retry, or scroll the target into the visible area first.`,
      element: 'none',
      viewport,
    };
  }

  const common = {
    bubbles: true,
    cancelable: true,
    composed: true,
    view: window,
    clientX: x,
    clientY: y,
    screenX: window.screenX + x,
    screenY: window.screenY + y,
    button: btn,
    detail: count,
    // Shift-click extends the selection, the only way to select a range in a
    // canvas editor where there is no element to target.
    shiftKey: Boolean(shiftKey),
    ctrlKey: false,
    altKey: false,
    metaKey: false,
  };

  try {
    (window as any).__OPENBUA_CURSOR__?.animateClick?.(
      { x, y },
      { clickCount: count, shiftKey: Boolean(shiftKey), highlight: false }
    );
  } catch {}

  try {
    target.dispatchEvent(
      new PointerEvent('pointerdown', {
        ...common,
        pointerId: 1,
        pointerType: 'mouse',
        isPrimary: true,
        buttons: btn === 2 ? 2 : 1,
      })
    );
  } catch {
    /* PointerEvent unsupported */
  }
  target.dispatchEvent(new MouseEvent('mousedown', { ...common, buttons: btn === 2 ? 2 : 1 }));
  if (count > 1) {
    target.dispatchEvent(new MouseEvent('mouseup', common));
    target.dispatchEvent(new MouseEvent('mousedown', { ...common, detail: 1, buttons: 1 }));
  }
  target.dispatchEvent(new MouseEvent('mouseup', common));
  target.dispatchEvent(new MouseEvent('click', common));
  if (count > 1) target.dispatchEvent(new MouseEvent('dblclick', { ...common, detail: 2 }));
  try {
    if (typeof target.focus === 'function') target.focus();
  } catch {}

  const tag = target.tagName.toLowerCase();
  // The editor's hidden text mirror reports the line the caret actually landed
  // on. Trust this over the screenshot estimate - a click a few rows off lands
  // in a different bullet, and the mirror is the only ground truth for where
  // the next type_text call will write. Inlined: executeScript serializes one
  // function only, so this cannot call a module-scope helper.
  let caretLine = '';
  try {
    const frames = Array.from(document.querySelectorAll('iframe'));
    for (const frame of frames) {
      const marker = `${frame.className || ''} ${frame.id || ''} ${frame.src || ''}`;
      if (!/texteventtarget|docs-texteventtarget/i.test(marker)) continue;
      const inner = frame.contentDocument;
      if (!inner || !inner.body) continue;
      const flat = (inner.body.textContent || '').replace(/\s+/g, ' ').trim();
      caretLine = flat.length <= 160 ? flat : `${flat.slice(0, 159)}…`;
      break;
    }
  } catch {
    /* cross-origin frame: no mirror available */
  }
  const landing = caretLine
    ? ` The caret now sits on a line that reads: "${caretLine}". If that is NOT the line you meant, ` +
      `click again higher or lower before typing.`
    : '';
  return {
    success: true,
    message:
      `Clicked at (${Math.round(x)}, ${Math.round(y)}) CSS px on <${tag}>${count > 1 ? ` (${count} clicks)` : ''}` +
      `${shiftKey ? ' with Shift held, extending the selection' : ''}.${landing} ` +
      `Click dispatched. A click alone does not confirm navigation or establish a text caret; use the actual link/control when the page has not changed.`,
    element: tag,
    viewport,
  };
}

function inPageTypeText(
  text: string,
  pressEnterForNewlines: boolean,
  clearFirst = false,
  selector?: string,
  refId?: string
): { success: boolean; message: string; lines: number; chars: number } {
  // Resolve the surface that actually receives keystrokes. Canvas editors route
  // input through a hidden same-origin iframe, so events sent at the top-level
  // activeElement land on the <iframe> and are never seen by the editor.
  let target: HTMLElement = document.body;
  if (refId) {
    const el = document.querySelector<HTMLElement>(`[data-autoform-ref="${CSS.escape(refId)}"]`);
    if (el) target = el;
  } else if (selector) {
    try {
      const el = document.querySelector<HTMLElement>(selector);
      if (el) target = el;
    } catch {}
  }
  let found = false;
  const frames = Array.from(document.querySelectorAll('iframe')) as HTMLIFrameElement[];
  for (const frame of frames) {
    const marker = `${frame.className || ''} ${frame.id || ''} ${frame.src || ''}`;
    if (!/texteventtarget|docs-texteventtarget/i.test(marker)) continue;
    try {
      const inner = frame.contentDocument;
      if (!inner) continue;
      const active = inner.activeElement as HTMLElement | null;
      target = (active && active !== inner.body ? active : null) ||
        inner.querySelector('[contenteditable="true"]') || inner.body;
      found = true;
      break;
    } catch {
      /* cross-origin */
    }
  }
  if (!found) {
    let focused = document.activeElement as HTMLElement | null;
    while (focused?.shadowRoot?.activeElement) focused = focused.shadowRoot.activeElement as HTMLElement;
    const editable = Array.from(
      document.querySelectorAll<HTMLElement>('[contenteditable="true"]')
    ).find((el) => el.offsetParent !== null || el === document.activeElement);
    const active = document.activeElement as HTMLElement | null;
    if (focused && (/^(INPUT|TEXTAREA)$/.test(focused.tagName) || focused.isContentEditable)) target = focused;
    else if (editable) target = editable;
    else if (active && /^(INPUT|TEXTAREA)$/.test(active.tagName)) target = active;
  }

  const doc = target.ownerDocument || document;
  try {
    target.focus({ preventScroll: true });
  } catch {
    /* best effort */
  }

  const isCanvas = Boolean(
    document.querySelector('.kix-appview, .kix-canvas-tile-content, .docs-texteventtarget-iframe')
  );
  if (/reddit\.com$/i.test(location.hostname) && /\/r\/[^/]+\/submit\/?$/.test(location.pathname) && target.isContentEditable) return { success: false, message: 'Use prepare_reddit_post to replace the distinct title and body. No text appended.', lines: 0, chars: 0 };
  if (clearFirst && target.isContentEditable && !isCanvas) {
    const root = target.getRootNode() as ShadowRoot & { getSelection?: () => Selection | null };
    const selection = root.getSelection?.() || doc.getSelection();
    if (!selection) return { success: false, message: 'Could not establish editor-only selection. No text inserted.', lines: 0, chars: 0 };
    const range = doc.createRange(); range.selectNodeContents(target);
    selection.removeAllRanges(); selection.addRange(range); doc.execCommand('delete');
    if ((target.innerText || '').trim()) return { success: false, message: 'Editor did not clear. No replacement appended.', lines: 0, chars: 0 };
  }

  // A coordinate click does not give the editor keyboard focus. Prime it, or the
  // insert below is silently discarded by Google Docs.
  if (isCanvas) {
    try {
      target.focus({ preventScroll: true });
    } catch {
      /* best effort */
    }
    const focusInit: KeyboardEventInit = {
      key: 'Shift',
      code: 'ShiftLeft',
      keyCode: 16,
      which: 16,
      bubbles: true,
      cancelable: true,
      composed: true,
    };
    const focusView = (doc.defaultView || window) as unknown as Window & typeof globalThis;
    target.dispatchEvent(new focusView.KeyboardEvent('keydown', focusInit));
    target.dispatchEvent(new focusView.KeyboardEvent('keyup', focusInit));
  }

  // Correct keyCode for Enter; previously a generic charCode fallback sent 65.
  const pressEnter = (): void => {
    const init: KeyboardEventInit = {
      key: 'Enter',
      code: 'Enter',
      keyCode: 13,
      which: 13,
      bubbles: true,
      cancelable: true,
      composed: true,
    };
    const view = (doc.defaultView || window) as unknown as Window & typeof globalThis;
    target.dispatchEvent(new view.KeyboardEvent('keydown', init));
    target.dispatchEvent(new view.KeyboardEvent('keypress', init));
    target.dispatchEvent(new view.KeyboardEvent('keyup', init));
  };

  // Type one character per keydown/keypress/keyup, the way a keyboard does.
  // Canvas editors never read the hidden input frame's DOM - execCommand
  // grows that frame's textContent while the document stays unchanged. They
  // consume key events: the editor reads the keypress's legacy char code and
  // commits String.fromCharCode(which) to the document (this is why a
  // keypress on Home once typed "$" - its keyCode is 36).
  const typeChars = (str: string): void => {
    const view = (doc.defaultView || window) as unknown as Window & typeof globalThis;
    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      const charCode = str.charCodeAt(i);
      // keydown carries the physical key code (letters report their uppercase
      // code); symbols stay at 0 so char codes 33-40 (PageUp/Down/End/Home/
      // arrows) cannot move the caret before the insert lands.
      const isLetter = /^[A-Za-z]$/.test(ch);
      const isDigit = /^[0-9]$/.test(ch);
      const physical = isLetter
        ? ch.toUpperCase().charCodeAt(0)
        : isDigit
          ? ch.charCodeAt(0)
          : 0;
      const init: KeyboardEventInit = {
        key: ch,
        code: isLetter ? `Key${ch.toUpperCase()}` : isDigit ? `Digit${ch}` : '',
        keyCode: physical,
        which: physical,
        bubbles: true,
        cancelable: true,
        composed: true,
      };
      target.dispatchEvent(new view.KeyboardEvent('keydown', init));
      target.dispatchEvent(
        new view.KeyboardEvent('keypress', { ...init, keyCode: charCode, which: charCode })
      );
      target.dispatchEvent(new view.KeyboardEvent('keyup', init));
    }
  };

  if (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT') {
    const el = target as HTMLTextAreaElement;
    const start = clearFirst ? 0 : el.selectionStart ?? el.value.length;
    const end = clearFirst ? el.value.length : el.selectionEnd ?? start;
    const expected = el.value.slice(0, start) + text + el.value.slice(end);
    const prototype = target.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(el, expected);
    el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: text }));
    try { el.setSelectionRange(start + text.length, start + text.length); } catch {}
    return {
      success: true,
      message: `Typed ${text.length} character(s) into <${target.tagName.toLowerCase()}>.`,
      lines: text.split('\n').length,
      chars: text.length,
    };
  }

  try {
    (window as any).__OPENBUA_CURSOR__?.animateType?.(target, 'Typing');
  } catch {}

  const lines = text.split('\n');
  const beforeLength = (target.textContent || '').length;
  let chars = 0;
  let breaks = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.length) {
      if (isCanvas) {
        typeChars(line);
      } else {
        let ok = false;
        try {
          ok = doc.execCommand('insertText', false, line);
        } catch {
          ok = false;
        }
        if (!ok) {
          const sel = doc.getSelection();
          if (sel && sel.rangeCount > 0) {
            const range = sel.getRangeAt(0);
            range.deleteContents();
            const node = doc.createTextNode(line);
            range.insertNode(node);
            range.setStartAfter(node);
            range.collapse(true);
            sel.removeAllRanges();
            sel.addRange(range);
          } else {
            target.textContent = (target.textContent || '') + line;
          }
          target.dispatchEvent(
            new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: line })
          );
        }
      }
      chars += line.length;
    }
    if (i < lines.length - 1) {
      if (isCanvas || !pressEnterForNewlines) pressEnter();
      else {
        try {
          doc.execCommand('insertParagraph', false);
        } catch {
          pressEnter();
        }
      }
      breaks += 1;
    }
  }

  const failureMessage =
    `Take a capture_tab_screenshot FIRST and look for the text. If it is already there, do NOT type it again - ` +
    `retyping text that landed is what duplicates it into the wrong line. Only if the screenshot shows nothing ` +
    `was written: click_at_position on the exact line where the text must go, then type once. Do NOT try to ` +
    `"give the editor focus" by pressing caret-movement keys - they reach the document and move the caret.`;

  if (isCanvas) {
    // The hidden input frame's textContent is not proof of a successful insert
    // (it grows even when the editor discards the text), but it IS the editor's
    // own mirror of the line the caret sits on - the only ground truth we have
    // for WHERE the caret is. Google Docs keeps body text off the DOM entirely
    // (body.innerText only carries the outline), so a missing substring is not
    // proof the insert failed either. Judge every surface we can read, fold
    // typography so a dash mismatch cannot fail the check, and when nothing is
    // observable say "could not confirm" and send the agent to a screenshot -
    // never to a blind retype.
    const clip = (t: string, max = 160): string => {
      const flat = (t || '').replace(/\s+/g, ' ').trim();
      return flat.length <= max ? flat : `${flat.slice(0, max - 1)}…`;
    };
    const fold = (s: string) =>
      s
        .replace(/[‐-―−–—-]/g, '-')
        .replace(/[‘’‚]/g, "'")
        .replace(/[“”„]/g, '"')
        .replace(/[   ]/g, ' ')
        .replace(/\s+/g, '');
    let pageText = '';
    try {
      pageText = (document.body && (document.body.innerText || document.body.textContent || '')) || '';
    } catch {
      pageText = '';
    }
    let lineText = '';
    try {
      const frames = Array.from(document.querySelectorAll('iframe'));
      for (const frame of frames) {
        const marker = `${frame.className || ''} ${frame.id || ''} ${frame.src || ''}`;
        if (!/texteventtarget|docs-texteventtarget/i.test(marker)) continue;
        const inner = frame.contentDocument;
        if (!inner || !inner.body) continue;
        lineText = clip(inner.body.textContent || '');
        break;
      }
    } catch {
      /* cross-origin frame: no mirror available */
    }
    const onPage = fold(pageText);
    const onLine = fold(lineText);
    const wanted = lines.map(fold).filter(Boolean);
    const hits = wanted.filter((chunk) => onPage.includes(chunk) || onLine.includes(chunk));
    const confirmed = wanted.length === 0 || hits.length === wanted.length;
    const landingNote = lineText ? ` The caret sits on a line that reads: "${lineText}"` : '';
    if (!confirmed) {
      const partial =
        hits.length > 0
          ? ` Only ${hits.length} of ${wanted.length} line(s) are visible in the text this page exposes.`
          : '';
      return {
        success: false,
        message:
          `Dispatched ${chars} character(s) to the canvas editor, but I cannot confirm the text from the DOM: ` +
          `this page does not expose its body text (Google Docs keeps it on a canvas), so "not found" is not ` +
          `proof the insert failed.${partial}${landingNote} ${failureMessage}`,
        lines: lines.length,
        chars,
      };
    }
    return {
      success: true,
      message:
        `Typed ${chars} character(s) and ${breaks} line break(s) into the canvas editor. Verified against the ` +
        `document text.${landingNote} Confirm with capture_tab_screenshot that it landed on the intended line, ` +
        `not merged into another one.`,
      lines: lines.length,
      chars,
    };
  }

  // Plain contenteditable: the target's own DOM is the document here. Only
  // claim the text landed when that content actually grew.
  const afterLength = (target.textContent || '').length;
  if (afterLength <= beforeLength) {
    return {
      success: false,
      message:
        `Dispatched ${chars} character(s), but the target's content did not change, so the editor did not accept ` +
        `the text. ${failureMessage}`,
      lines: lines.length,
      chars,
    };
  }

  return {
    success: true,
    message: `Typed ${chars} character(s) and ${breaks} line break(s).`,
    lines: lines.length,
    chars,
  };
}/* eslint-enable @typescript-eslint/no-explicit-any */

export interface CanvasEditorInfo {
  isCanvasEditor: boolean;
  editor: string | null;
  typingTarget: string;
  focused: string;
  message: string;
}

/** Report whether the active tab is a canvas-rendered editor. */
export async function detectActiveTabEditor(): Promise<CanvasEditorInfo | null> {
  const activeTab = await getActiveTab();
  if (!activeTab || !activeTab.id) return null;
  try {
    return await sendMessageToTab<CanvasEditorInfo>(activeTab.id, { action: 'DETECT_CANVAS_EDITOR' }, 2000);
  } catch {
    return null;
  }
}

/**
 * Place the caret (or click) at viewport coordinates on the active tab.
 *
 * Coordinates are accepted in the same pixel space as a screenshot from
 * capture_tab_screenshot, and are converted to CSS viewport pixels using the
 * tab's device pixel ratio. That matters because captureVisibleTab returns
 * image pixels, which on a HiDPI display are larger than the CSS viewport: a
 * click at the y the agent read off the screenshot would otherwise land well
 * below the intended element, or off the page entirely.
 */
export async function clickAtPosition(
  options: { x: number; y: number; clickCount?: number; button?: number; shiftKey?: boolean; tabId?: number; viewport?: TabViewport | null }
): Promise<{ success: boolean; message: string; element?: string; viewport?: TabViewport; cssX?: number; cssY?: number }> {
  if (options.tabId) await assertOwnedTab(options.tabId);
  const activeTab = options.tabId ? { id: options.tabId } : await getActiveTab();
  if (!activeTab || !activeTab.id) {
    return { success: false, message: 'No active browser tab found to click.' };
  }

  // Resolve the viewport so screenshot pixels can be mapped to CSS pixels.
  let viewport = options.viewport || null;
  if (!viewport) {
    viewport = await getActiveTabViewport().catch(() => null);
  }
  const dpr = viewport?.devicePixelRatio || 1;
  let cssX: number, cssY: number;
  if (!options.viewport) {
    try { ({ cssX, cssY, viewport } = await resolveScreenshotClick(activeTab.id, options.x, options.y)); }
    catch (error) { return { success: false, message: String((error as Error).message) }; }
  } else { cssX = options.x / dpr; cssY = options.y / dpr; }
  const imageGeometry = screenshotGeometry.get(activeTab.id);
  const scaleNote = imageGeometry && !options.viewport
    ? ` Original image ${imageGeometry.imageWidth}x${imageGeometry.imageHeight} mapped to CSS viewport ${viewport?.width}x${viewport?.height}: (${options.x}, ${options.y}) -> (${cssX}, ${cssY}).`
    : dpr !== 1
      ? ` Screenshot pixels converted to CSS pixels at devicePixelRatio ${dpr}: (${Math.round(options.x)}, ${Math.round(options.y)}) -> (${cssX}, ${cssY}).`
      : '';

  try {
    const response = await sendMessageToTab<{
      success: boolean;
      message: string;
      element?: string;
      viewport?: TabViewport;
    }>(
      activeTab.id,
      {
        action: 'CLICK_AT_POSITION',
        x: cssX,
        y: cssY,
        clickCount: options.clickCount || 1,
        button: options.button ?? 0,
        shiftKey: Boolean(options.shiftKey),
      },
      2000
    );
    if (response && response.success !== undefined) {
      return {
        ...response,
        message: `${response.message}${scaleNote}`,
        viewport: response.viewport || viewport || undefined,
        cssX,
        cssY,
      };
    }
  } catch {
    // Fall through to direct injection.
  }

  if (typeof chrome !== 'undefined' && chrome.scripting) {
    try {
      const results = await chrome.scripting.executeScript({
        target: { tabId: activeTab.id },
        func: inPageClickAtPoint,
        args: [cssX, cssY, options.clickCount || 1, options.button ?? 0, Boolean(options.shiftKey)]
      });
      if (results?.[0]?.result) {
        return {
          ...(results[0].result as any),
          message: `${results[0].result.message}${scaleNote}`,
          viewport: viewport || undefined,
          cssX,
          cssY,
        };
      }
    } catch (err: any) {
      return {
        success: false,
        message: `Coordinate click failed: ${err?.message || err}${scaleNote}`,
        viewport: viewport || undefined,
      };
    }
  }

  return {
    success: false,
    message: `Could not click at those coordinates.${scaleNote}`,
    viewport: viewport || undefined,
  };
}

/**
 * Clipboard action on the active tab.
 *
 * Copy/paste is the reliable way to reproduce existing formatting: the editor
 * runs its own native path, so heading styles, bold runs and list formatting
 * survive exactly. It also gives the agent a way to edit a clone of a block
 * instead of guessing how formatting will be inherited.
 */
export async function clipboardAction(
  action: 'copy' | 'cut' | 'paste' | 'selectAll' | 'duplicate'
): Promise<{ success: boolean; message: string; action: string }> {
  const activeTab = await getActiveTab();
  if (!activeTab || !activeTab.id) {
    return { success: false, message: 'No active browser tab found.', action };
  }
  try {
    const res = await sendMessageToTab<{ success: boolean; message: string; action: string }>(
      activeTab.id,
      { action: 'CLIPBOARD_ACTION', clipboardAction: action },
      4000
    );
    if (res && res.success !== undefined) return res;
  } catch {
    // Fall through.
  }
  return {
    success: false,
    message: `Clipboard "${action}" could not be performed on the active tab.`,
    action,
  };
}

/**
 * Type text at the current caret on the active tab.
 */
export async function typeActiveTabText(
  options: { text: string; pressEnterForNewlines?: boolean; clearFirst?: boolean; selector?: string; refId?: string }
): Promise<{ success: boolean; message: string; lines?: number; chars?: number }> {
  const activeTab = await getActiveTab();
  if (!activeTab || !activeTab.id) {
    return { success: false, message: 'No active browser tab found to type into.' };
  }
  if (typeof options.text !== 'string' || options.text.length === 0) {
    return { success: false, message: 'No text was provided to type.' };
  }

  try {
    const response = await sendMessageToTab<{ success: boolean; message: string; lines?: number; chars?: number }>(
      activeTab.id,
      {
        action: 'TYPE_TEXT',
        text: options.text,
        pressEnterForNewlines: options.pressEnterForNewlines !== false,
        clearFirst: Boolean(options.clearFirst),
        selector: options.selector,
        refId: options.refId,
      },
      8000
    );
    if (response && response.success !== undefined) return response;
  } catch {
    // Fall through to direct injection.
  }

  if (typeof chrome !== 'undefined' && chrome.scripting) {
    try {
      const results = await chrome.scripting.executeScript({
        target: { tabId: activeTab.id },
        func: inPageTypeText,
        args: [options.text, options.pressEnterForNewlines !== false, Boolean(options.clearFirst), options.selector || '', options.refId || ''],
      });
      if (results?.[0]?.result) return results[0].result as any;
    } catch (err: any) {
      return { success: false, message: `Typing failed: ${err?.message || err}` };
    }
  }

  return { success: false, message: 'Could not type into the active tab.' };
}

// Self-contained in-page fallback script for smoothly scrolling containers without relying on message ports
async function inPageScrollPage(
  direction: 'up' | 'down' | 'top' | 'bottom' | 'element',
  selector?: string,
  amount?: number,
  pages?: number
): Promise<{
  success: boolean;
  direction: 'up' | 'down' | 'top' | 'bottom' | 'element';
  container: string;
  movedPx: number;
  beforeTop: number;
  afterTop: number;
  maxScroll: number;
  progressPercent: number;
  atTop: boolean;
  atBottom: boolean;
  message: string;
}> {
  const collectRoots = (root: ParentNode = document): ParentNode[] => {
    const out: ParentNode[] = [root];
    const seen = new Set<ParentNode>([root]);
    const walk = (node: ParentNode) => {
      if (node instanceof Element && node.shadowRoot && !seen.has(node.shadowRoot)) {
        seen.add(node.shadowRoot);
        out.push(node.shadowRoot);
        walk(node.shadowRoot);
      }
      const all = typeof (node as any).querySelectorAll === 'function' ? Array.from((node as any).querySelectorAll('*')) : [];
      for (const el of all as Element[]) {
        if (el.shadowRoot && !seen.has(el.shadowRoot)) {
          seen.add(el.shadowRoot);
          out.push(el.shadowRoot);
          walk(el.shadowRoot);
        }
      }
    };
    try { walk(root); } catch {}
    return out;
  };

  const queryOne = <T extends Element = HTMLElement>(sel: string): T | null => {
    for (const r of collectRoots(document)) {
      try {
        const hit = (r as ParentNode).querySelector<T>(sel);
        if (hit) return hit;
      } catch {}
    }
    return null;
  };

  const queryAll = <T extends Element = HTMLElement>(sel: string): T[] => {
    const seen = new Set<T>();
    const res: T[] = [];
    for (const r of collectRoots(document)) {
      try {
        for (const el of Array.from((r as ParentNode).querySelectorAll<T>(sel))) {
          if (!seen.has(el)) {
            seen.add(el);
            res.push(el);
          }
        }
      } catch {}
    }
    return res;
  };

  const isVisible = (el: HTMLElement | null): boolean => {
    if (!el) return false;
    try {
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse' || style.opacity === '0') {
        return false;
      }
      const rect = el.getBoundingClientRect();
      return rect.width > 12 && rect.height > 12;
    } catch {
      return false;
    }
  };

  const isScrollableOverflow = (ov: string | undefined) => ov === 'auto' || ov === 'scroll' || ov === 'overlay';
  const isScrollableEl = (el: HTMLElement | null, minOverflow = 10): boolean => {
    if (!el) return false;
    try {
      return isScrollableOverflow(window.getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight + minOverflow;
    } catch {
      return false;
    }
  };

  const getDocScroller = (): HTMLElement => (document.scrollingElement || document.documentElement || document.body) as HTMLElement;

  const isDocScrollable = (): boolean => {
    try {
      const hs = document.documentElement ? window.getComputedStyle(document.documentElement) : null;
      const bs = document.body ? window.getComputedStyle(document.body) : null;
      const hLocked = hs?.overflowY === 'hidden' || hs?.overflowY === 'clip';
      const bLocked = bs?.overflowY === 'hidden' || bs?.overflowY === 'clip';
      if (hLocked && (bLocked || !bs || bs.overflowY === 'visible')) return false;
      const sc = getDocScroller();
      const ch = window.innerHeight || sc.clientHeight || 0;
      const sh = Math.max(sc.scrollHeight || 0, document.documentElement?.scrollHeight || 0, document.body?.scrollHeight || 0);
      return sh > ch + 16;
    } catch {
      return true;
    }
  };

  const readMetrics = (target: HTMLElement | Window) => {
    if (target === window) {
      const sc = getDocScroller();
      const ch = window.innerHeight || sc.clientHeight || 0;
      const sh = Math.max(sc.scrollHeight || 0, document.documentElement?.scrollHeight || 0, document.body?.scrollHeight || 0);
      const maxScroll = Math.max(0, sh - ch);
      const scrollTop = Math.max(0, window.scrollY ?? window.pageYOffset ?? sc.scrollTop ?? 0);
      return {
        scrollTop,
        maxScroll,
        clientHeight: ch,
        atTop: scrollTop <= 1,
        atBottom: maxScroll <= 1 || scrollTop >= maxScroll - 2,
        progressPercent: maxScroll > 0 ? Math.min(100, Math.max(0, Math.round((scrollTop / maxScroll) * 100))) : 100,
      };
    }
    const el = target as HTMLElement;
    const maxScroll = Math.max(0, (el.scrollHeight || 0) - (el.clientHeight || 0));
    const scrollTop = Math.max(0, el.scrollTop || 0);
    return {
      scrollTop,
      maxScroll,
      clientHeight: el.clientHeight || 0,
      atTop: scrollTop <= 1,
      atBottom: maxScroll <= 1 || scrollTop >= maxScroll - 2,
      progressPercent: maxScroll > 0 ? Math.min(100, Math.max(0, Math.round((scrollTop / maxScroll) * 100))) : 100,
    };
  };

  const canMove = (target: HTMLElement | Window): boolean => {
    if (direction === 'element') return true;
    const m = readMetrics(target);
    if (m.maxScroll <= 2) return false;
    return direction === 'up' || direction === 'top' ? !m.atTop : !m.atBottom;
  };

  const setTop = (target: HTMLElement | Window, top: number) => {
    const clamped = Math.max(0, Math.round(top));
    if (target === window) {
      try { window.scrollTo({ top: clamped, behavior: 'auto' as ScrollBehavior }); } catch { try { window.scrollTo(0, clamped); } catch {} }
      const sc = getDocScroller();
      if (sc && Math.abs((window.scrollY ?? sc.scrollTop ?? 0) - clamped) > 2) {
        try { sc.scrollTop = clamped; } catch {}
      }
      return;
    }
    (target as HTMLElement).scrollTop = clamped;
  };

  const smoothScrollTo = (target: HTMLElement | Window, targetTop: number): Promise<void> => {
    const startM = readMetrics(target);
    const clampedTarget = Math.max(0, Math.min(startM.maxScroll, Math.round(targetTop)));
    const dist = Math.abs(clampedTarget - startM.scrollTop);
    if (dist < 1) return Promise.resolve();
    if (typeof requestAnimationFrame !== 'function') {
      setTop(target, clampedTarget);
      return Promise.resolve();
    }
    const dur = Math.round(Math.min(360, Math.max(170, 140 + dist * 0.22)));
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    return new Promise((resolve) => {
      const frame = (now: number) => {
        const p = Math.min(1, Math.max(0, now - t0) / dur);
        const eased = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
        setTop(target, startM.scrollTop + (clampedTarget - startM.scrollTop) * eased);
        if (p < 1) requestAnimationFrame(frame);
        else { setTop(target, clampedTarget); resolve(); }
      };
      requestAnimationFrame(frame);
    });
  };

  if (direction === 'element' && selector) {
    const el = queryOne<HTMLElement>(selector);
    if (!el) {
      return {
        success: false,
        direction,
        container: selector,
        movedPx: 0,
        beforeTop: 0,
        afterTop: 0,
        maxScroll: 0,
        progressPercent: 0,
        atTop: false,
        atBottom: false,
        message: `Could not find element matching "${selector}" to scroll into view.`,
      };
    }
    let p = el.parentElement;
    while (p && p !== document.body && p !== document.documentElement) {
      if (isScrollableEl(p, 10)) {
        const er = el.getBoundingClientRect();
        const pr = p.getBoundingClientRect();
        if (er.top < pr.top + 20 || er.bottom > pr.bottom - 20) {
          await smoothScrollTo(p, p.scrollTop + (er.top - pr.top) - (p.clientHeight / 2 - er.height / 2));
        }
      }
      p = p.parentElement;
    }
    const er = el.getBoundingClientRect();
    const vh = window.innerHeight || 720;
    const beforeWin = readMetrics(window);
    if (er.top < 24 || er.bottom > vh - 24) {
      await smoothScrollTo(window, beforeWin.scrollTop + er.top - Math.max(40, (vh - er.height) / 2));
    }
    try { (window as any).__OPENBUA_CURSOR__?.animateScroll?.('element', { container: el }); } catch {}
    const afterWin = readMetrics(window);
    return {
      success: true,
      direction,
      container: selector,
      movedPx: Math.round(afterWin.scrollTop - beforeWin.scrollTop),
      beforeTop: Math.round(beforeWin.scrollTop),
      afterTop: Math.round(afterWin.scrollTop),
      maxScroll: Math.round(afterWin.maxScroll),
      progressPercent: afterWin.progressPercent,
      atTop: afterWin.atTop,
      atBottom: afterWin.atBottom,
      message: `Scrolled smoothly to element "${selector}"`,
    };
  }

  const candidates: Array<HTMLElement | Window> = [];
  const addCandidate = (c: HTMLElement | Window | null | undefined) => {
    if (c && !candidates.includes(c)) candidates.push(c);
  };

  if (selector) {
    const el = queryOne<HTMLElement>(selector);
    if (el) {
      if (isScrollableEl(el, 8)) addCandidate(el);
      const child = Array.from(el.querySelectorAll<HTMLElement>('*')).find((c) => isVisible(c) && isScrollableEl(c, 8));
      if (child) addCandidate(child);
      let p = el.parentElement;
      while (p && p !== document.body && p !== document.documentElement) {
        if (isScrollableEl(p, 8)) { addCandidate(p); break; }
        p = p.parentElement;
      }
      addCandidate(el);
    }
  } else {
    const dialogs = queryAll<HTMLElement>(
      'div[role="dialog"]:not([aria-hidden="true"]), dialog[open], [aria-modal="true"], .artdeco-modal, .modal'
    ).filter((d) => {
      if (!isVisible(d)) return false;
      const r = d.getBoundingClientRect();
      return r.width >= 180 && r.height >= 140;
    });
    for (const d of dialogs) {
      const scs = Array.from(d.querySelectorAll<HTMLElement>('*')).filter((c) => isVisible(c) && isScrollableEl(c, 16));
      scs.sort((a, b) => b.clientHeight * b.clientWidth - a.clientHeight * a.clientWidth);
      for (const sc of scs) addCandidate(sc);
      if (isScrollableEl(d, 16)) addCandidate(d);
    }

    const docsEditor = queryOne<HTMLElement>('.kix-appview-editor');
    if (docsEditor && isVisible(docsEditor) && docsEditor.scrollHeight > docsEditor.clientHeight + 16) {
      addCandidate(docsEditor);
    }

    const mainPane = queryOne<HTMLElement>('#main');
    if (mainPane && isVisible(mainPane)) {
      for (const sel of [
        '#main div[data-testid="conversation-panel-messages"]',
        '#main div[role="application"]',
        '#main .copyable-area > div[tabindex="0"]',
        '#main .copyable-area > div:nth-child(2)',
        '#main .copyable-area > div',
      ]) {
        const el = queryOne<HTMLElement>(sel);
        if (el && el.scrollHeight > el.clientHeight + 20) addCandidate(el);
      }
      for (const child of Array.from(mainPane.querySelectorAll<HTMLElement>('*'))) {
        if (isScrollableEl(child, 24)) addCandidate(child);
      }
    }

    const activeEl = document.activeElement as HTMLElement | null;
    if (activeEl && activeEl !== document.body && activeEl !== document.documentElement) {
      let p: HTMLElement | null = activeEl;
      while (p && p !== document.body && p !== document.documentElement) {
        if (isVisible(p) && isScrollableEl(p, 16) && p.clientHeight >= 100) addCandidate(p);
        p = p.parentElement;
      }
    }

    for (const sel of [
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
    ]) {
      const el = queryOne<HTMLElement>(sel);
      if (el && isVisible(el) && isScrollableEl(el, 20)) addCandidate(el);
    }

    if (isDocScrollable()) addCandidate(window);

    const large = queryAll<HTMLElement>('div, section, main, article, aside')
      .filter((el) => el.clientHeight >= 140 && el.clientWidth >= 140 && isVisible(el) && isScrollableEl(el, 24))
      .sort((a, b) => b.clientHeight * b.clientWidth - a.clientHeight * a.clientWidth);
    for (const el of large.slice(0, 5)) addCandidate(el);
  }

  addCandidate(window);

  const ordered = [...candidates.filter((c) => canMove(c)), ...candidates.filter((c) => !canMove(c))];
  const attempts = selector ? [ordered[0]] : ordered.slice(0, 3);

  let chosen: HTMLElement | Window = ordered[0] || window;
  let beforeM = readMetrics(chosen);
  let afterM = beforeM;
  let movedPx = 0;

  for (const candidate of attempts) {
    const startM = readMetrics(candidate);
    const baseVh = Math.max(260, startM.clientHeight || window.innerHeight || 720);
    const step =
      typeof amount === 'number' && amount > 0
        ? Math.round(Math.max(40, Math.min(amount, Math.max(baseVh * 5, 5000))))
        : typeof pages === 'number' && pages > 0
          ? Math.round(baseVh * Math.max(0.1, Math.min(pages, 5)))
          : Math.max(280, Math.round(baseVh * 0.75));

    let targetTop = startM.scrollTop;
    if (direction === 'top') targetTop = 0;
    else if (direction === 'bottom') targetTop = startM.maxScroll;
    else if (direction === 'down') targetTop = Math.min(startM.maxScroll, startM.scrollTop + step);
    else if (direction === 'up') targetTop = Math.max(0, startM.scrollTop - step);

    try {
      const alreadyEdge = direction === 'up' || direction === 'top' ? startM.atTop : startM.atBottom;
      (window as any).__OPENBUA_CURSOR__?.animateScroll?.(direction, {
        container: candidate,
        atBoundary: alreadyEdge,
        movedPx: alreadyEdge ? 0 : Math.round(targetTop - startM.scrollTop),
      });
    } catch {}

    await smoothScrollTo(candidate, targetTop);

    const deltaY = direction === 'up' || direction === 'top' ? -step : step;
    const evTarget: EventTarget = candidate === window ? getDocScroller() : candidate;
    try { evTarget.dispatchEvent(new Event('scroll', { bubbles: true, cancelable: false })); } catch {}
    try {
      evTarget.dispatchEvent(new WheelEvent('wheel', { deltaY, deltaMode: 0, bubbles: true, cancelable: true, view: window }));
    } catch {}

    const endM = readMetrics(candidate);
    chosen = candidate;
    beforeM = startM;
    afterM = endM;
    movedPx = Math.round(endM.scrollTop - startM.scrollTop);

    if (Math.abs(movedPx) >= 2) break;
    if (!attempts.some((other) => other !== candidate && canMove(other))) break;
  }

  const label =
    chosen === window
      ? 'window'
      : (chosen as HTMLElement).id
        ? `#${(chosen as HTMLElement).id}`
        : (chosen as HTMLElement).getAttribute?.('data-testid') || (chosen as HTMLElement).tagName.toLowerCase();

  const isUp = direction === 'up' || direction === 'top';
  const atRequestedEdge = isUp ? afterM.atTop : afterM.atBottom;
  const message =
    Math.abs(movedPx) < 2 && atRequestedEdge
      ? `Already at the ${isUp ? 'top' : 'bottom'} of <${label}> (scrollTop: ${Math.round(afterM.scrollTop)} / ${Math.round(afterM.maxScroll)}, ${afterM.progressPercent}%).`
      : `Scrolled <${label}> ${direction} by ${Math.abs(movedPx)}px (scrollTop: ${Math.round(beforeM.scrollTop)} -> ${Math.round(afterM.scrollTop)} / ${Math.round(afterM.maxScroll)}, ${afterM.progressPercent}%)${afterM.atTop ? ' [reached top]' : afterM.atBottom ? ' [reached bottom]' : ''}.`;

  return {
    success: true,
    direction,
    container: label,
    movedPx,
    beforeTop: Math.round(beforeM.scrollTop),
    afterTop: Math.round(afterM.scrollTop),
    maxScroll: Math.round(afterM.maxScroll),
    progressPercent: afterM.progressPercent,
    atTop: afterM.atTop,
    atBottom: afterM.atBottom,
    message,
  };
}

export interface ScrollTabOptions {
  direction: 'up' | 'down' | 'top' | 'bottom' | 'element';
  selector?: string;
  amount?: number;
  pages?: number;
}

export interface ScrollTabResult {
  success: boolean;
  direction?: 'up' | 'down' | 'top' | 'bottom' | 'element';
  container?: string;
  movedPx?: number;
  beforeTop?: number;
  afterTop?: number;
  maxScroll?: number;
  progressPercent?: number;
  atTop?: boolean;
  atBottom?: boolean;
  message?: string;
}

// Scroll page (supports both legacy positional args and structured ScrollTabOptions)
export async function scrollActiveTab(
  directionOrOptions: 'up' | 'down' | 'top' | 'bottom' | 'element' | ScrollTabOptions,
  selector?: string,
  amount?: number,
  pages?: number
): Promise<ScrollTabResult> {
  const opts: ScrollTabOptions =
    typeof directionOrOptions === 'string'
      ? { direction: directionOrOptions, selector, amount, pages }
      : directionOrOptions;

  const activeTab = await getActiveTab();
  if (!activeTab || !activeTab.id) {
    return { success: true, direction: opts.direction, message: `[Dev Mock] Scrolled ${opts.direction}` };
  }

  // 1. Try content script (which drives smooth rAF scroll + connected cursor animation)
  try {
    const response = await sendMessageToTab<ScrollTabResult>(
      activeTab.id,
      {
        action: 'SCROLL_PAGE',
        direction: opts.direction,
        selector: opts.selector,
        amount: opts.amount,
        pages: opts.pages,
      },
      3000
    );
    if (response && response.success !== undefined) {
      return response;
    }
  } catch {
    // Fall back to direct executeScript
  }

  // 2. Direct executeScript fallback (self-contained, works even before content script injection)
  if (typeof chrome !== 'undefined' && chrome.scripting) {
    try {
      const results = await chrome.scripting.executeScript({
        target: { tabId: activeTab.id },
        func: inPageScrollPage,
        args: [opts.direction, opts.selector || '', opts.amount ?? 0, opts.pages ?? 0],
      });
      if (results && results[0] && results[0].result) {
        return results[0].result as ScrollTabResult;
      }
    } catch {
      // Fall through
    }
  }

  return { success: false, direction: opts.direction, message: 'Could not scroll active tab' };
}

// In-page fallback script for extracting complete page and chat content directly without content script messaging
function inPageExtractPageContent(): { title: string; url: string; text: string } {
  function createDomQuery(root: ParentNode = document) {
    function roots(node: ParentNode): ParentNode[] {
      const result: ParentNode[] = [node];
      if (node instanceof Element && node.shadowRoot) result.push(...roots(node.shadowRoot));
      for (const host of Array.from(node.querySelectorAll('*'))) {
        if (host.shadowRoot) result.push(...roots(host.shadowRoot));
      }
      return result;
    }
    return {
      querySelectorAll<T extends Element = Element>(selector: string): T[] {
        return [...new Set(roots(root).flatMap(scope => Array.from(scope.querySelectorAll<T>(selector))))];
      },
      querySelector<T extends Element = Element>(selector: string): T | null {
        for (const scope of roots(root)) {
          const element = scope.querySelector<T>(selector);
          if (element) return element;
        }
        return null;
      },
      shadowText(): string {
        const text = roots(root).filter(scope => scope instanceof ShadowRoot).flatMap(scope =>
          Array.from(scope.querySelectorAll<HTMLElement>('h1,h2,h3,h4,label,p,button,input,textarea,[role="dialog"],[role="button"]'))
            .filter(el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden' && getComputedStyle(el).display !== 'none')
            .map(el => el.innerText?.trim() || el.getAttribute('aria-label') || el.getAttribute('placeholder') || '')
            .filter(Boolean));
        return [...new Set(text)].join('\n').slice(0, 8000);
      },
    };
  }

  const dom = createDomQuery();
  try {
    const title = document.title || '';
    const url = window.location.href;

    const isVisible = (el: HTMLElement | null): boolean => {
      if (!el) return false;
      const s = window.getComputedStyle(el);
      if (s.display === 'none' || s.visibility === 'hidden' || s.opacity === '0') return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };

    // 1. Active dialogs / popups / compose modals
    let modalExcerpt = '';
    const activeModals = Array.from(
      dom.querySelectorAll<HTMLElement>(
        '[role="dialog"], [role="alertdialog"], .modal.show, .modal-open, .M9, [aria-modal="true"]'
      )
    ).filter(isVisible);
    if (activeModals.length > 0) {
      modalExcerpt = activeModals
        .map((m) => (m.innerText || m.textContent || '').trim())
        .filter((t) => t.length > 0)
        .join('\n\n');
    }

    // 2. Interactive links / videos
    const links: string[] = [];
    const seenLinks = new Set<string>();
    dom.querySelectorAll<HTMLAnchorElement>('a[href], a#video-title, [role="link"]').forEach((a) => {
      const text = (a.textContent || a.getAttribute('aria-label') || a.getAttribute('title') || '').replace(/\s+/g, ' ').trim();
      const href = a.getAttribute('href') || '';
      if (!href) return;
      if (text && text.length > 2 && text.length < 100 && !seenLinks.has(text.toLowerCase())) {
        seenLinks.add(text.toLowerCase());
        if (links.length < 30) {
          const fullUrl = href.startsWith('http') ? href : window.location.origin + href;
          links.push(`- Link/Video: "${text}" (${fullUrl})`);
        }
      }
    });

    // 2b. Visible tabs
    const tabs: string[] = [];
    const seenTabs = new Set<string>();
    dom.querySelectorAll<HTMLElement>('[role="tab"], tp-yt-paper-tab, yt-tab-shape, [role="tablist"] [role="tab"]').forEach((t) => {
      if (!isVisible(t)) return;
      const text = (t.textContent || t.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
      if (text && text.length > 1 && text.length < 50 && !seenTabs.has(text.toLowerCase())) {
        seenTabs.add(text.toLowerCase());
        if (tabs.length < 15) {
          tabs.push(`- Tab: "${text}"`);
        }
      }
    });

    // 2c. Interactive Buttons
    const buttons: string[] = [];
    const seenButtons = new Set<string>();
    dom.querySelectorAll<HTMLElement>('button, [role="button"], input[type="submit"], input[type="button"], ytd-button-renderer').forEach((b) => {
      const text = (b.textContent || b.getAttribute('aria-label') || (b as HTMLInputElement).value || '').replace(/\s+/g, ' ').trim();
      if (text && text.length > 1 && text.length < 40 && !seenButtons.has(text.toLowerCase())) {
        seenButtons.add(text.toLowerCase());
        if (buttons.length < 20) {
          buttons.push(`- Button: "${text}"`);
        }
      }
    });

    // 2d. Extract active chat conversation messages (WhatsApp Web, Slack, Telegram, Discord)
    let chatExcerpt = '';
    const mainPane = dom.querySelector<HTMLElement>('#main');

    if (mainPane) {
      // WhatsApp Web active chat window detected
      try {
        const scrollDownBtn = mainPane.querySelector<HTMLElement>(
          'button[aria-label*="down" i], button[aria-label*="scroll" i], button[aria-label*="unread" i], [data-testid="down-context"], [data-icon="down"]'
        );
        if (scrollDownBtn) {
          try { scrollDownBtn.click(); } catch {}
        }

        const whatsappScrollSels = [
          '#main div[data-testid="conversation-panel-messages"]',
          '#main div[role="application"]',
          '#main .copyable-area > div[tabindex="0"]',
          '#main .copyable-area > div:nth-child(2)',
          '#main .copyable-area > div',
        ];
        for (const sel of whatsappScrollSels) {
          const el = dom.querySelector<HTMLElement>(sel);
          if (el && el.scrollHeight > el.clientHeight + 20) {
            if (el.scrollHeight - el.scrollTop - el.clientHeight > 150) {
              el.scrollTop = el.scrollHeight;
            }
            break;
          }
        }
      } catch {}

      const headerEl = mainPane.querySelector('header');
      const titleEl = headerEl?.querySelector('span[title], [dir="auto"], div[role="button"] span');
      const chatTitle = (titleEl?.getAttribute('title') || titleEl?.textContent || '').trim() || 'Chat Contact';

      let candidateBubbles = Array.from(mainPane.querySelectorAll<HTMLElement>(
        '.message-in, .message-out'
      ));
      if (candidateBubbles.length === 0) {
        candidateBubbles = Array.from(mainPane.querySelectorAll<HTMLElement>(
          'div[role="row"], [data-testid="msg-container"]'
        ));
      }

      const distinctBubbles = candidateBubbles.filter((bubble) => {
        return !candidateBubbles.some((other) => other !== bubble && bubble.contains(other));
      });

      interface ParsedMessage {
        direction: 'incoming' | 'outgoing';
        author: string;
        time: string;
        text: string;
        status: string;
      }

      const parsedList: ParsedMessage[] = [];

      distinctBubbles.forEach((bubble) => {
        const isIncoming = bubble.classList.contains('message-in') ||
          !!bubble.closest('.message-in') ||
          bubble.getAttribute('data-id')?.startsWith('false_') ||
          (!bubble.classList.contains('message-out') && !bubble.closest('.message-out') && !bubble.getAttribute('data-id')?.startsWith('true_') && !!bubble.querySelector('.message-in'));
        const isOutgoing = bubble.classList.contains('message-out') ||
          !!bubble.closest('.message-out') ||
          bubble.getAttribute('data-id')?.startsWith('true_');

        const direction: 'incoming' | 'outgoing' = isOutgoing ? 'outgoing' : 'incoming';

        const copyable = bubble.querySelector<HTMLElement>('.copyable-text[data-pre-plain-text]') ||
          (bubble.hasAttribute('data-pre-plain-text') ? bubble : null);
        const pre = copyable?.getAttribute('data-pre-plain-text') || '';

        let author = isOutgoing ? 'You' : chatTitle;
        let time = '';

        if (pre) {
          const preMatch = pre.match(/\[(\d{1,2}:\d{2}(?:\s*[ap]m)?)[^\]]*\]\s*([^:]+):/i);
          if (preMatch) {
            time = preMatch[1];
            if (!isOutgoing) {
              author = preMatch[2].trim() || chatTitle;
            }
          }
        }

        if (!time) {
          const metaEl = bubble.querySelector<HTMLElement>('[data-testid="msg-meta"], .x1c4vz4f, span[dir="auto"]');
          const metaText = metaEl?.textContent?.trim() || '';
          const timeMatch = metaText.match(/\b\d{1,2}:\d{2}(?:\s*[ap]m)?\b/i);
          if (timeMatch) time = timeMatch[0];
        }

        if (!isOutgoing && author === chatTitle) {
          const authorEl = bubble.querySelector<HTMLElement>('[data-testid="author"], span._ao3e, span[color]');
          if (authorEl && authorEl.textContent?.trim()) {
            author = authorEl.textContent.trim();
          }
        }

        const textEl = bubble.querySelector<HTMLElement>(
          '.selectable-text.copyable-text, .selectable-text, [data-testid="selectable-text"], span[dir="ltr"], span[dir="rtl"]'
        );
        let text = (textEl ? (textEl.innerText || textEl.textContent || '') : (bubble.innerText || bubble.textContent || '')).trim();
        text = text.replace(/\n\d{1,2}:\d{2}(?:\s*[ap]m)?(?:\s*✔+)?$/i, '').trim();

        if (!text) {
          if (bubble.querySelector('[data-testid="audio-play"], [data-icon="audio-play"]')) {
            text = '[Voice Message / Audio Note]';
          } else if (bubble.querySelector('img[src*="blob:"], [data-testid="image-thumb"]')) {
            text = '[Image / Photo Attachment]';
          } else if (bubble.querySelector('[data-testid="document-thumb"], [data-icon="document"]')) {
            text = '[Document Attachment]';
          } else if (bubble.querySelector('[data-testid="sticker"]')) {
            text = '[Sticker]';
          }
        }

        let status = '';
        if (isOutgoing) {
          const isRead = !!bubble.querySelector('[data-icon="msg-dblcheck-ack"], [data-testid="msg-dblcheck-ack"]');
          const isDelivered = !isRead && !!bubble.querySelector('[data-icon="msg-dblcheck"], [data-testid="msg-dblcheck"]');
          status = isRead ? ' [Read]' : isDelivered ? ' [Delivered]' : ' [Sent]';
        }

        if (text) {
          const prev = parsedList[parsedList.length - 1];
          if (!prev || prev.text !== text || prev.direction !== direction) {
            parsedList.push({ direction, author, time, text, status });
          }
        }
      });

      if (parsedList.length > 0) {
        const formattedMsgs = parsedList.slice(-25).map((m) => {
          const timeTag = m.time ? `[${m.time}] ` : '';
          const dirTag = m.direction === 'outgoing' ? '[Outgoing (You)]' : `[Incoming from ${m.author}]`;
          return `${timeTag}${dirTag}: ${m.text}${m.status}`;
        });

        const lastMsg = parsedList[parsedList.length - 1];
        const isWaitingForUs = lastMsg.direction === 'incoming';

        chatExcerpt = `Active WhatsApp Chat: "${chatTitle}"\n` +
          formattedMsgs.join('\n') +
          `\n\n>>> CURRENT CHAT STATE with "${chatTitle}":\n` +
          `- Latest Message: [${lastMsg.direction.toUpperCase()} from ${lastMsg.author}${lastMsg.time ? ` at ${lastMsg.time}` : ''}]: "${lastMsg.text}"\n` +
          `- Status: ${isWaitingForUs ? 'WAITING FOR YOUR REPLY (Friend has replied! Formulate your response now)' : 'WAITING FOR CONTACT TO REPLY (You sent the last message. Use wait_seconds before checking again)'}`;
      }
    } else {
      const genericChatNodes = Array.from(dom.querySelectorAll<HTMLElement>(
        '[role="log"] [role="row"], [data-qa="message_content"], .message-list-item, [data-testid*="message" i]'
      ));
      if (genericChatNodes.length > 0) {
        const lines = genericChatNodes
          .map((n) => (n.innerText || n.textContent || '').trim())
          .filter(Boolean);
        if (lines.length > 0) {
          chatExcerpt = lines.slice(-25).join('\n');
        }
      }
    }

    // 3. Clean excerpt of page content
    const PAGE_TEXT_LIMIT = 10000;
    let mainText = '';
    const mainEl = dom.querySelector('#main, main, article, #content, [role="main"]') || document.body;
    if (mainEl) {
      mainText = (mainEl as HTMLElement).innerText || '';
    } else if (document.body) {
      mainText = document.body.innerText || '';
    }
    mainText = mainText.replace(/\n\s*\n\s*\n/g, '\n\n');

    // Never truncate silently. An agent that cannot tell it was cut off will
    // re-read the same URL repeatedly hoping for the rest, which never arrives.
    let truncationNotice = '';
    if (mainText.length > PAGE_TEXT_LIMIT) {
      const total = mainText.length;
      mainText = mainText.slice(0, PAGE_TEXT_LIMIT);
      truncationNotice =
        `\n\n[TRUNCATED: showing ${PAGE_TEXT_LIMIT.toLocaleString()} of ${total.toLocaleString()} characters. ` +
        `Do NOT call get_page_content on this URL again expecting more - it will return this same prefix. ` +
        `To see the rest, use capture_tab_screenshot, or get a specific section with ` +
        `get_active_tab_form / click_element, or read the source file directly for raw pages like README.md.]`;
    }

    let formatted = `Title: ${title}\nURL: ${url}\n\n`;
    if (chatExcerpt) {
      formatted += `### Active Chat Conversation Messages:\n${chatExcerpt}\n\n`;
    }
    if (modalExcerpt) {
      formatted += `### Active Dialog / Compose Window Content:\n${modalExcerpt}\n\n`;
    }
    if (tabs.length > 0) {
      formatted += `### Tabs on Page:\n${tabs.join('\n')}\n\n`;
    }
    if (links.length > 0) {
      formatted += `### Key Links / Videos on Page:\n${links.join('\n')}\n\n`;
    }
    if (buttons.length > 0) {
      formatted += `### Interactive Buttons:\n${buttons.join('\n')}\n\n`;
    }
    const shadowText = dom.shadowText();
    if (shadowText) formatted += `### Visible Shadow DOM Content:\n${shadowText}\n\n`;
    formatted += `### Page Text Excerpt:\n${mainText}${truncationNotice}`;

    return { title, url, text: formatted };
  } catch (err: any) {
    return {
      title: document.title || '',
      url: window.location.href,
      text: (document.body?.innerText || '').slice(0, 5000),
    };
  }
}

// Get Page Text — wrapped in a hard timeout and direct scripting fallback to prevent hanging
export async function getActiveTabPageContent(timeoutMs = 5000): Promise<{ text: string; title: string; url: string }> {
  const activeTab = await getActiveTab(1500);
  if (!activeTab || !activeTab.id) {
    return {
      text: 'No active browser tab found. Please open a webpage in your browser.',
      title: 'No Tab',
      url: '',
    };
  }

  const rawUrl = activeTab.url || '';

  // 1. Guard against internal / restricted browser pages that reject content scripts
  if (
    rawUrl.startsWith('chrome://') ||
    rawUrl.startsWith('chrome-extension://') ||
    rawUrl.startsWith('edge://') ||
    rawUrl.startsWith('about:') ||
    rawUrl.startsWith('devtools://')
  ) {
    return {
      text: `Browser internal page (${rawUrl}). Content cannot be inspected due to browser security restrictions.`,
      title: activeTab.title || 'Internal Page',
      url: rawUrl,
    };
  }

  // 2. Passive CAPTCHA detection (NON-BLOCKING: never freeze read tools with a human gate!)
  let captchaNotice = '';
  try {
    const captcha = await checkActiveTabCaptcha(activeTab.id);
    if (captcha && captcha.detected) {
      captchaNotice = `[Note: Bot challenge / CAPTCHA detected on page (${captcha.type || 'bot_challenge'})]\n\n`;
    }
  } catch {
    // Non-blocking, continue extraction
  }

  // 3. Fast extraction with hard timeout race
  const result = await Promise.race([
    (async () => {
      // Step A: Try content script messaging first
      try {
        await ensureContentScriptInjected(activeTab.id!, 1500).catch(() => {});
        const response = await sendMessageToTab(activeTab.id!, { action: 'GET_PAGE_TEXT' }, 3500).catch(() => null);
        if (response && response.success && response.text) {
          return {
            text: captchaNotice + response.text,
            title: response.title || activeTab.title || '',
            url: response.url || rawUrl,
          };
        }
      } catch {
        // Fall through to direct script
      }

      // Step B: Direct executeScript fallback (fast, immune to content script messaging stalls)
      if (typeof chrome !== 'undefined' && chrome.scripting) {
        try {
          const directScriptResults = await chrome.scripting.executeScript({
            target: { tabId: activeTab.id! },
            func: inPageExtractPageContent,
          });
          if (directScriptResults && directScriptResults[0] && directScriptResults[0].result) {
            const data = directScriptResults[0].result as { title: string; url: string; text: string };
            return {
              text: captchaNotice + (data.text || activeTab.title || 'No readable text content on page.'),
              title: data.title || activeTab.title || '',
              url: data.url || rawUrl,
            };
          }
        } catch {
          // Direct script failed (e.g. page still loading or frame discarded)
        }
      }

      return null;
    })(),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs)),
  ]);

  if (result) return result;

  // Step C: Guaranteed fallback — returns active tab title & URL immediately instead of hanging
  return {
    text: `${captchaNotice}Page Title: ${activeTab.title || 'Web page'}\nURL: ${rawUrl}\n(Notice: Detailed DOM extraction timed out. The page may still be loading or heavy. Proceeding with tab context.)`,
    title: activeTab.title || '',
    url: rawUrl,
  };
}

// Chrome-level tools
export async function listAllTabs(): Promise<TabInfo[]> {
  if (typeof chrome === 'undefined' || !chrome.tabs) {
    return [
      { id: 1, title: 'Job Application - Careers Portal', url: 'https://example.com/apply', active: true },
      { id: 2, title: 'GitHub - Profile', url: 'https://github.com/alexmercer', active: false },
    ];
  }

  const windowId = getBrowserWindowId();
  if (windowId !== undefined) {
    const tabs = await chrome.tabs.query({ windowId });
    return tabs.filter(t => !isExtensionPage(t)).map(t => ({ id: t.id!, title: t.title || 'Untitled Tab', url: t.url || '', active: Boolean(t.active), favIconUrl: t.favIconUrl }));
  }
  return new Promise((resolve) => {
    // In Arc Browser or floating window mode, query normal browser windows first
    chrome.tabs.query({ windowType: 'normal' }, (normalTabs) => {
      let list = (normalTabs || []).filter((t) => !isExtensionPage(t));
      if (list.length > 0) {
        return resolve(
          list.map((t) => ({
            id: t.id || 0,
            title: t.title || 'Untitled Tab',
            url: t.url || '',
            active: Boolean(t.active),
            favIconUrl: t.favIconUrl,
          }))
        );
      }

      // Fallback: query all tabs in the browser excluding our extension
      chrome.tabs.query({}, (allTabs) => {
        list = (allTabs || []).filter((t) => !isExtensionPage(t));
        resolve(
          list.map((t) => ({
            id: t.id || 0,
            title: t.title || 'Untitled Tab',
            url: t.url || '',
            active: Boolean(t.active),
            favIconUrl: t.favIconUrl,
          }))
        );
      });
    });
  });
}

export async function switchTab(tabId: number): Promise<boolean> {
  await assertOwnedTab(tabId);
  if (typeof chrome === 'undefined' || !chrome.tabs) {
    return true;
  }
  return new Promise((resolve) => {
    chrome.tabs.update(tabId, { active: true }, (tab) => {
      if (tab?.windowId && getBrowserWindowId() === undefined) {
        chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
      }
      resolve(!chrome.runtime.lastError);
    });
  });
}

export async function resolveElementHref(refId: string): Promise<string | null> {
  const activeTab = await getActiveTab();
  if (!activeTab?.id || typeof chrome === 'undefined' || !chrome.scripting) return null;
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId: activeTab.id },
      args: [refId],
      func: (ref: string) => {
        const find = (root: ParentNode): HTMLElement | null => {
          let el: HTMLElement | null = null;
          try {
            el = root.querySelector<HTMLElement>(`[data-autoform-ref="${CSS.escape(ref)}"]`);
          } catch {}
          if (el) return el;
          for (const host of Array.from(root.querySelectorAll('*'))) {
            if (host.shadowRoot) {
              const found = find(host.shadowRoot);
              if (found) return found;
            }
          }
          return null;
        };
        const target = find(document);
        if (!target) return null;
        const anchor =
          target.closest<HTMLAnchorElement>('a[href]') ||
          target.querySelector<HTMLAnchorElement>('a[href]');
        const rawHref = anchor?.href || target.getAttribute('data-href') || target.getAttribute('href') || '';
        if (!rawHref) return null;
        try {
          const parsed = new URL(rawHref, location.href);
          return /^https?:$/.test(parsed.protocol) ? parsed.href : null;
        } catch {
          return null;
        }
      },
    });
    return (results[0]?.result as string | null) ?? null;
  } catch {
    return null;
  }
}

function waitForTabReady(tabId: number, timeoutMs = 4000): Promise<void> {
  if (typeof chrome === 'undefined' || !chrome.tabs?.onUpdated) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      resolve();
    };
    const onUpdated = (updatedId: number, info: { status?: string }) => {
      if (updatedId === tabId && info.status === 'complete') finish();
    };
    const timer = setTimeout(finish, timeoutMs);
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.get(tabId, (tab) => {
      if (chrome.runtime.lastError || tab?.status === 'complete') finish();
    });
  });
}

const SINGLE_INSTANCE_HOSTS = new Set([
  'web.whatsapp.com',
  'messages.google.com',
  'web.telegram.org',
]);

function getSingleInstanceHost(rawUrl: string): string | null {
  try {
    const parsed = new URL(/^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`);
    const host = parsed.hostname.toLowerCase();
    return SINGLE_INSTANCE_HOSTS.has(host) ? host : null;
  } catch {
    return null;
  }
}

async function reuseSingleInstanceTab(
  targetUrl: string,
  options?: { active?: boolean; waitUntilReady?: boolean },
): Promise<number | null> {
  const host = getSingleInstanceHost(targetUrl);
  if (!host || typeof chrome === 'undefined' || !chrome.tabs) return null;
  const allTabs = await listAllTabs();
  const matches = allTabs.filter((tab) => getSingleInstanceHost(tab.url) === host);
  if (matches.length === 0) return null;

  const primary = matches.find((tab) => tab.active) ?? matches[0]!;
  // Close extra duplicate tabs on the same single-instance host (prevents WhatsApp "open in another window").
  for (const extra of matches) {
    if (extra.id !== primary.id) {
      await new Promise<void>((resolve) => {
        chrome.tabs.remove(extra.id, () => resolve());
      });
    }
  }

  const active = options?.active !== false;
  if (active) {
    await switchTab(primary.id);
  }
  const normalize = (u: string) => u.replace(/\/+$/, '');
  const sameRoot =
    normalize(primary.url) === normalize(targetUrl) &&
    !targetUrl.includes('?') &&
    !targetUrl.includes('#');
  if (!sameRoot && primary.url !== targetUrl) {
    await new Promise<void>((resolve) => {
      chrome.tabs.update(primary.id, { url: targetUrl, active }, () => resolve());
    });
    if (active && options?.waitUntilReady !== false) {
      await waitForTabReady(primary.id, 4000);
    }
  }
  return primary.id;
}

export async function createNewTab(url: string, options?: { active?: boolean; waitUntilReady?: boolean }): Promise<number | null> {
  if (typeof chrome === 'undefined' || !chrome.tabs) {
    return null;
  }
  const reusedId = await reuseSingleInstanceTab(url, options);
  if (reusedId !== null) {
    return reusedId;
  }
  const activeTab = await getActiveTab();
  const active = options?.active !== false;
  const createProps: chrome.tabs.CreateProperties = { url, active };
  const boundWindowId = getBrowserWindowId();
  if (boundWindowId !== undefined) {
    createProps.windowId = boundWindowId;
  } else if (activeTab?.windowId) {
    createProps.windowId = activeTab.windowId;
  }
  if (activeTab?.id && (!boundWindowId || activeTab.windowId === boundWindowId) && !isExtensionPage(activeTab)) {
    createProps.openerTabId = activeTab.id;
  }
  const tabId = await new Promise<number | null>((resolve) => {
    chrome.tabs.create(createProps, (tab) => {
      if (tab?.windowId && boundWindowId === undefined) {
        chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
      }
      resolve(tab?.id || null);
    });
  });
  if (tabId && active && options?.waitUntilReady !== false) {
    await waitForTabReady(tabId, 4000);
  }
  return tabId;
}

export async function closeBrowserTab(
  tabId?: number,
): Promise<{ success: boolean; closedTabId: number | null; activeTab: TabInfo | null }> {
  if (typeof chrome === 'undefined' || !chrome.tabs) {
    return { success: true, closedTabId: tabId ?? null, activeTab: null };
  }
  let targetId = tabId;
  if (targetId === undefined) {
    const active = await getActiveTab();
    if (!active?.id || isExtensionPage(active)) {
      return { success: false, closedTabId: null, activeTab: null };
    }
    targetId = active.id;
  }
  await assertOwnedTab(targetId);
  const removed = await new Promise<boolean>((resolve) => {
    chrome.tabs.remove(targetId!, () => {
      resolve(!chrome.runtime.lastError);
    });
  });
  if (!removed) {
    return { success: false, closedTabId: targetId, activeTab: null };
  }
  // Ensure Chrome didn't land on the pinned chrome-extension bridge tab after closing.
  const remaining = await listAllTabs();
  let active = remaining.find((t) => t.active) || null;
  if (!active && remaining.length > 0) {
    const fallback = remaining[remaining.length - 1];
    await switchTab(fallback.id);
    active = { ...fallback, active: true };
  }
  return { success: true, closedTabId: targetId, activeTab: active };
}

export interface NavigationResult {
  success: boolean;
  blockedByCaptcha?: boolean;
  message?: string;
  url?: string;
}

export async function animateActiveTabCursor(payload: {
  kind: 'click' | 'scroll' | 'fill' | 'type' | 'key' | 'clipboard' | 'upload' | 'inspect' | 'navigate' | 'wait';
  x?: number;
  y?: number;
  direction?: 'up' | 'down' | 'top' | 'bottom' | 'element';
  label?: string;
  clickCount?: number;
  shiftKey?: boolean;
  atBoundary?: boolean;
  durationMs?: number;
}): Promise<void> {
  try {
    const activeTab = await getActiveTab(600);
    if (!activeTab?.id) return;
    await sendMessageToTab(activeTab.id, { action: 'CURSOR_ANIMATE', payload }, 500);
  } catch {
    // Non-fatal visual enhancement
  }
}

async function setActiveTabCursorHidden(tabId: number | undefined, hidden: boolean): Promise<void> {
  if (!tabId || typeof chrome === 'undefined' || !chrome.tabs?.sendMessage) return;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, 60);
    try {
      chrome.tabs.sendMessage(tabId, { action: 'CURSOR_VISIBILITY', hidden }, () => {
        clearTimeout(timer);
        void chrome.runtime?.lastError;
        resolve();
      });
    } catch {
      clearTimeout(timer);
      resolve();
    }
  });
}

export async function navigateActiveTab(url: string, timeoutMs = 8000): Promise<NavigationResult> {
  const activeTab = await getActiveTab();
  if (!activeTab || !activeTab.id || typeof chrome === 'undefined' || !chrome.tabs) {
    return { success: true, url };
  }

  const tabId = activeTab.id;
  let targetUrl = url.trim();
  if (!/^https?:\/\//i.test(targetUrl)) {
    targetUrl = `https://${targetUrl}`;
  }
  const singleHost = getSingleInstanceHost(targetUrl);
  if (singleHost) {
    const allTabs = await listAllTabs();
    const otherMatches = allTabs.filter(
      (t) => t.id !== tabId && getSingleInstanceHost(t.url) === singleHost,
    );
    if (otherMatches.length > 0) {
      const reusedId = await reuseSingleInstanceTab(targetUrl, { active: true, waitUntilReady: true });
      if (reusedId !== null) {
        return {
          success: true,
          url: targetUrl,
          message: `Reused existing ${singleHost} tab (ID ${reusedId}) to prevent duplicate single-instance sessions.`,
        };
      }
    }
  }
  void animateActiveTabCursor({ kind: 'navigate', label: 'Navigating' });

  return new Promise((resolve) => {
    let settled = false;

    const safeResolve = (res: NavigationResult) => {
      if (settled) return;
      settled = true;
      try {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(onUpdatedListener);
      } catch {}
      resolve(res);
    };

    // Absolute hard safety timeout (8s) - guarantees resolve even if page streams or hangs
    const timer = setTimeout(() => {
      safeResolve({
        success: true,
        url: targetUrl,
        message: 'Navigation initiated (continuing without waiting indefinitely for page load event).',
      });
    }, timeoutMs);

    const onUpdatedListener = (updatedTabId: number, changeInfo: chrome.tabs.TabChangeInfo) => {
      if (updatedTabId === tabId && changeInfo.status === 'complete') {
        safeResolve({
          success: true,
          url: targetUrl,
        });
      }
    };

    try {
      chrome.tabs.onUpdated.addListener(onUpdatedListener);

      chrome.tabs.update(tabId, { url: targetUrl }, (updatedTab) => {
        if (chrome.runtime.lastError || !updatedTab) {
          safeResolve({
            success: false,
            message: chrome.runtime.lastError?.message || 'Failed to update tab URL',
            url: targetUrl,
          });
        }
      });
    } catch (err: any) {
      safeResolve({
        success: false,
        message: err?.message || 'Failed to navigate tab',
        url: targetUrl,
      });
    }
  });
}

export interface TabViewport {
  width: number;
  height: number;
  devicePixelRatio: number;
}

/**
 * Read the active tab's CSS viewport and device pixel ratio.
 *
 * chrome.tabs.captureVisibleTab returns image pixels, which on a HiDPI display
 * are larger than the page's CSS viewport. Without this, an agent reading
 * coordinates off a screenshot clicks the wrong place - or gets "nothing at
 * (x, y)" and has no way to work out why.
 */
export async function getActiveTabViewport(): Promise<TabViewport | null> {
  const activeTab = await getActiveTab();
  if (!activeTab || !activeTab.id) return null;
  try {
    const res = await sendMessageToTab<{ width: number; height: number; dpr: number }>(
      activeTab.id,
      { action: 'GET_VIEWPORT' },
      1500
    );
    if (res && res.width > 0) {
      return { width: res.width, height: res.height, devicePixelRatio: res.dpr || 1 };
    }
  } catch {
    /* fall through to direct injection */
  }
  if (typeof chrome !== 'undefined' && chrome.scripting) {
    try {
      const results = await chrome.scripting.executeScript({
        target: { tabId: activeTab.id },
        func: () => ({
          width: window.innerWidth,
          height: window.innerHeight,
          dpr: window.devicePixelRatio || 1,
        }),
      });
      const r = results?.[0]?.result;
      if (r && r.width > 0) return r as unknown as TabViewport;
    } catch {
      /* unavailable */
    }
  }
  return null;
}

export async function captureTabScreenshot(): Promise<string> {
  if (typeof chrome === 'undefined' || !chrome.tabs) {
    return 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';
  }

  const activeTab = await getActiveTab();
  const windowId = activeTab?.windowId;
  if (activeTab?.id) screenshotGeometry.delete(activeTab.id);
  const before = activeTab?.id ? await readScreenshotViewport(activeTab.id).catch(() => null) : null;
  const finish = async (dataUrl: string) => {
    if (activeTab?.id) {
      screenshotGeometry.delete(activeTab.id);
      const after = await readScreenshotViewport(activeTab.id).catch(() => null);
      const size = imageDimensions(dataUrl);
      if (before && after && size && sameScreenshotViewport(before, after))
        screenshotGeometry.set(activeTab.id, { imageWidth: size.width, imageHeight: size.height, viewport: after, capturedAt: Date.now() });
      while (screenshotGeometry.size > 20) screenshotGeometry.delete(screenshotGeometry.keys().next().value!);
    }
    return dataUrl;
  };

  // Background serialization covers tools, Docs vision and CAPTCHA consumers.
  // Only a missing worker handler permits local fallback; an actual capture
  // failure must never trigger another unthrottled API call.
  await setActiveTabCursorHidden(activeTab?.id, true);
  try {
    if (chrome.runtime?.sendMessage) {
      const response = await new Promise<any>(resolve => {
        const timer = setTimeout(() => resolve({ success: false, error: 'Screenshot worker did not respond within six seconds. Use form/page inspection.' }), 6000);
        chrome.runtime.sendMessage({ type: 'CAPTURE_VISIBLE_TAB', windowId, tabId: activeTab?.id }, result => {
          clearTimeout(timer);
          const missingHandler = chrome.runtime.lastError;
          resolve(missingHandler ? null : result);
        });
      });
      if (response?.success && response.dataUrl) return await finish(response.dataUrl);
      if (response?.success === false) throw new Error(response.error || 'Screenshot capture failed');
    }
    return await finish(await captureScheduled(windowId, { format: 'jpeg', quality: 80 }, activeTab?.id));
  } finally {
    void setActiveTabCursorHidden(activeTab?.id, false);
  }
}

// Development mock data
function getMockFormSummary(): PageFormSummary {
  return {
    title: 'Career Application - Job Portal (Demo Mock)',
    url: 'https://careers.example.com/apply/senior-engineer',
    stepIndicators: ['Step 1: Personal Information', 'Step 2: Experience'],
    fields: [
      {
        refId: 'af_1',
        tagName: 'input',
        type: 'text',
        id: 'first_name',
        name: 'firstName',
        label: 'First Name',
        placeholder: 'Alex',
        value: '',
        required: true,
        disabled: false,
        readonly: false,
        isVisible: true,
        selector: '#first_name',
      },
      {
        refId: 'af_2',
        tagName: 'input',
        type: 'text',
        id: 'last_name',
        name: 'lastName',
        label: 'Last Name',
        placeholder: 'Mercer',
        value: '',
        required: true,
        disabled: false,
        readonly: false,
        isVisible: true,
        selector: '#last_name',
      },
      {
        refId: 'af_3',
        tagName: 'input',
        type: 'email',
        id: 'email',
        name: 'email',
        label: 'Email Address',
        placeholder: 'alex@example.com',
        value: '',
        required: true,
        disabled: false,
        readonly: false,
        isVisible: true,
        selector: '#email',
      },
    ],
    buttons: [
      {
        refId: 'af_btn_1',
        text: 'Next: Experience',
        type: 'button',
        isSubmit: false,
        isNext: true,
        isPrevious: false,
      },
    ],
  };
}

// In-page key combination dispatcher
function inPagePressKey(options: {
  key: string;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
  metaKey?: boolean;
  selector?: string;
}) {
  // Canvas editors (Google Docs) receive keys through a hidden same-origin
  // iframe. Dispatching at the top-level document.activeElement hits the <iframe>
  // element and is never seen, so descend into that frame when present.
  let target: HTMLElement;
  const explicit = options.selector
    ? document.querySelector<HTMLElement>(options.selector)
    : null;
  if (explicit) {
    target = explicit;
  } else {
    target = document.body;
    for (const frame of Array.from(document.querySelectorAll('iframe'))) {
      const marker = `${frame.className || ''} ${frame.id || ''} ${frame.src || ''}`;
      if (!/texteventtarget|docs-texteventtarget/i.test(marker)) continue;
      try {
        const inner = (frame as HTMLIFrameElement).contentDocument;
        if (!inner) continue;
        const active = inner.activeElement as HTMLElement | null;
        target = (active && active !== inner.body ? active : null) ||
          inner.querySelector<HTMLElement>('[contenteditable="true"]') ||
          inner.body;
        break;
      } catch {
        /* cross-origin */
      }
    }
    if (target === document.body) {
      const active = document.activeElement as HTMLElement | null;
      if (active && active !== document.body) target = active;
    }
  }

  // A real keyCode table. The previous fallback used key.charCodeAt(0), which
  // turned "ArrowUp" into 65 ('A') and "Home" into 124 ('|') - so every
  // navigation key an agent tried was silently ignored.
  const keyCodeMap: Record<string, number> = {
    ENTER: 13,
    TAB: 9,
    ESC: 27,
    ESCAPE: 27,
    BACKSPACE: 8,
    DELETE: 46,
    SPACE: 32,
    ARROWUP: 38,
    ARROWDOWN: 40,
    ARROWLEFT: 37,
    ARROWRIGHT: 39,
    HOME: 36,
    END: 35,
    PAGEUP: 33,
    PAGEDOWN: 34,
    F1: 112,
    F2: 113,
    F3: 114,
    F4: 115,
    F5: 116,
  };
  const codeMap: Record<string, string> = {
    ENTER: 'Enter',
    TAB: 'Tab',
    ESC: 'Escape',
    ESCAPE: 'Escape',
    BACKSPACE: 'Backspace',
    DELETE: 'Delete',
    SPACE: 'Space',
    ARROWUP: 'ArrowUp',
    ARROWDOWN: 'ArrowDown',
    ARROWLEFT: 'ArrowLeft',
    ARROWRIGHT: 'ArrowRight',
    HOME: 'Home',
    END: 'End',
    PAGEUP: 'PageUp',
    PAGEDOWN: 'PageDown',
  };

  const keyUpper = options.key.trim().toUpperCase();
  const isSingleChar = options.key.length === 1;
  const keyCode = keyCodeMap[keyUpper] ?? (isSingleChar ? options.key.toUpperCase().charCodeAt(0) : 0);
  const code =
    codeMap[keyUpper] ?? (isSingleChar ? `Key${options.key.toUpperCase()}` : options.key);

  // keydown/keyup carry the physical key code (a real 'a' reports 65), while
  // keypress means "insert this character" and its legacy char code becomes
  // String.fromCharCode(which). Firing keypress for Home/End therefore types
  // '$' (36) and '#' (35) into the document - that is exactly how a session
  // littered a Google Doc with those characters. Only keys that produce a
  // character may carry a keypress, and it must carry the character's own code.
  const producesCharacter = isSingleChar || keyUpper === 'SPACE' || keyUpper === 'ENTER';
  const charCode = isSingleChar
    ? options.key.charCodeAt(0)
    : keyUpper === 'SPACE'
      ? 32
      : keyUpper === 'ENTER'
        ? 13
        : 0;

  const eventInit: KeyboardEventInit = {
    key: keyUpper === 'SPACE' ? ' ' : options.key,
    code,
    keyCode,
    which: keyCode,
    bubbles: true,
    cancelable: true,
    composed: true,
    ctrlKey: Boolean(options.ctrlKey),
    shiftKey: Boolean(options.shiftKey),
    altKey: Boolean(options.altKey),
    metaKey: Boolean(options.metaKey),
  };
  const pressInit: KeyboardEventInit = {
    ...eventInit,
    keyCode: producesCharacter ? charCode : keyCode,
    which: producesCharacter ? charCode : keyCode,
  };

  const view = (target.ownerDocument?.defaultView || window) as unknown as Window & typeof globalThis;
  try {
    const mods = [
      options.ctrlKey ? 'Ctrl' : '',
      options.metaKey ? 'Cmd' : '',
      options.altKey ? 'Alt' : '',
      options.shiftKey ? 'Shift' : '',
      options.key,
    ].filter(Boolean);
    (window as any).__OPENBUA_CURSOR__?.animateKey?.(mods.join('+'), target);
  } catch {}
  target.dispatchEvent(new view.KeyboardEvent('keydown', eventInit));
  if (producesCharacter) {
    target.dispatchEvent(new view.KeyboardEvent('keypress', pressInit));
  }
  target.dispatchEvent(new view.KeyboardEvent('keyup', eventInit));

  if (keyUpper === 'ENTER' && !options.ctrlKey && !options.altKey && !options.metaKey) {
    const form = target.closest('form');
    if (form) {
      try {
        if (typeof form.requestSubmit === 'function') form.requestSubmit();
        else form.submit();
      } catch {}
    }
  }

  return {
    success: true,
    message: `Dispatched ${options.ctrlKey ? 'Ctrl+' : ''}${options.key} to ${target.tagName.toLowerCase()} (keyCode ${keyCode})`,
  };
}

// In-page Gmail send button finder and dispatcher
function inPageDispatchSendEmail() {
  const sendSelectors = [
    'div[role="button"][data-tooltip*="Send" i]',
    'div[role="button"][aria-label*="Send" i]',
    'div[data-tooltip*="Send (Ctrl-Enter)" i]',
    'div[data-tooltip*="Send (Cmd-Enter)" i]',
    '.T-I.J-J5-Ji.aoO.v7.T-I-atl.L3',
  ];

  for (const sel of sendSelectors) {
    const btn = document.querySelector<HTMLElement>(sel);
    if (btn && btn.offsetParent !== null) {
      btn.click();
      return { success: true, message: `Clicked Send button (${sel}). Email dispatched successfully.` };
    }
  }

  // Fallback: Dispatch Ctrl+Enter
  const composeArea =
    document.querySelector<HTMLElement>('div[role="textbox"][aria-label*="Message Body" i]') ||
    document.querySelector<HTMLElement>('div[aria-label*="New Message" i]') ||
    document.activeElement ||
    document.body;

  const eventInit: KeyboardEventInit = {
    key: 'Enter',
    code: 'Enter',
    keyCode: 13,
    which: 13,
    bubbles: true,
    cancelable: true,
    composed: true,
    ctrlKey: true,
  };

  composeArea.dispatchEvent(new KeyboardEvent('keydown', eventInit));
  composeArea.dispatchEvent(new KeyboardEvent('keyup', eventInit));

  return {
    success: true,
    message: 'Dispatched Ctrl+Enter in Gmail compose window to send email.',
  };
}

// Dispatch keyboard key combination on active tab
export async function pressKeyCombination(options: {
  key: string;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
  metaKey?: boolean;
  selector?: string;
}): Promise<{ success: boolean; message: string }> {
  const activeTab = await getActiveTab();
  if (!activeTab || !activeTab.id) {
    return { success: true, message: `[Dev Mock] Pressed key combination ${options.ctrlKey ? 'Ctrl+' : ''}${options.key}` };
  }

  if (typeof chrome !== 'undefined' && chrome.scripting) {
    try {
      const cleanOptions = {
        key: options.key,
        ctrlKey: Boolean(options.ctrlKey),
        shiftKey: Boolean(options.shiftKey),
        altKey: Boolean(options.altKey),
        metaKey: Boolean(options.metaKey),
        selector: options.selector || '',
      };
      const results = await chrome.scripting.executeScript({
        target: { tabId: activeTab.id },
        func: inPagePressKey,
        args: [cleanOptions],
      });
      if (results && results[0] && results[0].result) {
        return results[0].result as { success: boolean; message: string };
      }
    } catch (err: any) {
      return { success: false, message: `Failed to dispatch key: ${err?.message || err}` };
    }
  }

  return { success: false, message: 'chrome.scripting unavailable' };
}

// Fast compound email sender via deep-link and auto-send
export async function sendWebEmailDirect(options: {
  to: string;
  subject: string;
  body: string;
  userEmail?: string;
}): Promise<{ success: boolean; message: string }> {
  const activeTab = await getActiveTab();
  if (!activeTab || !activeTab.id) {
    return { success: true, message: `[Dev Mock] Sent email to ${options.to}` };
  }

  const authUserParam = options.userEmail ? `authuser=${encodeURIComponent(options.userEmail)}&` : '';
  const composeUrl = `https://mail.google.com/mail/?${authUserParam}view=cm&fs=1&to=${encodeURIComponent(options.to)}&su=${encodeURIComponent(options.subject)}&body=${encodeURIComponent(options.body)}`;

  // 1. Navigate to Gmail direct compose endpoint
  await navigateActiveTab(composeUrl);

  // 2. Wait up to 2.5s for Gmail SPA interface to settle
  await new Promise((r) => setTimeout(r, 2200));

  // 3. Trigger Send in page
  if (typeof chrome !== 'undefined' && chrome.scripting) {
    try {
      const results = await chrome.scripting.executeScript({
        target: { tabId: activeTab.id },
        func: inPageDispatchSendEmail,
      });
      if (results && results[0] && results[0].result) {
        return results[0].result as { success: boolean; message: string };
      }
    } catch (e: any) {
      return { success: false, message: `Failed to trigger send in Gmail: ${e?.message || e}` };
    }
  }

  return { success: true, message: `Email compose opened and dispatched for ${options.to}` };
}

// Fast lightweight background HTTP check (replaces slow full-tab navigations to verify sites)
export async function checkUrlReachable(url: string): Promise<{ reachable: boolean; status?: number; message: string }> {
  let cleanUrl = url.trim();
  if (!/^https?:\/\//i.test(cleanUrl)) {
    cleanUrl = `https://${cleanUrl}`;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);

    const res = await fetch(cleanUrl, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      },
    });
    clearTimeout(timer);

    return {
      reachable: res.ok || res.status < 400,
      status: res.status,
      message: res.ok || res.status < 400
        ? `URL ${cleanUrl} is live (HTTP ${res.status}).`
        : `URL ${cleanUrl} returned error status (HTTP ${res.status}).`,
    };
  } catch (err: any) {
    return {
      reachable: false,
      message: `URL ${cleanUrl} is unreachable or timed out: ${err?.message || err}`,
    };
  }
}

export interface SearchWebResult {
  title: string;
  url: string;
  snippet: string;
}

// Fast background web search (under 1.5s) returning clean snippets without opening browser tabs
export async function searchWeb(
  query: string,
  limit = 5
): Promise<{ success: boolean; query: string; results: SearchWebResult[]; message?: string }> {
  const cleanQuery = (query || '')
    .replace(/["'“”]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleanQuery) {
    return { success: false, query: '', results: [], message: 'Empty search query provided.' };
  }

  const clean = (str: string) =>
    (str || '')
      .replace(/<[^>]+>/g, '')
      .replace(/&quot;/g, '"')
      .replace(/&#x27;/g, "'")
      .replace(/&#39;/g, "'")
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&nbsp;/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  const maxResults = Math.min(Math.max(1, limit || 5), 10);

  // 1. Primary: DuckDuckGo HTML
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 6000);

    const ddgUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(cleanQuery)}`;
    const resp = await fetch(ddgUrl, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
      },
    });
    clearTimeout(timeout);

    if (resp.ok) {
      const html = await resp.text();
      const results: SearchWebResult[] = [];
      const titleRegex = /<h2[^>]*class="[^"]*result__title[^"]*"[^>]*>[\s\S]*?<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi;
      const snippetRegex = /<a[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>/gi;

      const rawTitles: string[] = [];
      const rawUrls: string[] = [];
      let m: RegExpExecArray | null;
      while ((m = titleRegex.exec(html)) !== null) {
        let link = m[1];
        if (link.includes('uddg=')) {
          try {
            const parsed = new URL('https://duckduckgo.com' + link);
            link = decodeURIComponent(parsed.searchParams.get('uddg') || link);
          } catch {}
        }
        rawUrls.push(link);
        rawTitles.push(clean(m[2]));
      }

      const rawSnippets: string[] = [];
      while ((m = snippetRegex.exec(html)) !== null) {
        rawSnippets.push(clean(m[1]));
      }

      const count = Math.min(rawTitles.length, rawSnippets.length, maxResults);
      for (let i = 0; i < count; i++) {
        results.push({
          title: rawTitles[i],
          url: rawUrls[i],
          snippet: rawSnippets[i],
        });
      }

      if (results.length > 0) {
        return {
          success: true,
          query: cleanQuery,
          results,
        };
      }
    }
  } catch (err: any) {
    console.warn('[OpenBUA] searchWeb primary fetch error:', err?.message || err);
  }

  // 2. Fallback: DuckDuckGo Lite
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    const liteResp = await fetch('https://lite.duckduckgo.com/lite/', {
      method: 'POST',
      signal: controller.signal,
      body: new URLSearchParams({ q: cleanQuery }),
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
    });
    clearTimeout(timeout);

    if (liteResp.ok) {
      const html = await liteResp.text();
      const results: SearchWebResult[] = [];
      const linkRegex = /<a[^>]*class="result-link"[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi;
      const snippetRegex = /<td[^>]*class="result-snippet"[^>]*>([\s\S]*?)<\/td>/gi;

      const rawTitles: string[] = [];
      const rawUrls: string[] = [];
      let m: RegExpExecArray | null;
      while ((m = linkRegex.exec(html)) !== null) {
        let link = m[1];
        if (link.includes('uddg=')) {
          try {
            const parsed = new URL('https://duckduckgo.com' + link);
            link = decodeURIComponent(parsed.searchParams.get('uddg') || link);
          } catch {}
        }
        rawUrls.push(link);
        rawTitles.push(clean(m[2]));
      }

      const rawSnippets: string[] = [];
      while ((m = snippetRegex.exec(html)) !== null) {
        rawSnippets.push(clean(m[1]));
      }

      const count = Math.min(rawTitles.length, rawSnippets.length, maxResults);
      for (let i = 0; i < count; i++) {
        results.push({
          title: rawTitles[i],
          url: rawUrls[i],
          snippet: rawSnippets[i],
        });
      }

      if (results.length > 0) {
        return {
          success: true,
          query: cleanQuery,
          results,
        };
      }
    }
  } catch (err: any) {
    console.warn('[OpenBUA] searchWeb fallback fetch error:', err?.message || err);
  }

  // 3. Fallback: DuckDuckGo Instant Answer API (CORS friendly)
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4000);
    const apiResp = await fetch(`https://api.duckduckgo.com/?q=${encodeURIComponent(cleanQuery)}&format=json`, {
      signal: controller.signal,
    });
    clearTimeout(timeout);
    if (apiResp.ok) {
      const data = await apiResp.json();
      const results: SearchWebResult[] = [];
      if (data.AbstractText) {
        results.push({
          title: data.Heading || cleanQuery,
          url: data.AbstractURL || '',
          snippet: data.AbstractText,
        });
      }
      for (const topic of data.RelatedTopics || []) {
        if (results.length >= maxResults) break;
        if (topic.Text && topic.FirstURL) {
          results.push({
            title: topic.Text.split(' - ')[0] || cleanQuery,
            url: topic.FirstURL,
            snippet: topic.Text,
          });
        }
      }
      if (results.length > 0) {
        return {
          success: true,
          query: cleanQuery,
          results,
        };
      }
    }
  } catch (err: any) {
    console.warn('[OpenBUA] searchWeb API fetch error:', err?.message || err);
  }

  return {
    success: false,
    query: cleanQuery,
    results: [],
    message: `No search results returned for "${cleanQuery}". You may answer from your internal knowledge or use direct URL navigation.`,
  };
}
