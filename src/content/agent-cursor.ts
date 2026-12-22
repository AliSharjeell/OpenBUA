/**
 * OpenBUA Connected Agent Cursor Engine
 *
 * Maintains a single persistent, smoothly gliding cursor assembly across
 * actions so clicks, scrolls, typing, form fills, key presses, uploads, and
 * navigation visually connect into one fluid motion.
 */

export const OPENBUA_CURSOR_BASE64 =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAGAAAABgCAYAAADimHc4AAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsMAAA7DAcdvqGQAAA4lSURBVHhe7Vx5dFTVHQ77phz3aq1Wjxv+4UKrpcXMTEIggCIIshkEZAlb2CIEmMkyJCwhQCAhIYQlCYQlkLDvCAJVUmTzKC6tcqDHtqcVj1Wrh4qQ+X397pv70iFMCAkDTsL7zvmdmcy8ue/e3/e+33LfTEIsWPjZICKN9VMLNwrFxWi044Oy2N0fSemeD+WLPR97Ptn/F8nZfkJa6UMsXC9sKJXntr4vJw6eAfb+Gdj9EbDvU+Dw3wCScG7b8bIofaiFQKP4PYnbeMJzYefHwPrDgo1HBJuOCrYcE2w9LthLIg58DlAVNv0RC4HAsrflwaLDnl3bPwGK3wPWHhIU/0lQQhI2vEciSMJmkqCIOHgK2Hbc8wGAevrjFq4Fyw9Kr1Wl8tVGurTwj8CqdwRr3hUUkYR1JKGYJKwnCRu0GrYeZ2iiErYdk+f1EBZqgqQCNMk7INlrjgArS4H8twXLDwhWHBSsJAmrScIakrC21EtEuRpIxH6qYPORsqF6KAvVxfzteGbJfjmx+hiwZB9tr2DZPkHefkEBSaAqqAYx1KCIUGpQRJhq2PsZSETZCD2cheogcyeic/bKubx3gOxdgpzdgty3BItJwlKSwHyAfBJRrgZNhK8adjFXMEn31kNauBokZZ9tMX8HChYzzmftATK2CxbsFGSRhIUkYdEeLxFKDYqIPBLhqwYzLBUxXG1hviAZkXpoC1UhpUSenb3dczLnIDBnCzB3i2DeNsF8kpC5gySQCFMNiojFiggfNSgilBoUEasPASVHgTWH5Xd6eAtXAp0/KHWrnEvfDczcIJi1STB7s5AIQfpWLxGGGjQRSg05Wg1mWFJqMMPSyne9ldLqUjyhT2HBH6Jz0TC5RBam7QRmbAJSigXT1wtmkITUjYI0TYRSgyLCVIMKS0oNZlgy1KCSNElQSbqQuWP5fs9/mRPu06eyUBFT8vBwwjopTd0BTC0BppMAZSl8Pq3ES4ShBkWEVsNckpC5C8hhVZSzl3mCz42wVEENK0gA1XB22SG5RZ/Ogi9i86Wzq0jOJm+m8zcCE/O+x7C0kxiX/QVmMP4rNST7qoGWxmOz6PiZxT8gLusk3AVfIHe/JkKHJTNJL2cIWrrXcyrB6oQvx/gCTJ68BnCu9VqHAfNx210PoHGjRmjWvCWeeqEvJud/ZagheZ0YalAkpPNq7zFyIe6450E00sc+H94Paeu/MUgww5JK0gUkIPctzzF9SgsK0W40G5MnqyYXA7HLgSnrgIjXM8G30KhBfTRt2gxNGjcx/n6oVSiS1p7HVB47lSTMYY54NSbfeK9h/Xr62MbG30+2jsSCXRfB3sGbpElCAaugnN2e3XzfgsKQbHlk1DIcm1AExCwBxhYAI7K/Rcvb70Wjhg3QrFmLS4wfQffRRZi+FXCThKQ1P+KeXz6OBvXqVTi2uXFstHsXchiOzCSdRwKydnlWGie/2TEgUzpEL/F8NXoFMGyRYESuYByf93Id4ZUfwqu5eQWneglo03k8UpgPpq4HRmecNl5v0qSp32Nf7D8TOQdQXrIuYwhi2TrXmMDNjAEZEjMkF4jmVT84WzB0oSA6RzCaIaj7pENXJOC5yBi4mQcSqYCR8z5H8+aVE9Cp3wxkvY3yklV10vO2lcUZk7hZEZUhmYOXAgOzgQGZwBsLgEEkYQhJGJUPvBJXSgJUPL+cAJYuJGAMEjYA8UzUw9NPkYBbKiWgY7+ZyGAiNnoHkrCQ4Sh9s/T3zuQmQ89ZaNlnnmwfyKv+tXlAFK1fBtCfJAwkCW9k0aHLgK4TS9G4YeUE/LbDGLjYE0xh3oie4yWgaSUEREbNRPoelq9GA8fww46a3fTNtw/U2X3+sVfnysmoHKDnbKD3HKBPuiZiPvA6iVBqGEpyukzwEtCsEgJ+034MJrNSilsNDJl9ZQI6vDYTc1imphglK5DG3JFaIs96Z3WToKMbjm6z5WxPOvmVVNbsaSwdSUIvktB7LtCXRBhqmC8YzLzwYuwhEhBSKQHPRsRgIq/+CSupmlRvDqiMgIi+MzBLddQsWaeTgJQSz/lpRfIr78xuAnRKkX4vpXoudKXDX5oOvDwT6EYSus/yEqHUoIjoQyKUGgZSIS++eRSNmQP8EcAh0bpDLN5kwzaeFdPAWWeM1ysnIBUztjFhF7FxIwFT13n+NadQmhuTq+uISJIpnenoTjOAjslA52leErrw764kQqlBEaHU0FOrIYoq6TXrO7S8436qoL5fp0YOK8HYQvYNTOSjFp/H3fe3YhNGxfgeS/LUsX0nv2VsacSvFqTwManI85ExuboOR4InO5LOjZhKcwMd+KhI6JTCK5xEdPFRwytaDWZY6k8VtOm1yHCgUY7y6m7SuJHx9wNPRiB60QUMY6gazt5hHMNQ5NBVxnuKBN9jH2/dBc41HkxZxYS9igSwdCURe/le3YVtAJo4EmRDezrWngA4aOGJJCEJaE8iIhURJKGiGsyw9CqJUCREsSJq0ycXt93zqFENtbj1Tjzxh0F4Pf1bDF2sewf2DaqBG8NQ1H5wPu689zHj2Ft47NOOoRi79HtMYqKeuFwwqVCQTAJIxHI91boHeyzudCTJu+3pUHv8pRZGItqRBFMNkT5qMHKDGZaUGmgqN/RbyMe083jJ+Tl6pJzFIF71A/ma0TuQIEWC6h2iFwFjGJKGLfwJUdM+w+D0LzGRjo8lMePyBG8WCCaQBNW8xRXKND3duoXQKXg4LEk+iaAjKzrfNFMNiohyNajcoIjwowYVlnqpUpUOj6L5lqze3kEwKIuVk9FJMyRRGTFs5EbnMTewnB29lOpYxjBFEmLzBfHrSUp+2TA95boDW5y0pvP/0Y5OtLsud3xFU2owwlIFNZhhqVwNPknat2RVRPQjEf1176DUYHbSZlhS+0ojFwtilohBxFiSMomlK8nopKddN2B3SliYG9+2owOvxvmmOWhhPmq4miTtW7KavcP/1aCIMNXg3VdSSXoESRhFEsawwx5XAOYFeUpPvfYj1IluYVPlfDgdVx3n+9plSZpjVZWkjU6aJJidtFKD2UmbYclXDcOphhgSMGqx54cRhXK3nn7thm2KDAjnVcur369jq2sVk7SvGi5L0j4l66WdtFcNA0jCJUmaRIxiCBq+yHPa7UYDvYTaC5tLYtrRMWF0mD9n1tQqTdI8V2VJ+kr7SiosmUla7bIOzfG8o5dQe2GLx+QIOsMRYOf7WrWStB81+EvSIxn/SUShXkbthD1eklWZ6aBz/DkukFZlkuY8qkzSWg39M5kHqIA3FshUvZTaBzo/LYILVmHCn8Oul12SpP2owQxL5SWrIsKPGoYsNXJD7bwRY4uXDNXd3mjnm2aogeeuKkn7qsEMS+Yu64BsEjFPQvWSag/sCbLQ3Nfx55wbaTVN0n1IQJ+5ngtRc+RBvazaAUeC5AaL832tsiR9WcnKuSsSepOAnrPl7x0za9FvhhnzlwSj802rqAYzLBn7ShWSdC8m4h5pUqqXFvwod76fhQebXU2SVrdCu82sJSVoedjxs9hgtaqSdA8S0GWGxOslBi+CKeHWxC5Rg5mkSUJXVkJUQ0+9zOCEzclSsxY739cMNZhJWimBoahTShB/FcXuQnRdcb5pphrak4CIJM93kW65XS83uOBIOtvC5pIv1c6mv4XUdotgCApPlA/1coMP7HLDjZspfiZfF0zdpeMa1+vlBh/sLunfjqWav8nXBfPeo5ZkvdzgAwnoovb2/U2+LphWQPD+Kr5tnNzHK+T89dzf/9mMiVhtnbdNkKf1coMTrIIK2s/ihGt4X7cyU5WIcoC6cxbGJK/uHSsL9J20ykydhwXG18+75Va91ODEC065y54oZ/x9oarclDP9OFSFLyVzFWtNU6+p97yqkp9o/2ao+yudcYLh4CgfvzHuqnEsv+cKkKk58FxH9DKDG7YJ8lBYkhxUjlE3Xvw61HCY4dCv6cgzfHyf3fM+Pl/LxyxaEokcycdefC3c4cYztF+3YQ3eOhcN9alCfu/+4W4eF8fz/RSom/r+TK2Fc8zXp60dcLilI22aI0kyTIfySu5pONTldegLqbjN16E1RWi8Opfn4vVSgrp4Qp1l4/XpLPhDqFNmK0f5c+C1mlJtqPNiO30qC/5gVGEJ8mOgVaDGo2p/bOu2/ilHlbC5PGsDrQK1tUICPg2B+qmAhSvC7pTQ8ABvhxhfFI73lOhTWKgKNqe8H0gSlKJYgk7Rw1uoCnZXWbQqf/05syamNhhVlaWHt1AVVLfKZu3rQPQFRgJ2yXm7W+7Xw1u4GticnoxAqMBIwC7PpyEhVgKuFliOtnIkikdtefhz7NWa0QG7PEV6WAvVAUPHnmvdHveWtBKrh7RQHVAFL3tLyJqb6oDtibXwe6DBAJsbDexOz+ma3qM2dmBd8h+1AaiHtFBdqB+BXHFr/Aqmegkm4MN6KAs1gWMifsFQdK4m+0NG/HdJph7KQk3BZFxYk/0h40ZPvPTVw1ioKRwuaWMk02qUpN7yVcqonkf1MBauBTanHK3Od5bUbVIq51T37qivh7BwLbC5MLA6YUjfglyjP27hWtFhgjS3x3vOXu3+kLEDGi+j9MctBAKsaGZf1f4Q478iiiGotf6ohUDA4ZZHHIlysar9Ie38f9qS0ER/1EKgwGS8o6pc4H1fNumPWAgkQhOlrdqgq7QxozoMAhKks/6IhUAj1CmJ6kckRm/g43y199MhjeHHKSv0oRauF5iQB4W55bTqDdQVr8rOsCT53p4oada3H24Q2oyXpvZkCQt3S3+HG93sk6zbjhYsWLBgwYIFCxYsWLBgwYIFCxYsWDAQEvI/aKXlNGmsd1kAAAAASUVORK5CYII=';

export interface Point {
  x: number;
  y: number;
}

export type CursorActionKind =
  | 'click'
  | 'scroll'
  | 'fill'
  | 'type'
  | 'key'
  | 'clipboard'
  | 'upload'
  | 'inspect'
  | 'navigate'
  | 'wait';

export interface CursorAnimatePayload {
  kind: CursorActionKind;
  x?: number;
  y?: number;
  direction?: 'up' | 'down' | 'top' | 'bottom' | 'element';
  label?: string;
  clickCount?: number;
  shiftKey?: boolean;
  atBoundary?: boolean;
  durationMs?: number;
}

export interface AgentCursorState {
  x: number;
  y: number;
  visible: boolean;
  lastActionAt: number;
  lastAction: CursorActionKind | null;
}

const STYLE_ID = 'openbua-cursor-styles';
const ROOT_ID = 'openbua-cursor-root';

export class AgentCursorController {
  private x: number;
  private y: number;
  private visible = false;
  private initialized = false;
  private lastActionAt = 0;
  private lastAction: CursorActionKind | null = null;
  private badgeTimer: ReturnType<typeof setTimeout> | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private moveRafId: number | null = null;
  private moveToken = 0;

  private root: HTMLDivElement | null = null;
  private pointerWrap: HTMLDivElement | null = null;
  private cursorImg: HTMLImageElement | null = null;
  private badgeEl: HTMLDivElement | null = null;
  private fxLayer: HTMLDivElement | null = null;

  constructor() {
    const vw = typeof window !== 'undefined' ? window.innerWidth || 1280 : 1280;
    const vh = typeof window !== 'undefined' ? window.innerHeight || 720 : 720;
    this.x = Math.round(vw * 0.56);
    this.y = Math.round(vh * 0.44);
  }

  public getState(): AgentCursorState {
    return {
      x: this.x,
      y: this.y,
      visible: this.visible,
      lastActionAt: this.lastActionAt,
      lastAction: this.lastAction,
    };
  }

  public ensureMounted(): boolean {
    if (typeof document === 'undefined' || (!document.documentElement && !document.body)) {
      return false;
    }

    this.ensureStyles();

    if (this.root && this.root.isConnected) {
      return true;
    }

    const existing = document.getElementById(ROOT_ID) as HTMLDivElement | null;
    if (existing) {
      existing.remove();
    }

    const root = document.createElement('div');
    root.id = ROOT_ID;
    root.setAttribute('data-openbua-cursor', 'true');
    root.style.cssText = [
      'position: fixed',
      'inset: 0',
      'pointer-events: none',
      'z-index: 2147483647',
      'overflow: hidden',
      'contain: layout style',
    ].join('; ');

    const fxLayer = document.createElement('div');
    fxLayer.className = 'openbua-fx-layer';
    fxLayer.style.cssText = 'position:absolute;inset:0;pointer-events:none;overflow:hidden;';

    const pointerWrap = document.createElement('div');
    pointerWrap.className = 'openbua-pointer-wrap';
    pointerWrap.style.cssText = [
      'position: fixed',
      'left: 0',
      'top: 0',
      `transform: translate3d(${this.x}px, ${this.y}px, 0)`,
      'opacity: 0',
      'pointer-events: none',
      'will-change: transform, opacity',
      'transition: opacity 220ms cubic-bezier(0.22, 1, 0.36, 1)',
    ].join('; ');

    const img = document.createElement('img');
    img.className = 'openbua-cursor-img';
    img.src = OPENBUA_CURSOR_BASE64;
    img.alt = 'OpenBUA Cursor';
    img.style.cssText = [
      'display: block',
      'width: 32px',
      'height: 32px',
      'margin-left: -4px',
      'margin-top: -3px',
      'filter: drop-shadow(0 4px 10px rgba(0, 0, 0, 0.42))',
      'transform-origin: 4px 3px',
      'will-change: transform',
      'transition: transform 140ms cubic-bezier(0.22, 1, 0.36, 1)',
    ].join('; ');

    const badge = document.createElement('div');
    badge.className = 'openbua-cursor-badge';
    badge.style.cssText = [
      'position: absolute',
      'left: 26px',
      'top: 20px',
      'max-width: 240px',
      'overflow: hidden',
      'text-overflow: ellipsis',
      'padding: 4px 11px',
      'border-radius: 999px',
      'font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
      'font-size: 12px',
      'font-weight: 600',
      'letter-spacing: -0.015em',
      'line-height: 1.35',
      'white-space: nowrap',
      'color: #f8fafc',
      'background: rgba(12, 18, 32, 0.9)',
      'border: 1px solid rgba(255, 255, 255, 0.2)',
      'box-shadow: 0 8px 22px rgba(0, 0, 0, 0.36)',
      'backdrop-filter: blur(10px)',
      'opacity: 0',
      'transform: translateY(4px) scale(0.92)',
      'transition: opacity 180ms ease, transform 200ms cubic-bezier(0.22, 1, 0.36, 1)',
    ].join('; ');

    pointerWrap.appendChild(img);
    pointerWrap.appendChild(badge);
    root.appendChild(fxLayer);
    root.appendChild(pointerWrap);
    (document.documentElement || document.body).appendChild(root);

    this.root = root;
    this.fxLayer = fxLayer;
    this.pointerWrap = pointerWrap;
    this.cursorImg = img;
    this.badgeEl = badge;
    this.initialized = true;
    return true;
  }

  protected ensureStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
      @keyframes openbuaRippleOuter {
        0% { opacity: 0.92; transform: translate(-50%, -50%) scale(0.35); }
        55% { opacity: 0.55; transform: translate(-50%, -50%) scale(1.65); }
        100% { opacity: 0; transform: translate(-50%, -50%) scale(2.45); }
      }
      @keyframes openbuaRippleInner {
        0% { opacity: 0.95; transform: translate(-50%, -50%) scale(0.2); }
        100% { opacity: 0; transform: translate(-50%, -50%) scale(1.45); }
      }
      @keyframes openbuaTrailFade {
        0% { opacity: 0.72; stroke-dashoffset: 0; }
        100% { opacity: 0; stroke-dashoffset: -14; }
      }
      @keyframes openbuaScrollChevronDown {
        0% { opacity: 0; transform: translate(-50%, -10px) scale(0.8); }
        35% { opacity: 0.95; transform: translate(-50%, 0px) scale(1); }
        100% { opacity: 0; transform: translate(-50%, 24px) scale(0.9); }
      }
      @keyframes openbuaScrollChevronUp {
        0% { opacity: 0; transform: translate(-50%, 10px) scale(0.8); }
        35% { opacity: 0.95; transform: translate(-50%, 0px) scale(1); }
        100% { opacity: 0; transform: translate(-50%, -24px) scale(0.9); }
      }
      @keyframes openbuaEdgePulse {
        0% { opacity: 0; transform: scaleX(0.75); }
        35% { opacity: 0.9; transform: scaleX(1); }
        100% { opacity: 0; transform: scaleX(1.04); }
      }
      @keyframes openbuaKeyPop {
        0% { opacity: 0; transform: translate(-50%, 6px) scale(0.82); }
        24% { opacity: 1; transform: translate(-50%, -8px) scale(1.04); }
        72% { opacity: 1; transform: translate(-50%, -14px) scale(1); }
        100% { opacity: 0; transform: translate(-50%, -24px) scale(0.94); }
      }
      @keyframes openbuaDotBounce {
        0%, 80%, 100% { transform: translateY(0); opacity: 0.45; }
        40% { transform: translateY(-3px); opacity: 1; }
      }
      @keyframes openbuaScanSweep {
        0% { opacity: 0; transform: translateY(-100%); }
        25% { opacity: 0.65; }
        100% { opacity: 0; transform: translateY(100vh); }
      }
      @keyframes openbuaUploadRise {
        0% { opacity: 0; transform: translate(-50%, 12px) scale(0.85); }
        30% { opacity: 1; transform: translate(-50%, -2px) scale(1); }
        100% { opacity: 0; transform: translate(-50%, -26px) scale(0.95); }
      }
      @keyframes openbuaWaitSpin {
        0% { transform: translate(-50%, -50%) rotate(0deg); }
        100% { transform: translate(-50%, -50%) rotate(360deg); }
      }
    `;
    (document.head || document.documentElement).appendChild(style);
  }

  public show() {
    if (!this.ensureMounted() || !this.pointerWrap || !this.root) return;
    // Re-append as last child of <html> so late-mounted modals/portals at z-index 2147483647 stay below the cursor.
    const host = document.documentElement || document.body;
    if (host && host.lastElementChild !== this.root) {
      try {
        host.appendChild(this.root);
      } catch {}
    }
    this.root.style.zIndex = '2147483647';
    this.visible = true;
    this.pointerWrap.style.opacity = '1';
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      this.hide();
    }, 5500);
  }

  public hide() {
    this.visible = false;
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    if (this.pointerWrap) {
      this.pointerWrap.style.opacity = '0';
    }
    this.clearBadge();
  }

  public setTemporarilyHidden(hidden: boolean) {
    if (!this.root) return;
    this.root.style.visibility = hidden ? 'hidden' : 'visible';
  }

  protected showBadge(text: string, accent = '#38bdf8', durationMs = 1650) {
    if (!this.badgeEl) return;
    if (this.badgeTimer) clearTimeout(this.badgeTimer);
    const cleaned = text.trim().slice(0, 64);
    this.badgeEl.textContent = cleaned;
    this.badgeEl.style.borderColor = `${accent}77`;
    this.badgeEl.style.boxShadow = `0 8px 22px rgba(0, 0, 0, 0.34), 0 0 14px ${accent}44`;
    this.badgeEl.style.opacity = '1';
    this.badgeEl.style.transform = 'translateY(0px) scale(1)';
    this.badgeTimer = setTimeout(() => {
      this.clearBadge();
    }, Math.max(durationMs, 1500));
  }

  protected clearBadge() {
    if (this.badgeTimer) {
      clearTimeout(this.badgeTimer);
      this.badgeTimer = null;
    }
    if (this.badgeEl) {
      this.badgeEl.style.opacity = '0';
      this.badgeEl.style.transform = 'translateY(4px) scale(0.92)';
    }
  }

  public resolveElementPoint(element: HTMLElement): Point | null {
    try {
      const rect = element.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return null;
      const vw = window.innerWidth || 1280;
      const vh = window.innerHeight || 720;
      const rawX = rect.left + rect.width / 2;
      const rawY = rect.top + rect.height / 2;
      return {
        x: Math.max(12, Math.min(vw - 12, Math.round(rawX))),
        y: Math.max(12, Math.min(vh - 12, Math.round(rawY))),
      };
    } catch {
      return null;
    }
  }

  protected clampPoint(x: number, y: number): Point {
    const vw = typeof window !== 'undefined' ? window.innerWidth || 1280 : 1280;
    const vh = typeof window !== 'undefined' ? window.innerHeight || 720 : 720;
    return {
      x: Math.max(10, Math.min(vw - 10, Math.round(x))),
      y: Math.max(10, Math.min(vh - 10, Math.round(y))),
    };
  }

  protected getFxLayer(): HTMLDivElement | null {
    this.ensureMounted();
    return this.fxLayer;
  }

  protected getPointerWrap(): HTMLDivElement | null {
    this.ensureMounted();
    return this.pointerWrap;
  }

  protected getCursorImg(): HTMLImageElement | null {
    this.ensureMounted();
    return this.cursorImg;
  }

  protected markAction(kind: CursorActionKind) {
    this.lastAction = kind;
    this.lastActionAt = Date.now();
  }

  protected updateCoords(x: number, y: number) {
    this.x = x;
    this.y = y;
  }

  public isInitialized(): boolean {
    return this.initialized;
  }

  /**
   * Smoothly glide the persistent cursor from its current position to (targetX, targetY)
   * along a subtle quadratic Bezier curve with a connected fading motion trail.
   */
  public moveTo(
    targetX: number,
    targetY: number,
    options: { durationMs?: number; trailColor?: string; showTrail?: boolean } = {}
  ): Promise<Point> {
    const dest = this.clampPoint(targetX, targetY);
    if (!this.ensureMounted()) {
      this.updateCoords(dest.x, dest.y);
      return Promise.resolve(dest);
    }

    const pointerWrap = this.getPointerWrap();
    const cursorImg = this.getCursorImg();
    if (!pointerWrap) {
      this.updateCoords(dest.x, dest.y);
      return Promise.resolve(dest);
    }

    this.show();

    const startX = this.x;
    const startY = this.y;
    const dx = dest.x - startX;
    const dy = dest.y - startY;
    const distance = Math.hypot(dx, dy);

    // Superseded frames resolve their pending caller on the next tick.
    const token = ++this.moveToken;

    if (document.hidden || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || distance < 3 || typeof requestAnimationFrame !== 'function') {
      this.updateCoords(dest.x, dest.y);
      pointerWrap.style.transform = `translate3d(${dest.x}px, ${dest.y}px, 0)`;
      if (cursorImg) cursorImg.style.transform = 'scale(1) rotate(0deg)';
      return Promise.resolve(dest);
    }

    // Subtle arc control point perpendicular to travel vector for natural human-like glide
    const arcOffset = Math.min(46, Math.max(10, distance * 0.14)) * (dx >= 0 ? -1 : 1);
    const nx = -dy / distance;
    const ny = dx / distance;
    const ctrlX = (startX + dest.x) / 2 + nx * arcOffset;
    const ctrlY = (startY + dest.y) / 2 + ny * arcOffset;

    if (options.showTrail !== false && distance >= 24) {
      this.renderMotionTrail(startX, startY, ctrlX, ctrlY, dest.x, dest.y, options.trailColor || '#38bdf8');
    }

    const duration =
      options.durationMs ??
      Math.round(Math.min(85, Math.max(36, 32 + distance * 0.06)));

    const tiltDeg = Math.max(-10, Math.min(10, dx / 45));
    const startTime = typeof performance !== 'undefined' ? performance.now() : Date.now();

    return new Promise<Point>((resolve) => {
      const step = (now: number) => {
        if (token !== this.moveToken) {
          resolve({ x: this.x, y: this.y });
          return;
        }
        const elapsed = Math.max(0, now - startTime);
        const t = Math.min(1, elapsed / duration);
        // Smooth cubic ease-out
        const eased = 1 - Math.pow(1 - t, 3);
        const inv = 1 - eased;

        const curX = inv * inv * startX + 2 * inv * eased * ctrlX + eased * eased * dest.x;
        const curY = inv * inv * startY + 2 * inv * eased * ctrlY + eased * eased * dest.y;

        this.updateCoords(curX, curY);
        pointerWrap.style.transform = `translate3d(${curX.toFixed(1)}px, ${curY.toFixed(1)}px, 0)`;

        if (cursorImg) {
          const activeTilt = tiltDeg * Math.sin(eased * Math.PI);
          cursorImg.style.transform = `scale(1) rotate(${activeTilt.toFixed(1)}deg)`;
        }

        if (t < 1) {
          this.moveRafId = requestAnimationFrame(step);
        } else {
          this.moveRafId = null;
          this.updateCoords(dest.x, dest.y);
          pointerWrap.style.transform = `translate3d(${dest.x}px, ${dest.y}px, 0)`;
          if (cursorImg) cursorImg.style.transform = 'scale(1) rotate(0deg)';
          resolve(dest);
        }
      };

      this.moveRafId = requestAnimationFrame(step);
    });
  }

  protected renderMotionTrail(
    x0: number,
    y0: number,
    cx: number,
    cy: number,
    x1: number,
    y1: number,
    color: string
  ) {
    const fxLayer = this.getFxLayer();
    if (!fxLayer || typeof document.createElementNS !== 'function') return;

    try {
      const svgNS = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(svgNS, 'svg');
      svg.setAttribute('width', String(window.innerWidth || 1280));
      svg.setAttribute('height', String(window.innerHeight || 720));
      svg.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;overflow:visible;';

      const path = document.createElementNS(svgNS, 'path');
      path.setAttribute('d', `M ${x0.toFixed(1)} ${y0.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${x1.toFixed(1)} ${y1.toFixed(1)}`);
      path.setAttribute('fill', 'none');
      path.setAttribute('stroke', color);
      path.setAttribute('stroke-width', '2.2');
      path.setAttribute('stroke-linecap', 'round');
      path.setAttribute('stroke-dasharray', '6 6');
      path.style.filter = `drop-shadow(0 0 6px ${color}88)`;
      path.style.animation = 'openbuaTrailFade 460ms cubic-bezier(0.22, 1, 0.36, 1) forwards';

      svg.appendChild(path);
      fxLayer.appendChild(svg);
      setTimeout(() => svg.remove(), 480);
    } catch {
      // Ignore SVG errors in minimal DOM environments
    }
  }

  protected spawnRipple(x: number, y: number, color = '#007AFF', size = 28) {
    const fxLayer = this.getFxLayer();
    if (!fxLayer) return;

    const outer = document.createElement('div');
    outer.className = 'openbua-cursor-ripple-outer';
    outer.style.cssText = [
      'position: fixed',
      `left: ${Math.round(x)}px`,
      `top: ${Math.round(y)}px`,
      `width: ${size}px`,
      `height: ${size}px`,
      'border-radius: 50%',
      `border: 2px solid ${color}`,
      `box-shadow: 0 0 12px ${color}99, inset 0 0 6px ${color}44`,
      'pointer-events: none',
      'animation: openbuaRippleOuter 560ms cubic-bezier(0.22, 1, 0.36, 1) forwards',
    ].join('; ');

    const inner = document.createElement('div');
    inner.className = 'openbua-cursor-ripple-inner';
    inner.style.cssText = [
      'position: fixed',
      `left: ${Math.round(x)}px`,
      `top: ${Math.round(y)}px`,
      `${`width: ${Math.round(size * 0.55)}px`}`,
      `${`height: ${Math.round(size * 0.55)}px`}`,
      'border-radius: 50%',
      `background: ${color}44`,
      'pointer-events: none',
      'animation: openbuaRippleInner 420ms cubic-bezier(0.22, 1, 0.36, 1) forwards',
    ].join('; ');

    fxLayer.appendChild(outer);
    fxLayer.appendChild(inner);
    setTimeout(() => {
      outer.remove();
      inner.remove();
    }, 600);
  }

  protected pulsePress(scale = 0.82, offsetY = 2) {
    const cursorImg = this.getCursorImg();
    if (!cursorImg) return;
    cursorImg.style.transform = `translateY(${offsetY}px) scale(${scale}) rotate(-5deg)`;
    setTimeout(() => {
      if (this.cursorImg) {
        this.cursorImg.style.transform = 'translateY(-1px) scale(1.06) rotate(0deg)';
      }
      setTimeout(() => {
        if (this.cursorImg) {
          this.cursorImg.style.transform = 'translateY(0px) scale(1) rotate(0deg)';
        }
      }, 110);
    }, 115);
  }

  public highlightElement(element: HTMLElement | null | undefined, color = '#22c55e', durationMs = 1050) {
    if (!element) return;
    try {
      const visualEl =
        element.closest<HTMLElement>(
          '[role="listitem"], [role="row"], div[data-testid*="cell"], div[data-testid*="list-item"], div[data-testid*="chat-list-item"], a, button, [role="button"], [role="tab"], tp-yt-paper-tab, yt-tab-shape, ytd-compact-video-renderer, ytd-video-renderer, [role="dialog"], #pane-side div[tabindex="-1"], .form-group'
        ) ||
        (element.parentElement && typeof window !== 'undefined' && window.getComputedStyle(element).display === 'inline'
          ? element.parentElement
          : element);

      const originalOutline = visualEl.style.outline;
      const originalOutlineOffset = visualEl.style.outlineOffset;
      const originalBoxShadow = visualEl.style.boxShadow;
      const originalTransition = visualEl.style.transition;

      visualEl.style.transition = 'outline-color 180ms ease, box-shadow 220ms cubic-bezier(0.22, 1, 0.36, 1)';
      visualEl.style.outline = `2.5px solid ${color}`;
      visualEl.style.outlineOffset = '-2px';
      visualEl.style.boxShadow = `0 0 0 2px ${color}, 0 0 18px ${color}66`;

      setTimeout(() => {
        visualEl.style.outline = originalOutline;
        visualEl.style.outlineOffset = originalOutlineOffset;
        visualEl.style.boxShadow = originalBoxShadow;
        visualEl.style.transition = originalTransition;
      }, durationMs);
    } catch {
      // Ignore highlight errors on detached elements
    }
  }

  /**
   * Smoothly glide to an element or viewport point and trigger a connected click animation.
   */
  public async animateClick(
    target: HTMLElement | Point,
    options: { clickCount?: number; shiftKey?: boolean; label?: string; highlight?: boolean } = {}
  ): Promise<void> {
    this.markAction('click');
    const isPoint = !(typeof HTMLElement !== 'undefined' && target instanceof HTMLElement) && 'x' in target && 'y' in target;
    const pt = isPoint ? (target as Point) : this.resolveElementPoint(target as HTMLElement);
    if (!pt) return;

    const clickCount = Math.max(1, options.clickCount || 1);
    const accent = options.shiftKey ? '#a855f7' : '#007AFF';
    const label =
      options.label ||
      (options.shiftKey ? 'Shift+Click' : clickCount > 1 ? `Double Click` : 'Click');

    const move = this.moveTo(pt.x, pt.y, { trailColor: accent });
    const token = this.moveToken;
    await move;
    if (token !== this.moveToken) return;
    this.pulsePress(0.82, 2);
    this.spawnRipple(pt.x, pt.y, accent, 28);
    this.showBadge(label, accent, 850);

    if (!isPoint && options.highlight !== false) {
      this.highlightElement(target as HTMLElement, '#22c55e', 1000);
    }

    if (clickCount > 1) {
      setTimeout(() => {
        this.pulsePress(0.84, 2);
        this.spawnRipple(pt.x, pt.y, accent, 32);
      }, 150);
    }
  }

  /**
   * Smoothly glide to the scrollable container center and play directional
   * scroll chevron waves, subtle travel nudge, and optional boundary edge pulse.
   */
  public async animateScroll(
    direction: 'up' | 'down' | 'top' | 'bottom' | 'element',
    options: {
      container?: HTMLElement | Window | null;
      x?: number;
      y?: number;
      label?: string;
      atBoundary?: boolean;
      movedPx?: number;
    } = {}
  ): Promise<void> {
    this.markAction('scroll');
    const vw = typeof window !== 'undefined' ? window.innerWidth || 1280 : 1280;
    const vh = typeof window !== 'undefined' ? window.innerHeight || 720 : 720;

    let targetX = options.x ?? Math.round(vw * 0.52);
    let targetY = options.y ?? Math.round(vh * 0.5);
    let containerRect: { left: number; top: number; width: number; height: number } | null = null;

    if (options.container && options.container !== window && typeof HTMLElement !== 'undefined' && options.container instanceof HTMLElement) {
      try {
        const rect = options.container.getBoundingClientRect();
        if (rect.width > 20 && rect.height > 20) {
          containerRect = rect;
          targetX = options.x ?? Math.round((Math.max(0, rect.left) + Math.min(vw, rect.left + rect.width)) / 2);
          targetY = options.y ?? Math.round((Math.max(0, rect.top) + Math.min(vh, rect.top + rect.height)) / 2);
        }
      } catch {}
    }

    const isUp = direction === 'up' || direction === 'top';
    const accent = isUp ? '#38bdf8' : '#6366f1';

    await this.moveTo(targetX, targetY, { durationMs: 105, trailColor: accent });

    const fxLayer = this.getFxLayer();
    const cursorImg = this.getCursorImg();

    if (cursorImg) {
      const nudge = isUp ? -10 : 10;
      cursorImg.style.transform = `translateY(${nudge}px) scale(0.95)`;
      setTimeout(() => {
        if (this.cursorImg) {
          this.cursorImg.style.transform = 'translateY(0px) scale(1)';
        }
      }, 280);
    }

    // Spawn directional scroll chevron wave
    if (fxLayer && direction !== 'element') {
      const symbol = direction === 'top' ? '⤒' : direction === 'bottom' ? '⤓' : isUp ? '▲' : '▼';
      const animName = isUp ? 'openbuaScrollChevronUp' : 'openbuaScrollChevronDown';
      for (let i = 0; i < 3; i++) {
        const chev = document.createElement('div');
        chev.className = 'openbua-scroll-chevron';
        chev.textContent = symbol;
        chev.style.cssText = [
          'position: fixed',
          `left: ${Math.round(this.x + 12)}px`,
          `top: ${Math.round(this.y + (isUp ? -8 - i * 8 : 14 + i * 8))}px`,
          'font-size: 11px',
          'font-weight: 700',
          `color: ${accent}`,
          `text-shadow: 0 0 10px ${accent}bb`,
          'pointer-events: none',
          'opacity: 0',
          `animation: ${animName} 480ms cubic-bezier(0.22, 1, 0.36, 1) ${i * 75}ms forwards`,
        ].join('; ');
        fxLayer.appendChild(chev);
        setTimeout(() => chev.remove(), 560 + i * 75);
      }
    }

    this.spawnRipple(this.x, this.y, accent, 24);

    if (options.atBoundary && fxLayer) {
      const edge = document.createElement('div');
      edge.className = 'openbua-scroll-boundary';
      const left = containerRect ? Math.max(0, Math.round(containerRect.left)) : 0;
      const width = containerRect ? Math.min(vw, Math.round(containerRect.width)) : vw;
      const top = isUp
        ? (containerRect ? Math.max(0, Math.round(containerRect.top)) : 0)
        : (containerRect ? Math.min(vh - 4, Math.round(containerRect.top + containerRect.height - 4)) : vh - 4);
      edge.style.cssText = [
        'position: fixed',
        `left: ${left}px`,
        `top: ${top}px`,
        `width: ${width}px`,
        'height: 4px',
        `background: linear-gradient(90deg, transparent, ${accent}, transparent)`,
        `box-shadow: 0 0 16px ${accent}`,
        'pointer-events: none',
        'animation: openbuaEdgePulse 520ms ease forwards',
      ].join('; ');
      fxLayer.appendChild(edge);
      setTimeout(() => edge.remove(), 560);
    }

    const defaultLabel =
      options.atBoundary && options.movedPx === 0
        ? (isUp ? 'At Top' : 'At Bottom')
        : direction === 'up'
          ? 'Scroll ↑'
          : direction === 'down'
            ? 'Scroll ↓'
            : direction === 'top'
              ? 'Scroll Top ⤒'
              : direction === 'bottom'
                ? 'Scroll Bottom ⤓'
                : 'Scroll to Element';

    this.showBadge(options.label || defaultLabel, accent, 850);
  }

  /**
   * Smoothly glide to a form field and show a connected fill + highlight animation.
   */
  public async animateFill(element: HTMLElement | null | undefined, label = 'Fill'): Promise<void> {
    this.markAction('fill');
    const pt = element ? this.resolveElementPoint(element) : null;
    const accent = '#22c55e';
    if (pt) {
      await this.moveTo(pt.x, pt.y, { durationMs: 200, trailColor: accent });
    } else {
      this.show();
    }
    this.pulsePress(0.88, 1);
    this.spawnRipple(this.x, this.y, accent, 24);
    this.spawnTypingDots(this.x, this.y, accent);
    this.showBadge(label, accent, 900);
    if (element) {
      this.highlightElement(element, accent, 1100);
    }
  }

  /**
   * Smoothly glide to the active typing target / caret and show typing dots animation.
   */
  public async animateType(target?: HTMLElement | Point | null, label = 'Typing'): Promise<void> {
    this.markAction('type');
    const accent = '#14b8a6';
    let pt: Point | null = null;
    if (target) {
      if (typeof HTMLElement !== 'undefined' && target instanceof HTMLElement) {
        pt = this.resolveElementPoint(target);
      } else if ('x' in target && 'y' in target) {
        pt = target;
      }
    } else if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) {
      pt = this.resolveElementPoint(document.activeElement);
    }
    if (pt) {
      await this.moveTo(pt.x, pt.y, { durationMs: 200, trailColor: accent });
    } else {
      this.show();
    }
    this.spawnRipple(this.x, this.y, accent, 22);
    this.spawnTypingDots(this.x, this.y, accent);
    this.showBadge(label, accent, 950);
  }

  protected spawnTypingDots(x: number, y: number, accent: string) {
    const fxLayer = this.getFxLayer();
    if (!fxLayer) return;

    const pill = document.createElement('div');
    pill.className = 'openbua-typing-dots';
    pill.style.cssText = [
      'position: fixed',
      `left: ${Math.round(x + 18)}px`,
      `top: ${Math.round(y - 16)}px`,
      'display: inline-flex',
      'align-items: center',
      'gap: 3px',
      'padding: 4px 7px',
      'border-radius: 999px',
      'background: rgba(15, 23, 42, 0.88)',
      `border: 1px solid ${accent}66`,
      `box-shadow: 0 4px 12px rgba(0, 0, 0, 0.25), 0 0 10px ${accent}33`,
      'pointer-events: none',
    ].join('; ');

    for (let i = 0; i < 3; i++) {
      const dot = document.createElement('span');
      dot.style.cssText = [
        'width: 4px',
        'height: 4px',
        'border-radius: 50%',
        `background: ${accent}`,
        `animation: openbuaDotBounce 600ms ease-in-out ${i * 110}ms infinite`,
      ].join('; ');
      pill.appendChild(dot);
    }

    fxLayer.appendChild(pill);
    setTimeout(() => pill.remove(), 750);
  }

  /**
   * Pop a floating keycap animation near the cursor / active target.
   */
  public async animateKey(keyLabel: string, target?: HTMLElement | null): Promise<void> {
    this.markAction('key');
    const accent = '#f59e0b';
    const pt = target ? this.resolveElementPoint(target) : null;
    if (pt) {
      await this.moveTo(pt.x, pt.y, { durationMs: 180, trailColor: accent });
    } else {
      this.show();
    }

    const fxLayer = this.getFxLayer();
    if (fxLayer) {
      const keycap = document.createElement('div');
      keycap.className = 'openbua-keycap-pop';
      keycap.textContent = keyLabel;
      keycap.style.cssText = [
        'position: fixed',
        `left: ${Math.round(this.x + 14)}px`,
        `top: ${Math.round(this.y - 12)}px`,
        'padding: 4px 10px',
        'border-radius: 7px',
        'font-family: ui-monospace, SFMono-Regular, Menlo, monospace',
        'font-size: 11px',
        'font-weight: 700',
        'color: #fef3c7',
        'background: rgba(15, 23, 42, 0.92)',
        `border: 1px solid ${accent}99`,
        `box-shadow: 0 4px 0 rgba(15, 23, 42, 0.95), 0 6px 16px rgba(0, 0, 0, 0.35), 0 0 12px ${accent}44`,
        'pointer-events: none',
        'animation: openbuaKeyPop 780ms cubic-bezier(0.22, 1, 0.36, 1) forwards',
      ].join('; ');
      fxLayer.appendChild(keycap);
      setTimeout(() => keycap.remove(), 820);
    }

    this.pulsePress(0.9, 1);
    this.spawnRipple(this.x, this.y, accent, 22);
    this.showBadge(`Key ${keyLabel}`, accent, 800);
  }

  /**
   * Animate a clipboard action (copy, paste, cut, selectAll, duplicate).
   */
  public async animateClipboard(action: string, target?: HTMLElement | null): Promise<void> {
    this.markAction('clipboard');
    const accent = '#8b5cf6';
    const pt = target ? this.resolveElementPoint(target) : null;
    if (pt) {
      await this.moveTo(pt.x, pt.y, { durationMs: 180, trailColor: accent });
    } else {
      this.show();
    }
    const labels: Record<string, string> = {
      copy: 'Copy',
      cut: 'Cut',
      paste: 'Paste',
      selectAll: 'Select All',
      duplicate: 'Duplicate',
    };
    const label = labels[action] || action;
    this.pulsePress(0.86, 1);
    this.spawnRipple(this.x, this.y, accent, 28);
    this.showBadge(label, accent, 850);
  }

  /**
   * Animate attaching / uploading a file to an input or dropzone.
   */
  public async animateUpload(element?: HTMLElement | null, fileName?: string): Promise<void> {
    this.markAction('upload');
    const accent = '#6366f1';
    const vw = typeof window !== 'undefined' ? window.innerWidth || 1280 : 1280;
    const vh = typeof window !== 'undefined' ? window.innerHeight || 720 : 720;
    const pt = element ? this.resolveElementPoint(element) : null;
    await this.moveTo(pt ? pt.x : Math.round(vw * 0.5), pt ? pt.y : Math.round(vh * 0.45), {
      durationMs: 240,
      trailColor: accent,
    });

    const fxLayer = this.getFxLayer();
    if (fxLayer) {
      const chip = document.createElement('div');
      chip.className = 'openbua-upload-chip';
      chip.textContent = fileName ? `↑ ${fileName.slice(0, 24)}` : '↑ Upload';
      chip.style.cssText = [
        'position: fixed',
        `left: ${Math.round(this.x + 12)}px`,
        `top: ${Math.round(this.y - 14)}px`,
        'padding: 4px 10px',
        'border-radius: 999px',
        'font-family: Inter, -apple-system, BlinkMacSystemFont, sans-serif',
        'font-size: 11px',
        'font-weight: 600',
        'color: #e0e7ff',
        'background: rgba(30, 27, 75, 0.9)',
        `border: 1px solid ${accent}aa`,
        `box-shadow: 0 6px 18px rgba(0, 0, 0, 0.3), 0 0 14px ${accent}55`,
        'pointer-events: none',
        'animation: openbuaUploadRise 850ms cubic-bezier(0.22, 1, 0.36, 1) forwards',
      ].join('; ');
      fxLayer.appendChild(chip);
      setTimeout(() => chip.remove(), 900);
    }

    this.spawnRipple(this.x, this.y, accent, 32);
    if (element) this.highlightElement(element, accent, 1150);
    this.showBadge(fileName ? `Upload` : 'Attach File', accent, 950);
  }

  /**
   * Subtle non-intrusive scan sweep for DOM / form / content inspection.
   */
  public animateInspect(label = 'Scanning'): void {
    this.markAction('inspect');
    if (!this.ensureMounted()) return;
    this.show();
    const accent = '#06b6d4';
    const fxLayer = this.getFxLayer();
    if (fxLayer) {
      const bar = document.createElement('div');
      bar.className = 'openbua-scan-bar';
      bar.style.cssText = [
        'position: fixed',
        'left: 0',
        'top: 0',
        'width: 100%',
        'height: 3px',
        `background: linear-gradient(90deg, transparent 5%, ${accent}cc 50%, transparent 95%)`,
        `box-shadow: 0 0 18px ${accent}88`,
        'pointer-events: none',
        'animation: openbuaScanSweep 520ms cubic-bezier(0.22, 1, 0.36, 1) forwards',
      ].join('; ');
      fxLayer.appendChild(bar);
      setTimeout(() => bar.remove(), 560);
    }
    this.showBadge(label, accent, 650);
  }

  /**
   * Brief navigation departure pulse before tab URL changes.
   */
  public animateNavigate(label = 'Navigating'): void {
    this.markAction('navigate');
    if (!this.ensureMounted()) return;
    this.show();
    const accent = '#0ea5e9';
    this.spawnRipple(this.x, this.y, accent, 34);
    this.showBadge(label, accent, 900);
  }

  /**
   * Subtle rotating ring around cursor during wait_seconds pauses.
   */
  public animateWait(label = 'Waiting', durationMs = 1500): void {
    this.markAction('wait');
    if (!this.ensureMounted()) return;
    this.show();
    const accent = '#94a3b8';
    const fxLayer = this.getFxLayer();
    const clamped = Math.max(400, Math.min(durationMs, 4000));
    if (fxLayer) {
      const ring = document.createElement('div');
      ring.className = 'openbua-wait-ring';
      ring.style.cssText = [
        'position: fixed',
        `left: ${Math.round(this.x)}px`,
        `top: ${Math.round(this.y)}px`,
        'width: 34px',
        'height: 34px',
        'border-radius: 50%',
        'border: 2px solid rgba(148, 163, 184, 0.25)',
        'border-top-color: #38bdf8',
        'pointer-events: none',
        'animation: openbuaWaitSpin 900ms linear infinite',
      ].join('; ');
      fxLayer.appendChild(ring);
      setTimeout(() => ring.remove(), clamped);
    }
    this.showBadge(label, accent, clamped);
  }

  /**
   * Unified animation entry point used by CURSOR_ANIMATE messages and bridge hooks.
   */
  public async animateAction(payload: CursorAnimatePayload): Promise<void> {
    switch (payload.kind) {
      case 'click': {
        const pt: Point = {
          x: payload.x ?? this.x,
          y: payload.y ?? this.y,
        };
        await this.animateClick(pt, {
          clickCount: payload.clickCount,
          shiftKey: payload.shiftKey,
          label: payload.label,
          highlight: false,
        });
        break;
      }
      case 'scroll': {
        await this.animateScroll(payload.direction || 'down', {
          x: payload.x,
          y: payload.y,
          label: payload.label,
          atBoundary: payload.atBoundary,
        });
        break;
      }
      case 'fill': {
        await this.animateFill(null, payload.label || 'Fill');
        break;
      }
      case 'type': {
        const pt = payload.x !== undefined && payload.y !== undefined ? { x: payload.x, y: payload.y } : null;
        await this.animateType(pt, payload.label || 'Typing');
        break;
      }
      case 'key': {
        await this.animateKey(payload.label || 'Key');
        break;
      }
      case 'clipboard': {
        await this.animateClipboard(payload.label || 'copy');
        break;
      }
      case 'upload': {
        await this.animateUpload(null, payload.label);
        break;
      }
      case 'inspect': {
        this.animateInspect(payload.label || 'Scanning');
        break;
      }
      case 'navigate': {
        this.animateNavigate(payload.label || 'Navigating');
        break;
      }
      case 'wait': {
        this.animateWait(payload.label || 'Waiting', payload.durationMs);
        break;
      }
    }
  }
}

let singletonCursor: AgentCursorController | null = null;

export function getAgentCursor(): AgentCursorController {
  if (!singletonCursor) {
    singletonCursor = new AgentCursorController();
  }
  return singletonCursor;
}

export function registerGlobalAgentCursor(): AgentCursorController {
  const controller = getAgentCursor();
  if (typeof window !== 'undefined') {
    (window as any).__OPENBUA_CURSOR__ = controller;
  }
  return controller;
}
