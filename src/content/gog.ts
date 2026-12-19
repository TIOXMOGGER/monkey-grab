import { isTrustedStoreUrl } from '../shared/security';
import { loadState, updateState, updateStoreLogin } from '../shared/storage';
import {
  containsStorePhrase,
  GOG_MULTI_LABELS,
  matchesStoreLabel,
} from '../shared/store-labels';
import type { FreeGame } from '../shared/types';
import {
  GOG_CLAIM_URL,
  GOG_HOMEPAGE_URL,
  GOG_OWNED_GAMES_URL,
  GOG_STATUS_URL,
  parseGogGiveawayFromHtml,
} from '../stores/gog';
import { findButtonByText, isSelfExtensionSender, realClick, wait, waitForPageLoad } from './dom';

function sendBg(message: Record<string, unknown>): Promise<unknown> {
  return chrome.runtime.sendMessage({ target: 'background', ...message }).catch(() => undefined);
}

function fallbackGogGiveawayFromDom(): FreeGame | null {
  const banner = document.querySelector<HTMLElement>(
    '#giveaway, giveaway-banner, [selenium-id*="giveaway"], [class*="giveaway-banner"]',
  );
  if (!banner) return null;

  const link = banner.querySelector<HTMLAnchorElement>('a[href*="/game/"]');
  const href = link?.getAttribute('href') ?? '';
  const slug = href.split('/game/')[1]?.replace(/^\/+|\/+$/g, '') ?? '';
  const title =
    banner.querySelector('[class*="title"], h2, h3')?.textContent?.trim() ||
    slug.replace(/_/g, ' ');
  if (!title && !slug) return null;

  const img =
    banner.querySelector('img')?.getAttribute('src') ||
    banner.querySelector('source')?.getAttribute('srcset')?.split(' ')[0] ||
    '';

  return {
    id: `gog:${slug || title.toLowerCase().replace(/\s+/g, '-')}`,
    title: title || slug,
    store: 'gog',
    url: href ? new URL(href, 'https://www.gog.com').toString() : GOG_HOMEPAGE_URL,
    imageUrl: img.startsWith('//') ? `https:${img}` : img,
    status: 'available',
  };
}

/**
 * Na página gog.com (first-party), /giveaway/status retorna:
 * - 401/403: desconectado
 * - 200 (giveaway ativo) ou 404 (nenhum giveaway ativo): conectado!
 */
async function readGogSessionStatus(): Promise<'logged_in' | 'logged_out' | 'unknown'> {
  try {
    const res = await fetch(GOG_STATUS_URL, {
      credentials: 'include',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 401 || res.status === 403) return 'logged_out';
    if (res.ok || res.status === 404) return 'logged_in';
    return 'unknown';
  } catch {
    return 'unknown';
  }
}

async function checkAndClaimGog(autoClaim: boolean): Promise<void> {
  await waitForPageLoad();

  try {
    const game =
      parseGogGiveawayFromHtml(document.documentElement.outerHTML) ?? fallbackGogGiveawayFromDom();
    const statusRes = await fetch(GOG_STATUS_URL, {
      credentials: 'include',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(10_000),
    });

    if (statusRes.status === 401 || statusRes.status === 403) {
      await updateState((s) => {
        updateStoreLogin(s, 'gog', 'logged_out');
        s.games = [...s.games.filter((g) => g.store !== 'gog'), ...(game ? [game] : [])];
      });
      if (autoClaim && game) {
        await sendBg({
          action: 'reportClaimResult',
          store: 'gog',
          gameId: game.id,
          status: 'signed_out',
        });
      }
      await sendBg({ action: 'closeSenderTab' });
      return;
    }

    if (statusRes.ok || statusRes.status === 404) {
      await updateState((s) => {
        updateStoreLogin(s, 'gog', 'logged_in');
      });
    }

    if (!game) {
      await updateState((s) => {
        s.games = s.games.filter((g) => g.store !== 'gog');
      });
      await sendBg({ action: 'closeSenderTab' });
      return;
    }

    let isAlreadyClaimed = false;
    if (statusRes.ok) {
      const data = (await statusRes.json().catch(() => null)) as { isClaimed?: boolean } | null;
      isAlreadyClaimed = Boolean(data?.isClaimed);
    }

    const state = await loadState();
    if (state.claimedIds.includes(game.id)) {
      isAlreadyClaimed = true;
    }

    if (isAlreadyClaimed) {
      game.status = 'claimed';
      await updateState((s) => {
        s.games = [...s.games.filter((g) => g.store !== 'gog'), game];
      });
      await sendBg({
        action: 'reportClaimResult',
        store: 'gog',
        gameId: game.id,
        status: 'owned',
        message: `GOG: "${game.title}" já está na biblioteca`,
      });
      await sendBg({ action: 'closeSenderTab' });
      return;
    }

    await updateState((s) => {
      s.games = [...s.games.filter((g) => g.store !== 'gog'), game];
    });

    if (autoClaim) {
      // Confirmado ao vivo: GOG exige GET em /giveaway/claim (POST retorna 403 pelo filtro CSRF)
      const claimRes = await fetch(GOG_CLAIM_URL, {
        method: 'GET',
        credentials: 'include',
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(15_000),
      });

      if (claimRes.status === 401 || claimRes.status === 403) {
        await sendBg({
          action: 'reportClaimResult',
          store: 'gog',
          gameId: game.id,
          status: 'signed_out',
        });
      } else if (claimRes.ok || claimRes.status === 409) {
        const text = (await claimRes.text().catch(() => '')).trim();
        const isAlready = claimRes.status === 409 || /already\s+claimed/i.test(text);
        await sendBg({
          action: 'reportClaimResult',
          store: 'gog',
          gameId: game.id,
          status: isAlready ? 'owned' : 'claimed',
          message: `GOG: "${game.title}" resgatado`,
        });
      } else {
        await sendBg({
          action: 'reportClaimResult',
          store: 'gog',
          gameId: game.id,
          status: 'error',
          message: `GOG: falha ao resgatar "${game.title}" (HTTP ${claimRes.status}).`,
        });
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await sendBg({
      action: 'reportClaimResult',
      store: 'gog',
      status: 'error',
      message: `GOG: ${msg}`,
    });
  }

  await sendBg({ action: 'closeSenderTab' });
}

async function fetchGogOwnedIds(): Promise<Set<number> | null> {
  try {
    const res = await fetch(GOG_OWNED_GAMES_URL, {
      credentials: 'include',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { owned?: unknown[] };
    if (!Array.isArray(data?.owned)) return null;
    return new Set(data.owned.filter((id): id is number => typeof id === 'number'));
  } catch {
    return null;
  }
}

function setControlledValue(input: HTMLInputElement, value: string): void {
  try {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
    if (setter) {
      setter.call(input, value);
    } else {
      input.value = value;
    }
  } catch {
    input.value = value;
  }
  if (input.value !== value) {
    input.value = value;
  }
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

async function redeemGogKeyOnPage(keyId: string, code: string): Promise<void> {
  await waitForPageLoad();

  if (!isTrustedStoreUrl(location.href, 'gog')) {
    await sendBg({
      action: 'reportKeyRedeemResult',
      keyId,
      platform: 'gog',
      redeemed: false,
      note: 'Domínio não autorizado para resgate GOG',
    });
    await sendBg({ action: 'closeSenderTab' });
    return;
  }

  let input: HTMLInputElement | null = null;
  const inputDeadline = Date.now() + 10_000;
  while (Date.now() < inputDeadline) {
    input = document.querySelector<HTMLInputElement>('#codeInput, input[name*="code" i]');
    if (input) break;
    await wait(300);
  }

  if (!input) {
    await sendBg({
      action: 'reportKeyRedeemResult',
      keyId,
      platform: 'gog',
      redeemed: false,
      note: 'Campo de resgate da GOG não encontrado (verifique login)',
    });
    await sendBg({ action: 'closeSenderTab' });
    return;
  }

  const ownedBefore = await fetchGogOwnedIds();
  setControlledValue(input, code.trim());

  let lastClickedLabel = '';
  let clicks = 0;
  const flowDeadline = Date.now() + 25_000;

  while (Date.now() < flowDeadline) {
    const hasSuccessEl = document.querySelector('.success-message') !== null;
    if (hasSuccessEl || containsStorePhrase(GOG_MULTI_LABELS.successPhrases, document.body?.innerText)) {
      await sendBg({
        action: 'reportKeyRedeemResult',
        keyId,
        platform: 'gog',
        redeemed: true,
        note: 'Ativada na conta GOG',
      });
      await sendBg({ action: 'closeSenderTab' });
      return;
    }

    if (ownedBefore !== null && clicks >= 2) {
      const ownedNow = await fetchGogOwnedIds();
      if (ownedNow && [...ownedNow].some((id) => !ownedBefore.has(id))) {
        await sendBg({
          action: 'reportKeyRedeemResult',
          keyId,
          platform: 'gog',
          redeemed: true,
          note: 'Ativada na conta GOG',
        });
        await sendBg({ action: 'closeSenderTab' });
        return;
      }
    }

    if (containsStorePhrase(GOG_MULTI_LABELS.invalidPhrases, document.body?.innerText)) {
      await sendBg({
        action: 'reportKeyRedeemResult',
        keyId,
        platform: 'gog',
        redeemed: false,
        note: 'Código GOG inválido, expirado ou já usado',
      });
      await sendBg({ action: 'closeSenderTab' });
      return;
    }

    const btn =
      Array.from(
        document.querySelectorAll<HTMLElement>('button, [role="button"], input[type="submit"]'),
      ).find((el) => {
        const txt = el instanceof HTMLInputElement ? el.value : el.textContent;
        return matchesStoreLabel(GOG_MULTI_LABELS.redeemOrContinue, txt);
      }) ??
      findButtonByText(document, 'redeem', true) ??
      findButtonByText(document, 'continue', true);
    if (
      btn &&
      !(btn as HTMLButtonElement).disabled &&
      btn.getAttribute('aria-disabled') !== 'true'
    ) {
      const label = (btn.textContent ?? '').trim().toLowerCase();
      if (label !== lastClickedLabel && clicks < 3) {
        lastClickedLabel = label;
        clicks++;
        realClick(btn);
        await wait(1400);
        continue;
      }
    }

    await wait(400);
  }

  await sendBg({
    action: 'reportKeyRedeemResult',
    keyId,
    platform: 'gog',
    redeemed: false,
    note: 'Confirme manualmente na aba aberta da GOG',
  });
  await sendBg({ action: 'bringTabToFront' });
  await sendBg({ action: 'releaseSenderTab' });
}

void waitForPageLoad().then(async () => {
  const login = await readGogSessionStatus();
  if (login !== 'unknown') {
    void sendBg({ action: 'reportLoginState', store: 'gog', login });
  }
});

if (!(globalThis as { __fgcGogReady?: boolean }).__fgcGogReady) {
  (globalThis as { __fgcGogReady?: boolean }).__fgcGogReady = true;
  chrome.runtime.onMessage.addListener((rawMsg: unknown, sender, sendResponse) => {
    if (!isSelfExtensionSender(sender)) return false;
    const msg = rawMsg as
      | {
          target?: string;
          action?: string;
          autoClaim?: boolean;
          keyId?: string;
          code?: string;
          title?: string;
        }
      | undefined;
    if (!msg || msg.target !== 'content') return false;
    if (msg.action === 'ping') {
      sendResponse({ pong: true });
      return false;
    }
    if (msg.action === 'gogCheckAndClaim') {
      void checkAndClaimGog(Boolean(msg.autoClaim));
      sendResponse({ ok: true });
    } else if (msg.action === 'gogRedeemKey' && msg.keyId && msg.code) {
      void redeemGogKeyOnPage(msg.keyId, msg.code);
      sendResponse({ ok: true });
    }
    return false;
  });
}
