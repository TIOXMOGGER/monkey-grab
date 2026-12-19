import type { LoginStatus } from '../shared/types';
import { AMD_MY_LOOT_JSON_URL, type AmdLootItem } from '../stores/amdgaming';
import {
  extractKeyFromText,
  handleFirstPartyReadRequest,
  isSelfExtensionSender,
  realClick,
  showBanner,
  wait,
  waitForPageLoad,
} from './dom';

function sendBg(message: Record<string, unknown>): Promise<unknown> {
  return chrome.runtime.sendMessage({ target: 'background', ...message }).catch(() => undefined);
}

function detectAmdGamingLogin(): LoginStatus {
  if (document.querySelector('.promotion-login-claim-key-btn')) return 'logged_out';
  if (
    document.querySelector(
      '#current-user, .header-dropdown-toggle.current-user, a[href*="/my/"], .cp-avatar-button--logged-in',
    )
  ) {
    return 'logged_in';
  }
  if (document.documentElement.classList.contains('anon')) {
    return 'logged_out';
  }
  return 'unknown';
}

function isHCaptchaInteractive(): boolean {
  return Array.from(
    document.querySelectorAll<HTMLIFrameElement>(
      'iframe[src*="hcaptcha.com"], iframe[src*="recaptcha"], iframe[src*="turnstile"]',
    ),
  ).some((f) => {
    const r = f.getBoundingClientRect();
    const hidden = f.ownerDocument.defaultView?.getComputedStyle(f).visibility === 'hidden';
    return r.width > 60 && r.height > 60 && !hidden;
  });
}

async function fetchLootCodeForGiveaway(giveawayUUID?: string): Promise<string | null> {
  try {
    const res = await fetch(AMD_MY_LOOT_JSON_URL, {
      credentials: 'include',
      headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { items?: AmdLootItem[] };
    const items = body?.items ?? [];
    if (giveawayUUID) {
      const exact = items.find((i) => (i.giveaway_id ?? i.giveawayId) === giveawayUUID);
      const code = (exact?.code ?? exact?.key ?? '').trim();
      if (code) return code;
    }
    return null;
  } catch {
    return null;
  }
}

function readDiscourseErrorToast(): string | null {
  const toasts = document.querySelectorAll<HTMLElement>(
    '.fk-d-toasts .fk-d-toast, .toast-error, [class*="toast"][class*="error"]',
  );
  for (const t of toasts) {
    const txt = (t.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (!txt) continue;
    const lower = txt.toLowerCase();
    if (
      lower.includes('stat threshold') ||
      lower.includes('too many claim') ||
      lower.includes('captcha verification failed') ||
      lower.includes('unable to verify your points') ||
      lower.includes('claim failed') ||
      lower.includes('out of keys')
    ) {
      return txt;
    }
  }
  return null;
}

async function claimAmdPromotion(gameId: string, giveawayUUID?: string): Promise<void> {
  await waitForPageLoad();

  // Ember SPA pode levar até 25s para buscar o modelo da rota e montar .promotion-claim-container
  let containerReady = false;
  const loadDeadline = Date.now() + 25_000;
  while (Date.now() < loadDeadline) {
    if (
      document.querySelector(
        '.promotion-claim-container, .promotion-claim-key-btn, .promotion-login-claim-key-btn, .promotion-stat-requirements__blocked, .promotion-ended',
      )
    ) {
      containerReady = true;
      break;
    }
    await wait(350);
  }

  const cleanTitle =
    document.querySelector('h1')?.textContent?.trim() ||
    document.title.replace(/-\s*AMD Gaming/i, '').trim() ||
    'AMD Gaming';

  const login = detectAmdGamingLogin();
  if (login !== 'unknown') {
    await sendBg({ action: 'reportLoginState', store: 'amdgaming', login });
  }

  if (login === 'logged_out') {
    await sendBg({ action: 'reportClaimResult', store: 'amdgaming', gameId, status: 'signed_out' });
    await sendBg({ action: 'closeSenderTab' });
    return;
  }

  // 1. Verifica se o usuário já possui esta chave em My Loot
  const existingLootCode = await fetchLootCodeForGiveaway(giveawayUUID);
  if (existingLootCode) {
    await sendBg({
      action: 'reportClaimResult',
      store: 'amdgaming',
      gameId,
      status: 'owned',
      title: cleanTitle,
      code: existingLootCode,
      url: location.href,
      message: `AMD Gaming: chave de "${cleanTitle}" já está em My Loot (${existingLootCode})`,
    });
    await sendBg({ action: 'closeSenderTab' });
    return;
  }

  if (!containerReady) {
    await sendBg({
      action: 'reportClaimResult',
      store: 'amdgaming',
      gameId,
      status: 'error',
      message: `AMD Gaming: página "${cleanTitle}" demorou mais de 25s para carregar o painel de resgate.`,
    });
    await sendBg({ action: 'closeSenderTab' });
    return;
  }

  // 2. Verifica se esgotou
  const keyCountText = document.querySelector('.promotion-key-count')?.textContent?.trim() ?? '';
  if (keyCountText === '0' || document.querySelector('.promotion-ended')) {
    await sendBg({
      action: 'reportClaimResult',
      store: 'amdgaming',
      gameId,
      status: 'unavailable',
      message: `AMD Gaming: chaves esgotadas para "${cleanTitle}".`,
    });
    await sendBg({ action: 'closeSenderTab' });
    return;
  }

  // 3. Verifica bloqueio por pontos de atividade do fórum (INT / DEX / STR / CHR)
  const statsBlocked = document.querySelector('.promotion-stat-requirements__blocked');
  if (statsBlocked) {
    const reqDetail = statsBlocked.textContent?.replace(/\s+/g, ' ').trim() || 'More points required';
    await sendBg({
      action: 'reportClaimResult',
      store: 'amdgaming',
      gameId,
      status: 'unavailable',
      message: `AMD Gaming: "${cleanTitle}" exige pontos de estatística no fórum (${reqDetail}).`,
    });
    await sendBg({ action: 'closeSenderTab' });
    return;
  }

  // 4. Verifica se exige conectar conta externa (Steam/Twitch) nas configurações do perfil AMD
  const disabledConnectBtn = document.querySelector('.promotion-claim-key-btn--disabled');
  if (disabledConnectBtn) {
    await sendBg({
      action: 'reportClaimResult',
      store: 'amdgaming',
      gameId,
      status: 'captcha',
      message: `AMD Gaming: vincule sua conta Steam/Twitch em Account Settings para resgatar "${cleanTitle}".`,
    });
    await sendBg({ action: 'bringTabToFront' });
    await sendBg({ action: 'releaseSenderTab' });
    return;
  }

  const claimBtn = Array.from(
    document.querySelectorAll<HTMLButtonElement>('button.promotion-claim-key-btn'),
  ).find((b) => !b.disabled);
  if (!claimBtn) {
    const claimBoxText = Array.from(
      document.querySelectorAll<HTMLElement>(
        '.d-modal, .modal, [class*="claimed"], .promotion-claim-container',
      ),
    )
      .map((el) => el.innerText || el.textContent || '')
      .join(' ');
    const domCode = extractKeyFromText(claimBoxText);
    if (domCode) {
      await sendBg({
        action: 'reportClaimResult',
        store: 'amdgaming',
        gameId,
        status: 'owned',
        title: cleanTitle,
        code: domCode,
        url: location.href,
        message: `AMD Gaming: chave recuperada para "${cleanTitle}" (${domCode})`,
      });
    } else {
      await sendBg({
        action: 'reportClaimResult',
        store: 'amdgaming',
        gameId,
        status: 'error',
        message: `AMD Gaming: botão "Claim Key" indisponível em "${cleanTitle}".`,
      });
    }
    await sendBg({ action: 'closeSenderTab' });
    return;
  }

  realClick(claimBtn);

  let removeBanner: (() => void) | null = null;
  let captchaAnnounced = false;
  let deadline = Date.now() + 35_000;

  try {
    while (Date.now() < deadline) {
      await wait(800);

      const lootCode = await fetchLootCodeForGiveaway(giveawayUUID);
      const allClaimTexts = Array.from(
        document.querySelectorAll<HTMLElement>(
          '.d-modal, .modal, [class*="claimed"], .promotion-claim-container',
        ),
      )
        .map((el) => el.textContent ?? '')
        .join(' ');
      const domCode = lootCode ?? extractKeyFromText(allClaimTexts);

      if (domCode) {
        await sendBg({
          action: 'reportClaimResult',
          store: 'amdgaming',
          gameId,
          status: 'claimed',
          title: cleanTitle,
          code: domCode,
          url: location.href,
          message: `AMD Gaming: chave resgatada para "${cleanTitle}" (${domCode})`,
        });
        await sendBg({ action: 'closeSenderTab' });
        return;
      }

      const toastErr = readDiscourseErrorToast();
      if (toastErr) {
        const isStatErr = /stat threshold/i.test(toastErr);
        await sendBg({
          action: 'reportClaimResult',
          store: 'amdgaming',
          gameId,
          status: isStatErr ? 'unavailable' : 'error',
          message: `AMD Gaming ("${cleanTitle}"): ${toastErr}`,
        });
        await sendBg({ action: 'closeSenderTab' });
        return;
      }

      if (isHCaptchaInteractive() && !captchaAnnounced) {
        captchaAnnounced = true;
        deadline = Date.now() + 3 * 60_000;
        removeBanner = showBanner(
          document,
          `Resolva o CAPTCHA no AMD Gaming para liberar a chave de "${cleanTitle}".`,
        );
        await sendBg({
          action: 'reportClaimResult',
          store: 'amdgaming',
          gameId,
          status: 'captcha',
          message: `AMD Gaming: resolva o CAPTCHA na aba aberta para "${cleanTitle}".`,
        });
        await sendBg({ action: 'bringTabToFront' });
      }
    }

    await sendBg({
      action: 'reportClaimResult',
      store: 'amdgaming',
      gameId,
      status: 'error',
      message: `AMD Gaming: tempo esgotado (35s) aguardando resposta de "${cleanTitle}".`,
    });
  } finally {
    removeBanner?.();
  }

  await sendBg({ action: 'closeSenderTab' });
}

void (async () => {
  await waitForPageLoad();
  await wait(1500);
  const login = detectAmdGamingLogin();
  if (login !== 'unknown') {
    void sendBg({ action: 'reportLoginState', store: 'amdgaming', login });
  }
})();

if (!(globalThis as { __fgcAmdReady?: boolean }).__fgcAmdReady) {
  (globalThis as { __fgcAmdReady?: boolean }).__fgcAmdReady = true;
  chrome.runtime.onMessage.addListener((rawMsg: unknown, sender, sendResponse) => {
    if (!isSelfExtensionSender(sender)) return false;
    const msg = rawMsg as
      | { target?: string; action?: string; gameId?: string; giveawayUUID?: string; apiUrl?: string }
      | undefined;
    if (!msg || msg.target !== 'content') return false;
    if (msg.action === 'ping') {
      sendResponse({ pong: true });
      return false;
    }
    if (msg.action === 'readFirstPartyText') {
      handleFirstPartyReadRequest(msg.apiUrl, 'amdgaming').then(sendResponse);
      return true;
    }
    if (msg.action === 'amdClaimPromotion' && msg.gameId) {
      void claimAmdPromotion(msg.gameId, msg.giveawayUUID);
      sendResponse({ ok: true });
    }
    return false;
  });
}
