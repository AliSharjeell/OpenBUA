import {
  clickActiveTabElement,
  closeBrowserTab,
  createNewTab,
  fillActiveTabFields,
  getActiveTab,
  pressKeyCombination,
  resolveElementHref,
  scrollActiveTab,
  switchTab,
} from './browser-bridge';

export interface FastStep {
  readonly op: 'click' | 'fill' | 'wait_for' | 'scroll' | 'key' | 'new_tab' | 'switch_tab' | 'close_tab';
  readonly refId?: string;
  readonly selector?: string;
  readonly text?: string;
  readonly value?: string;
  readonly url?: string;
  readonly tabId?: number;
  readonly pressEnter?: boolean;
  readonly direction?: 'up' | 'down' | 'top' | 'bottom' | 'element';
  readonly key?: string;
  readonly waitForMs?: number;
}

export interface FastStepOutcome {
  readonly index: number;
  readonly op: FastStep['op'];
  readonly ok: boolean;
  readonly elapsedMs: number;
  readonly message: string;
}

export interface FastSequenceResult {
  readonly ok: boolean;
  readonly completed: number;
  readonly total: number;
  readonly failedAt?: number;
  readonly totalElapsedMs: number;
  readonly steps: FastStepOutcome[];
}

// Self-contained function serialized into the active tab via chrome.scripting.executeScript.
// Observe DOM changes synchronously after the initial lookup. Timers cover CSS-only transitions.
export async function inPageWaitTargetReady(options: {
  refId?: string;
  selector?: string;
  text?: string;
  timeoutMs: number;
  requireEnabled: boolean;
}): Promise<{ found: boolean; elapsedMs: number; label?: string }> {
  const started = Date.now();
  const timeoutMs = Math.max(0, Math.min(5000, options.timeoutMs || 0));
  const deadline = started + timeoutMs;
  const queryText = (options.text || '').trim().toLowerCase();
  const queryNorm = queryText.replace(/\s+/g, '');

  const isVisible = (el: HTMLElement): boolean => {
    if (!el.isConnected || el.hidden) return false;
    if (el.getClientRects().length === 0) return false;
    const style = getComputedStyle(el);
    return style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0';
  };

  const isEnabled = (el: HTMLElement): boolean =>
    !el.closest(':disabled,[inert],[aria-disabled="true"]');

  const findNow = (): HTMLElement | null => {
    if (options.refId) {
      const el = document.querySelector<HTMLElement>(
        `[data-autoform-ref="${CSS.escape(options.refId)}"]`,
      );
      if (el && isVisible(el) && (!options.requireEnabled || isEnabled(el))) return el;
      return null;
    }

    const dialogs = Array.from(
      document.querySelectorAll<HTMLElement>(
        'dialog[open],[role="dialog"]:not([aria-hidden="true"]),[aria-modal="true"],[role="menu"],[role="alertdialog"]',
      ),
    ).filter(isVisible);
    const searchRoots: ParentNode[] = [...dialogs, document];

    if (options.selector) {
      for (const root of searchRoots) {
        try {
          const matches = Array.from(root.querySelectorAll<HTMLElement>(options.selector));
          for (const el of matches) {
            if (isVisible(el) && (!options.requireEnabled || isEnabled(el))) return el;
          }
        } catch {
          return null;
        }
      }
      return null;
    }

    if (queryText) {
      const sel =
        'button,a[href],[role="button"],[role="menuitem"],[role="option"],[role="tab"],input[type="submit"],input[type="button"],textarea,[contenteditable="true"],[role="textbox"]';
      for (const root of searchRoots) {
        const candidates = Array.from(root.querySelectorAll<HTMLElement>(sel)).filter(
          (el) => isVisible(el) && (!options.requireEnabled || isEnabled(el)),
        );
        let bestSubstring: { el: HTMLElement; len: number } | null = null;
        for (const el of candidates) {
          const raw = (
            el.getAttribute('aria-label') ||
            el.textContent ||
            (el as HTMLInputElement).value ||
            el.getAttribute('placeholder') ||
            ''
          )
            .replace(/\s+/g, ' ')
            .trim()
            .toLowerCase();
          if (!raw) continue;
          const norm = raw.replace(/\s+/g, '');
          if (raw === queryText || norm === queryNorm) return el;
          if (raw.includes(queryText) || norm.includes(queryNorm)) {
            if (!bestSubstring || raw.length < bestSubstring.len) {
              bestSubstring = { el, len: raw.length };
            }
          }
        }
        if (bestSubstring) return bestSubstring.el;
      }
    }
    return null;
  };

  const probe = () => {
    const match = findNow();
    if (match) {
      const label = (
        match.getAttribute('aria-label') ||
        match.textContent ||
        (match as HTMLInputElement).placeholder ||
        match.tagName
      )
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 80);
      return { found: true, elapsedMs: Date.now() - started, label };
    }
    if (Date.now() >= deadline) {
      return { found: false, elapsedMs: Date.now() - started };
    }
    return null;
  };
  const immediate = probe();
  if (immediate) return immediate;
  return new Promise((resolve) => {
    const observer = new MutationObserver(check);
    const fallback = window.setInterval(check, 150);
    const timeout = window.setTimeout(() => finish(probe() ?? {
      found: false, elapsedMs: Date.now() - started,
    }), Math.max(0, deadline - Date.now()));
    function finish(result: NonNullable<ReturnType<typeof probe>>) {
      observer.disconnect();
      window.clearTimeout(timeout);
      window.clearInterval(fallback);
      resolve(result);
    }
    function check() {
      const result = probe();
      if (result) finish(result);
    }
    observer.observe(document, {
      childList: true, subtree: true, characterData: true, attributes: true,
    });
  });
}

export async function waitForTargetReady(
  tabId: number,
  options: {
    refId?: string;
    selector?: string;
    text?: string;
    timeoutMs?: number;
    requireEnabled?: boolean;
  },
): Promise<{ found: boolean; elapsedMs: number; label?: string }> {
  if (typeof chrome === 'undefined' || !chrome.scripting) {
    return { found: true, elapsedMs: 0 };
  }
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      func: inPageWaitTargetReady,
      args: [
        {
          refId: options.refId,
          selector: options.selector,
          text: options.text,
          timeoutMs: options.timeoutMs ?? 1500,
          requireEnabled: options.requireEnabled ?? true,
        },
      ],
    });
    return results[0]?.result ?? { found: false, elapsedMs: 0 };
  } catch {
    return { found: false, elapsedMs: 0 };
  }
}

export async function runFastSteps(
  steps: readonly FastStep[],
  stopOnError = true,
): Promise<FastSequenceResult> {
  const started = Date.now();
  const outcomes: FastStepOutcome[] = [];

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    const stepStart = Date.now();
    const activeTab = await getActiveTab();
    const tabId = activeTab?.id;
    const waitMs = Math.max(0, Math.min(5000, step.waitForMs ?? (i === 0 ? 500 : 1800)));

    try {
      if (!tabId && ['click', 'fill', 'key', 'scroll'].includes(step.op)) {
        throw new Error('No active browser tab for ' + step.op);
      }
      if (step.op === 'wait_for') {
        if (!tabId) throw new Error('No active tab');
        const ready = await waitForTargetReady(tabId, {
          refId: step.refId,
          selector: step.selector,
          text: step.text,
          timeoutMs: step.waitForMs ?? 2000,
          requireEnabled: true,
        });
        outcomes.push({
          index: i,
          op: step.op,
          ok: ready.found,
          elapsedMs: Date.now() - stepStart,
          message: ready.found
            ? `Ready (${ready.elapsedMs}ms): ${ready.label || step.text || step.selector || step.refId}`
            : `Timed out waiting for ${step.text || step.selector || step.refId}`,
        });
        if (!ready.found && stopOnError) {
          return {
            ok: false,
            completed: outcomes.filter((o) => o.ok).length,
            total: steps.length,
            failedAt: i,
            totalElapsedMs: Date.now() - started,
            steps: outcomes,
          };
        }
        continue;
      }

      if (step.op === 'click') {
        if (tabId && waitMs > 0 && (step.refId || step.selector || step.text)) {
          const ready = await waitForTargetReady(tabId, {
            refId: step.refId,
            selector: step.selector,
            text: step.text,
            timeoutMs: waitMs,
            requireEnabled: true,
          });
          if (!ready.found) {
            outcomes.push({
              index: i,
              op: step.op,
              ok: false,
              elapsedMs: Date.now() - stepStart,
              message: `Click target not ready after ${ready.elapsedMs}ms: ${step.text || step.selector || step.refId}`,
            });
            if (stopOnError) {
              return {
                ok: false,
                completed: outcomes.filter((o) => o.ok).length,
                total: steps.length,
                failedAt: i,
                totalElapsedMs: Date.now() - started,
                steps: outcomes,
              };
            }
            continue;
          }
        }
        const res = await clickActiveTabElement({
          refId: step.refId,
          selector: step.selector,
          text: step.text,
        });
        outcomes.push({
          index: i,
          op: step.op,
          ok: res.success,
          elapsedMs: Date.now() - stepStart,
          message: res.message,
        });
        if (!res.success && stopOnError) {
          return {
            ok: false,
            completed: outcomes.filter((o) => o.ok).length,
            total: steps.length,
            failedAt: i,
            totalElapsedMs: Date.now() - started,
            steps: outcomes,
          };
        }
        continue;
      }

      if (step.op === 'fill') {
        const selector = step.selector || (!step.refId ? 'textarea,[role="textbox"],[contenteditable="true"],input:not([type="hidden"])' : undefined);
        if (tabId && waitMs > 0) {
          const ready = await waitForTargetReady(tabId, {
            refId: step.refId,
            selector,
            text: step.text,
            timeoutMs: waitMs,
            requireEnabled: true,
          });
          if (!ready.found) {
            outcomes.push({
              index: i,
              op: step.op,
              ok: false,
              elapsedMs: Date.now() - stepStart,
              message: `Fill target not ready after ${ready.elapsedMs}ms: ${step.selector || step.refId || step.text}`,
            });
            if (stopOnError) {
              return {
                ok: false,
                completed: outcomes.filter((o) => o.ok).length,
                total: steps.length,
                failedAt: i,
                totalElapsedMs: Date.now() - started,
                steps: outcomes,
              };
            }
            continue;
          }
        }
        const res = await fillActiveTabFields(
          [
            {
              refId: step.refId,
              selector,
              value: step.value ?? '',
              pressEnter: Boolean(step.pressEnter),
            },
          ],
          Boolean(step.pressEnter),
        );
        const ok = res.errors.length === 0 && res.successCount > 0;
        outcomes.push({
          index: i,
          op: step.op,
          ok,
          elapsedMs: Date.now() - stepStart,
          message: ok
            ? `Filled (${(step.value ?? '').length} chars)`
            : res.errors.join('; ') || 'Field not filled',
        });
        if (!ok && stopOnError) {
          return {
            ok: false,
            completed: outcomes.filter((o) => o.ok).length,
            total: steps.length,
            failedAt: i,
            totalElapsedMs: Date.now() - started,
            steps: outcomes,
          };
        }
        continue;
      }

      if (step.op === 'scroll') {
        const res = await scrollActiveTab({
          direction: step.direction || 'down',
          selector: step.selector,
        });
        outcomes.push({
          index: i,
          op: step.op,
          ok: res.success,
          elapsedMs: Date.now() - stepStart,
          message: res.message || `Scrolled ${step.direction || 'down'}`,
        });
        continue;
      }

      if (step.op === 'key') {
        const res = await pressKeyCombination({ key: step.key || 'Enter' });
        outcomes.push({
          index: i,
          op: step.op,
          ok: res.success,
          elapsedMs: Date.now() - stepStart,
          message: res.message,
        });
        continue;
      }

      if (step.op === 'new_tab') {
        let targetUrl = (step.url || '').trim();
        if (!targetUrl && step.refId) {
          targetUrl = (await resolveElementHref(step.refId)) || '';
        }
        if (!/^https?:\/\//i.test(targetUrl)) {
          outcomes.push({
            index: i,
            op: step.op,
            ok: false,
            elapsedMs: Date.now() - stepStart,
            message: `No HTTP/HTTPS URL resolved for new_tab (${step.url || step.refId || ''})`,
          });
          if (stopOnError) {
            return {
              ok: false,
              completed: outcomes.filter((o) => o.ok).length,
              total: steps.length,
              failedAt: i,
              totalElapsedMs: Date.now() - started,
              steps: outcomes,
            };
          }
          continue;
        }
        const newId = await createNewTab(targetUrl);
        const ok = Boolean(newId);
        outcomes.push({
          index: i,
          op: step.op,
          ok,
          elapsedMs: Date.now() - stepStart,
          message: ok ? `Opened tab ${newId} (${targetUrl})` : `Failed to open tab (${targetUrl})`,
        });
        if (!ok && stopOnError) {
          return {
            ok: false,
            completed: outcomes.filter((o) => o.ok).length,
            total: steps.length,
            failedAt: i,
            totalElapsedMs: Date.now() - started,
            steps: outcomes,
          };
        }
        continue;
      }

      if (step.op === 'switch_tab') {
        const ok = typeof step.tabId === 'number' ? await switchTab(step.tabId) : false;
        outcomes.push({
          index: i,
          op: step.op,
          ok,
          elapsedMs: Date.now() - stepStart,
          message: ok ? `Switched to tab ${step.tabId}` : `Failed to switch to tab ${step.tabId}`,
        });
        if (!ok && stopOnError) {
          return {
            ok: false,
            completed: outcomes.filter((o) => o.ok).length,
            total: steps.length,
            failedAt: i,
            totalElapsedMs: Date.now() - started,
            steps: outcomes,
          };
        }
        continue;
      }

      if (step.op === 'close_tab') {
        const res = await closeBrowserTab(step.tabId);
        outcomes.push({
          index: i,
          op: step.op,
          ok: res.success,
          elapsedMs: Date.now() - stepStart,
          message: res.success
            ? `Closed tab ${res.closedTabId ?? ''}${res.activeTab ? ` -> active tab ${res.activeTab.id}` : ''}`
            : `Failed to close tab ${step.tabId ?? '(active)'}`,
        });
        if (!res.success && stopOnError) {
          return {
            ok: false,
            completed: outcomes.filter((o) => o.ok).length,
            total: steps.length,
            failedAt: i,
            totalElapsedMs: Date.now() - started,
            steps: outcomes,
          };
        }
        continue;
      }
    } catch (err: any) {
      outcomes.push({
        index: i,
        op: step.op,
        ok: false,
        elapsedMs: Date.now() - stepStart,
        message: String(err?.message || err),
      });
      if (stopOnError) {
        return {
          ok: false,
          completed: outcomes.filter((o) => o.ok).length,
          total: steps.length,
          failedAt: i,
          totalElapsedMs: Date.now() - started,
          steps: outcomes,
        };
      }
    }
  }

  return {
    ok: outcomes.every((o) => o.ok),
    completed: outcomes.filter((o) => o.ok).length,
    total: steps.length,
    totalElapsedMs: Date.now() - started,
    steps: outcomes,
  };
}
