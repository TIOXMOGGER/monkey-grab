import { isTrustedStoreUrl } from '../shared/security';
import type { LoginStatus } from '../shared/types';
import { classifySteamKeyError } from '../stores/steam';
import { isSelfExtensionSender, wait, waitForPageLoad } from './dom';

const STEAM_RESUME_KEY = 'fgc_steam_agecheck_game_id';

function sendBg<T = unknown>(message: Record<string, unknown>): Promise<T | undefined> {
  return chrome.runtime
    .sendMessage({ target: 'background', ...message })
    .catch(() => undefined) as Promise<T | undefined>;
}

function detectSteamLogin(): LoginStatus {
  const globalActions = document.querySelector('#global_actions');
  if (globalActions) {
    return globalActions.querySelector('#account_pulldown') ? 'logged_in' : 'logged_out';
  }
  if (document.querySelector('#account_pulldown')) return 'logged_in';
  if (document.querySelector('a.global_action_link[href*="/login"]')) return 'logged_out';
  return 'unknown';
}

function isAgeCheckUrl(url: string): boolean {
  try {
    return new URL(url).pathname.includes('/agecheck/');
  } catch {
    return false;
  }
}

function findFreeSubId(): number | null {
  const options = document.querySelectorAll('div.game_area_purchase_game');
  for (const option of options) {
    const discount = option.querySelector('div.discount_pct')?.textContent?.trim() ?? '';
    const discountAttr = option.querySelector('[data-discount]')?.getAttribute('data-discount') ?? '';
    if (!discount.includes('-100%') && discountAttr !== '100') continue;

    const link = option.querySelector<HTMLAnchorElement>('div.btn_addtocart a');
    const href = link?.getAttribute('href') ?? '';
    const match = href.match(/^javascript:\s*addTo(?:Cart|Account)\(\s*(\d+)\s*\)/i);
    if (match?.[1]) {
      return Number(match[1]);
    }
  }
  return null;
}

async function runSteamMainBridgeOp(
  op: 'addLicense' | 'ageCheck' | 'registerKey',
  subId?: number,
): Promise<string> {
  const root = document.documentElement;
  root.dataset.fgcSteamCmd = JSON.stringify({ op, subId });
  delete root.dataset.fgcSteamRes;
  await sendBg<boolean>({ action: 'steamRunMainBridge' });
  const deadline = Date.now() + 32_000;
  while (Date.now() < deadline) {
    const val = root.dataset.fgcSteamRes;
    if (typeof val === 'string') {
      delete root.dataset.fgcSteamRes;
      return val;
    }
    await wait(120);
  }
  delete root.dataset.fgcSteamCmd;
  delete root.dataset.fgcSteamRes;
  return 'failed';
}

async function claimSteamGame(gameId: string, afterAgeCheck = false): Promise<void> {
  await waitForPageLoad();

  const login = detectSteamLogin();
  if (login !== 'unknown') {
    await sendBg({ action: 'reportLoginState', store: 'steam', login });
  }

  if (login === 'logged_out') {
    await sendBg({ action: 'reportClaimResult', store: 'steam', gameId, status: 'signed_out' });
    await sendBg({ action: 'closeSenderTab' });
    return;
  }

  if (isAgeCheckUrl(location.href)) {
    if (afterAgeCheck) {
      await sendBg({
        action: 'reportClaimResult',
        store: 'steam',
        gameId,
        status: 'error',
        message: 'Steam: verificação de idade não avançou.',
      });
      await sendBg({ action: 'closeSenderTab' });
      return;
    }

    try {
      sessionStorage.setItem(STEAM_RESUME_KEY, gameId);
    } catch {
      // ignorar
    }

    const res = await runSteamMainBridgeOp('ageCheck');
    if (res === 'submitted') {
      // Aguarda recarregamento da página após age check
      await wait(25_000);
    }
    try {
      sessionStorage.removeItem(STEAM_RESUME_KEY);
    } catch {
      // ignorar
    }
    await sendBg({
      action: 'reportClaimResult',
      store: 'steam',
      gameId,
      status: 'error',
      message: 'Steam: não foi possível passar pela verificação de idade.',
    });
    await sendBg({ action: 'closeSenderTab' });
    return;
  }

  // Aguarda até 12s a área de compra renderizar
  let subId: number | null = null;
  const deadline = Date.now() + 12_000;
  const isDlcPage = document.querySelector('.game_area_dlc_bubble') !== null;

  while (Date.now() < deadline) {
    if (document.querySelector('.game_area_already_owned')) {
      await sendBg({
        action: 'reportClaimResult',
        store: 'steam',
        gameId,
        status: 'owned',
        message: `Steam: "${document.title.replace(' on Steam', '').trim()}" já está na biblioteca`,
      });
      await sendBg({ action: 'closeSenderTab' });
      return;
    }
    subId = findFreeSubId();
    if (subId !== null) break;
    await wait(300);
  }

  if (subId === null) {
    await sendBg({
      action: 'reportClaimResult',
      store: 'steam',
      gameId,
      status: isDlcPage ? 'unavailable' : 'error',
      message: isDlcPage
        ? 'Steam: este DLC exige possuir o jogo base na sua conta Steam.'
        : 'Steam: opção de resgate -100% não encontrada na página.',
    });
    await sendBg({ action: 'closeSenderTab' });
    return;
  }

  const outcome = (await runSteamMainBridgeOp('addLicense', subId)) as
    | 'sent'
    | 'signed_out'
    | 'no_form'
    | 'failed';

  if (outcome === 'sent') {
    await sendBg({
      action: 'reportClaimResult',
      store: 'steam',
      gameId,
      status: 'claimed',
      message: `Steam: "${document.title.replace(' on Steam', '').trim()}" adicionado à conta`,
    });
  } else if (outcome === 'signed_out') {
    await sendBg({ action: 'reportClaimResult', store: 'steam', gameId, status: 'signed_out' });
  } else if (isDlcPage) {
    await sendBg({
      action: 'reportClaimResult',
      store: 'steam',
      gameId,
      status: 'unavailable',
      message: `Steam: "${document.title.replace(' on Steam', '').trim()}" exige o jogo base na conta.`,
    });
  } else {
    await sendBg({
      action: 'reportClaimResult',
      store: 'steam',
      gameId,
      status: 'error',
      message: `Steam: falha ao adicionar licença (${outcome ?? 'erro'}).`,
    });
  }

  await sendBg({ action: 'closeSenderTab' });
}

void waitForPageLoad().then(() => {
  const login = detectSteamLogin();
  if (login !== 'unknown') {
    void sendBg({ action: 'reportLoginState', store: 'steam', login });
  }
});

try {
  const resumeId = sessionStorage.getItem(STEAM_RESUME_KEY);
  if (resumeId && !isAgeCheckUrl(location.href)) {
    sessionStorage.removeItem(STEAM_RESUME_KEY);
    void claimSteamGame(resumeId, true);
  }
} catch {
  // ignorar
}

if (!(globalThis as { __fgcSteamReady?: boolean }).__fgcSteamReady) {
  (globalThis as { __fgcSteamReady?: boolean }).__fgcSteamReady = true;
  chrome.runtime.onMessage.addListener((rawMsg: unknown, sender, sendResponse) => {
    if (!isSelfExtensionSender(sender)) return false;
    const msg = rawMsg as
      | { target?: string; action?: string; gameId?: string; keyId?: string; code?: string; title?: string }
      | undefined;
    if (!msg || msg.target !== 'content') return false;
    if (msg.action === 'ping') {
      sendResponse({ pong: true });
      return false;
    }
    if (msg.action === 'steamClaimGame' && msg.gameId) {
      void claimSteamGame(msg.gameId, false);
      sendResponse({ ok: true });
    } else if (msg.action === 'steamActivateKey' && msg.keyId && msg.code) {
      void activateSteamKeyOnPage(msg.keyId, msg.code);
      sendResponse({ ok: true });
    }
    return false;
  });
}

async function activateSteamKeyOnPage(keyId: string, code: string): Promise<void> {
  try {
    await waitForPageLoad();

    if (location.pathname.startsWith('/login')) {
      await sendBg({ action: 'reportLoginState', store: 'steam', login: 'logged_out' });
      await sendBg({
        action: 'reportKeyRedeemResult',
        keyId,
        platform: 'steam',
        redeemed: false,
        note: 'Faça login na Steam para ativar',
      });
      return;
    }

    let input: HTMLInputElement | null = null;
    const inputDeadline = Date.now() + 6_000;
    while (Date.now() < inputDeadline) {
      input = document.querySelector<HTMLInputElement>('#product_key');
      if (input) break;
      await wait(250);
    }

    if (!input) {
      await sendBg({
        action: 'reportKeyRedeemResult',
        keyId,
        platform: 'steam',
        redeemed: false,
        note: 'Formulário da Steam não carregou',
      });
      return;
    }

    if (!isTrustedStoreUrl(location.href, 'steam')) {
      await sendBg({
        action: 'reportKeyRedeemResult',
        keyId,
        platform: 'steam',
        redeemed: false,
        note: 'Domínio não autorizado para ativação Steam',
      });
      return;
    }

    if (!input.value.trim()) {
      input.value = code.trim();
    }

    const submitted = (await runSteamMainBridgeOp('registerKey')) === 'true';
    if (!submitted) {
      await sendBg({
        action: 'reportKeyRedeemResult',
        keyId,
        platform: 'steam',
        redeemed: false,
        note: 'Não foi possível enviar chave na Steam',
      });
      return;
    }

    const resultDeadline = Date.now() + 20_000;
    while (Date.now() < resultDeadline) {
      const receipt = document.getElementById('receipt_form');
      if (receipt && receipt.style.display !== 'none') {
        const productName =
          document.querySelector('.registerkey_lineitem')?.textContent?.trim() || 'Ativada na Steam';
        await sendBg({
          action: 'reportKeyRedeemResult',
          keyId,
          platform: 'steam',
          redeemed: true,
          note: productName,
        });
        return;
      }

      const errorEl = document.getElementById('error_display');
      const errorMsg = (errorEl?.textContent ?? '').trim();
      if (errorEl && errorEl.style.display !== 'none' && errorMsg) {
        const classified = classifySteamKeyError(errorMsg);
        await sendBg({
          action: 'reportKeyRedeemResult',
          keyId,
          platform: 'steam',
          redeemed: classified.redeemed,
          note: classified.note,
        });
        return;
      }

      await wait(300);
    }

    await sendBg({
      action: 'reportKeyRedeemResult',
      keyId,
      platform: 'steam',
      redeemed: false,
      note: 'Tempo esgotado aguardando resposta da Steam',
    });
  } finally {
    await sendBg({ action: 'closeSenderTab' });
  }
}
