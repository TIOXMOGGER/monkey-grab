import type { LoginStatus } from '../shared/types';
import { extractIndieGalaProductId } from '../stores/indiegala';
import {
  findButtonByText,
  handleFirstPartyReadRequest,
  isSelfExtensionSender,
  randomBetween,
  realClick,
  wait,
  waitForPageLoad,
} from './dom';

function sendBg(message: Record<string, unknown>): Promise<unknown> {
  return chrome.runtime.sendMessage({ target: 'background', ...message }).catch(() => undefined);
}

function detectIndieGalaLogin(): LoginStatus {
  const topUser = document.querySelector('.header-top-user');
  if (topUser) {
    return topUser.querySelector('.header-top-notlogged') ? 'logged_out' : 'logged_in';
  }
  const mainMenuUser = document.querySelector('#main-menu-user');
  if (mainMenuUser) {
    if (mainMenuUser.querySelector('.logged')) return 'logged_in';
    if (
      mainMenuUser.querySelector('a[href*="/login"], .login-btn, .not-logged') ||
      (mainMenuUser.textContent ?? '').toLowerCase().includes('log in')
    ) {
      return 'logged_out';
    }
  }
  return 'unknown';
}

async function dismissAdultCheck(): Promise<void> {
  const anchor = document.querySelector<HTMLElement>('a.adult-check-confirm');
  const btn =
    anchor ||
    findButtonByText(document, 'i am 18', false) ||
    findButtonByText(document, 'confirm', true);
  if (btn) {
    await wait(randomBetween(150, 350));
    realClick(btn);
    await wait(250);
  }
}

async function claimIndieGalaGame(gameId: string): Promise<void> {
  await waitForPageLoad();
  await dismissAdultCheck();

  const csrfToken =
    document.querySelector<HTMLInputElement>('input[name="csrfmiddlewaretoken"]')?.value ?? '';
  const productId = extractIndieGalaProductId(document.documentElement.outerHTML);
  const slug = location.pathname.replace(/^\/+|\/+$/g, '');

  if (!csrfToken || !productId || !slug) {
    await sendBg({
      action: 'reportClaimResult',
      store: 'indiegala',
      gameId,
      status: 'error',
      message: 'IndieGala: dados CSRF/produto não encontrados na página.',
    });
    await sendBg({ action: 'closeSenderTab' });
    return;
  }

  try {
    const res = await fetch(
      `https://freebies.indiegala.com/developers/ajax/add-to-library/${productId}/${slug}/freebies`,
      {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRFToken': csrfToken,
          'X-CSRF-Token': csrfToken,
          'X-Requested-With': 'XMLHttpRequest',
        },
        signal: AbortSignal.timeout(25_000),
      },
    );

    if (res.status === 401 || res.status === 403) {
      await sendBg({ action: 'reportClaimResult', store: 'indiegala', gameId, status: 'signed_out' });
      await sendBg({ action: 'closeSenderTab' });
      return;
    }

    const body = (await res.json().catch(() => null)) as { status?: string } | null;
    const cleanTitle = document.title.split('|')[0].trim() || slug;

    if (body?.status === 'ok') {
      await sendBg({
        action: 'reportClaimResult',
        store: 'indiegala',
        gameId,
        status: 'claimed',
        message: `IndieGala: "${cleanTitle}" resgatado`,
      });
    } else if (body?.status === 'added') {
      await sendBg({
        action: 'reportClaimResult',
        store: 'indiegala',
        gameId,
        status: 'owned',
        message: `IndieGala: "${cleanTitle}" já estava na biblioteca`,
      });
    } else if (body?.status === 'login') {
      await sendBg({ action: 'reportClaimResult', store: 'indiegala', gameId, status: 'signed_out' });
    } else {
      await sendBg({
        action: 'reportClaimResult',
        store: 'indiegala',
        gameId,
        status: 'error',
        message: `IndieGala: resposta inesperada (${body?.status ?? res.status}).`,
      });
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await sendBg({
      action: 'reportClaimResult',
      store: 'indiegala',
      gameId,
      status: 'error',
      message: `IndieGala: ${msg}`,
    });
  }

  await sendBg({ action: 'closeSenderTab' });
}

function readWheelPrize(): { label: string; detail: string } | null {
  const results = document.querySelector<HTMLElement>('.fortune-wheel-results');
  if (!results) return null;
  const label = results.querySelector('h4 span:last-child')?.textContent?.trim() ?? '';
  if (!label) return null;
  const detail = results.querySelector('p')?.textContent?.trim() ?? '';
  return { label, detail };
}

async function spinIndieGalaWheel(): Promise<void> {
  await waitForPageLoad();

  // Aguarda até 10s o script fortuneWheelInit clonar <template id="fortuneWheel">
  let spinBtn: HTMLElement | null = null;
  const findDeadline = Date.now() + 14_000;
  while (Date.now() < findDeadline) {
    const menuTrigger = document.querySelector<HTMLElement>('.menu-fortune-wheel a');
    const modal = document.querySelector<HTMLElement>('.popup-time-prize');
    if (menuTrigger && modal?.classList.contains('display-none-important')) {
      realClick(menuTrigger);
      await wait(300);
    }

    spinBtn =
      document.querySelector<HTMLElement>('.fortune-wheel-cont .fortune-wheel-outer button') ||
      findButtonByText(document, 'spin', true);
    if (spinBtn) break;
    await wait(300);
  }

  if (!spinBtn) {
    const login = detectIndieGalaLogin();
    if (login === 'logged_out') {
      await sendBg({ action: 'indiegalaWheelResult', status: 'signed_out' });
    } else {
      await sendBg({ action: 'indiegalaWheelResult', status: 'already_spun' });
    }
    await sendBg({ action: 'closeSenderTab' });
    return;
  }

  await wait(randomBetween(200, 500));
  realClick(spinBtn);

  // O clique em Spin dispara POST /ajax/fortune-wheel-redeem e preenche .fortune-wheel-results
  // imediatamente, mas em abas de segundo plano a Web Animation de 5s pode pausar e nunca remover
  // .display-none. Lemos o prêmio assim que preenchido e aguardamos até 8s pela conclusão da rede.
  let prize: { label: string; detail: string } | null = null;
  const prizeDeadline = Date.now() + 12_000;
  while (Date.now() < prizeDeadline) {
    prize = readWheelPrize();
    if (prize) break;
    await wait(250);
  }

  if (!prize) {
    await sendBg({ action: 'closeSenderTab' });
    return;
  }

  const settleDeadline = Date.now() + 8_000;
  while (Date.now() < settleDeadline) {
    const resEl = document.querySelector<HTMLElement>('.fortune-wheel-results');
    if (resEl && !resEl.classList.contains('display-none')) break;
    await wait(300);
  }

  await sendBg({
    action: 'indiegalaWheelResult',
    status: 'spun',
    label: prize.label,
    detail: prize.detail,
  });
  await sendBg({ action: 'closeSenderTab' });
}

interface GiftKeyRead {
  title: string;
  key: string | null;
  isSteam: boolean;
}

function readGiftKeysFromRoot(root: Document | HTMLElement): GiftKeyRead[] {
  const containers = Array.from(
    root.querySelectorAll<HTMLElement>('.profile-private-page-library-key-cont'),
  );
  return containers.map((container) => {
    const titleEl = container.querySelector<HTMLElement>(
      '.profile-private-page-library-title-row-full',
    );
    const title = (titleEl?.getAttribute('title') || titleEl?.textContent || '').trim();
    const key =
      container
        .querySelector<HTMLInputElement>('input.profile-private-page-library-key-serial')
        ?.value.trim() || null;
    return {
      title,
      key,
      isSteam: container.querySelector('.fa-steam') !== null,
    };
  });
}

async function revealIndieGalaGiftKeys(password: string | null): Promise<void> {
  await waitForPageLoad();
  await wait(randomBetween(300, 600));

  const containers = Array.from(
    document.querySelectorAll<HTMLElement>('.profile-private-page-library-key-cont'),
  );

  for (const container of containers) {
    const current = readGiftKeysFromRoot(container)[0];
    if (current?.key) continue;

    const revealBtn = container.querySelector<HTMLElement>('[onclick*="getSerialKey"]');
    if (!revealBtn) continue;

    const passcodeInput = container.querySelector<HTMLInputElement>(
      'input.profile-private-page-library-passcode',
    );
    if (passcodeInput && password) {
      passcodeInput.value = password;
      passcodeInput.dispatchEvent(new Event('input', { bubbles: true }));
    }

    await wait(randomBetween(150, 350));
    realClick(revealBtn);

    const keyDeadline = Date.now() + 10_000;
    while (Date.now() < keyDeadline) {
      if (readGiftKeysFromRoot(container)[0]?.key) break;
      await wait(250);
    }
  }

  const keys = readGiftKeysFromRoot(document);
  await sendBg({
    action: 'indiegalaGiftKeys',
    giftUrl: location.href,
    keys,
  });
  await sendBg({ action: 'closeSenderTab' });
}

void (async () => {
  await waitForPageLoad();
  const deadline = Date.now() + 4_000;
  while (Date.now() < deadline) {
    const login = detectIndieGalaLogin();
    if (login !== 'unknown') {
      void sendBg({ action: 'reportLoginState', store: 'indiegala', login });
      break;
    }
    await wait(300);
  }
})();

if (!(globalThis as { __fgcIgReady?: boolean }).__fgcIgReady) {
  (globalThis as { __fgcIgReady?: boolean }).__fgcIgReady = true;
  chrome.runtime.onMessage.addListener((rawMsg: unknown, sender, sendResponse) => {
    if (!isSelfExtensionSender(sender)) return false;
    const msg = rawMsg as
      | { target?: string; action?: string; gameId?: string; password?: string | null; apiUrl?: string }
      | undefined;
    if (!msg || msg.target !== 'content') return false;
    if (msg.action === 'ping') {
      sendResponse({ pong: true });
      return false;
    }
    if (msg.action === 'readFirstPartyText') {
      handleFirstPartyReadRequest(msg.apiUrl, 'indiegala').then(sendResponse);
      return true;
    }
    if (msg.action === 'indiegalaClaimGame' && msg.gameId) {
      void claimIndieGalaGame(msg.gameId);
      sendResponse({ ok: true });
    } else if (msg.action === 'indiegalaSpinWheel') {
      void spinIndieGalaWheel();
      sendResponse({ ok: true });
    } else if (msg.action === 'indiegalaRevealGiftKey') {
      void revealIndieGalaGiftKeys(typeof msg.password === 'string' ? msg.password : null);
      sendResponse({ ok: true });
    }
    return false;
  });
}
