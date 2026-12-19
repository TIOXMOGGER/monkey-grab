import { assertTrustedCookieResponse, isTrustedStoreUrl } from '../shared/security';
import type { StoreId } from '../shared/types';

export function isSelfExtensionSender(sender: chrome.runtime.MessageSender): boolean {
  return Boolean(chrome?.runtime?.id && sender?.id === chrome.runtime.id);
}

export async function handleFirstPartyReadRequest(
  apiUrl: string | undefined,
  expectedStore: StoreId,
): Promise<{ ok: boolean; text?: string; error?: string }> {
  if (!isTrustedStoreUrl(location.href, expectedStore)) {
    return { ok: false, error: 'Origem atual não autorizada' };
  }
  if (!apiUrl) {
    return { ok: true, text: document.documentElement.outerHTML };
  }
  if (!isTrustedStoreUrl(apiUrl, expectedStore)) {
    return { ok: false, error: 'URL de API fora da lista permitida' };
  }
  try {
    const res = await fetch(apiUrl, {
      credentials: 'include',
      headers: { Accept: 'application/json, text/plain, */*' },
      signal: AbortSignal.timeout(20_000),
    });
    assertTrustedCookieResponse(res, expectedStore);
    if (!res.ok) {
      return { ok: false, error: `HTTP ${res.status}` };
    }
    return { ok: true, text: await res.text() };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function randomBetween(min: number, max: number): number {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

export function waitForPageLoad(timeoutMs = 15_000): Promise<void> {
  if (document.readyState === 'complete' || document.readyState === 'interactive') {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      document.removeEventListener('DOMContentLoaded', done);
      resolve();
    };
    const timer = setTimeout(done, timeoutMs);
    document.addEventListener('DOMContentLoaded', done, { once: true });
  });
}

export function realClick(el: HTMLElement): void {
  try {
    const rect = el.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const eventInit: MouseEventInit = {
      bubbles: true,
      cancelable: true,
      clientX: x,
      clientY: y,
    };
    el.dispatchEvent(new MouseEvent('mousedown', eventInit));
    el.dispatchEvent(new MouseEvent('mouseup', eventInit));
  } catch {
    // Em sandboxes Xray do Firefox ou iframes, garante que el.click() sempre execute
  }
  el.click();
}

export function findButtonByText(
  root: Document | Element,
  text: string,
  exact = false,
): HTMLElement | null {
  const target = text.trim().toLowerCase();
  const candidates = root.querySelectorAll<HTMLElement>(
    'button, [role="button"], a.btn, a[class*="btn"], input[type="button"], input[type="submit"]',
  );
  for (const el of candidates) {
    const raw =
      el instanceof HTMLInputElement
        ? el.value
        : (el.textContent ?? '');
    const label = raw.replace(/\s+/g, ' ').trim().toLowerCase();
    if (!label) continue;
    if (exact ? label === target : label.includes(target)) {
      return el;
    }
  }
  return null;
}

export function sameOriginFrameDocuments(doc: Document): Document[] {
  const docs: Document[] = [];
  const frames = doc.querySelectorAll('iframe');
  for (const frame of frames) {
    try {
      const inner = frame.contentDocument || frame.contentWindow?.document;
      if (inner) {
        docs.push(inner);
      }
    } catch {
      // Cross-origin iframe
    }
  }
  return docs;
}

const KEY_PATTERN = /\b([A-Z0-9]{4,5}(?:-[A-Z0-9]{4,5}){2,4})\b/g;
const PLACEHOLDER_KEYS = new Set([
  'XXXX-XXXX-XXXX',
  'XXXXX-XXXXX-XXXXX',
  '0000-0000-0000',
  'AAAA-BBBB-CCCC',
]);

export function extractKeyFromText(text: string): string | null {
  const upper = text.toUpperCase();
  for (const match of upper.matchAll(KEY_PATTERN)) {
    const candidate = match[1];
    if (!candidate || PLACEHOLDER_KEYS.has(candidate)) continue;
    // Deve conter ao menos um dígito ou mistura típica de serial, evitando palavras comuns hifenizadas
    if (/[0-9]/.test(candidate) || candidate.split('-').every((seg) => seg.length === 5)) {
      return candidate;
    }
  }
  return null;
}

export function showBanner(doc: Document, message: string): () => void {
  const existing = doc.getElementById('fgc-personal-banner');
  existing?.remove();

  const banner = doc.createElement('div');
  banner.id = 'fgc-personal-banner';
  banner.textContent = message;
  Object.assign(banner.style, {
    position: 'fixed',
    top: '16px',
    right: '16px',
    zIndex: '2147483647',
    background: '#161618',
    color: '#f4f4f6',
    border: '1px solid rgba(255, 255, 255, 0.18)',
    borderRadius: '10px',
    padding: '12px 16px',
    fontFamily: 'Inter, system-ui, -apple-system, sans-serif',
    fontSize: '13px',
    fontWeight: '500',
    lineHeight: '1.45',
    boxShadow: '0 12px 32px rgba(0, 0, 0, 0.55)',
    maxWidth: '340px',
  });
  doc.body?.appendChild(banner);

  const originalTitle = doc.title;
  doc.title = `Ação necessária · ${originalTitle}`;

  return () => {
    banner.remove();
    doc.title = originalTitle;
  };
}
