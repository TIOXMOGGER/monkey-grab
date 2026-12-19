import { loadState, updateState, updateStoreLogin } from '../shared/storage';
import {
  containsStorePhrase,
  matchesStoreLabel,
  PRIME_MULTI_LABELS,
} from '../shared/store-labels';
import type { FreeGame, LoginStatus } from '../shared/types';
import {
  detectPrimeExternalPlatform,
  extractPrimeCodeFromStrings,
  isPrimeOfferDetailsPath,
  PRIME_CLAIMS_URL,
  PRIME_COLLECTED_LABELS,
} from '../stores/prime';
import {
  findButtonByText,
  isSelfExtensionSender,
  randomBetween,
  realClick,
  wait,
  waitForPageLoad,
} from './dom';

function sendBg(message: Record<string, unknown>): Promise<unknown> {
  return chrome.runtime.sendMessage({ target: 'background', ...message }).catch(() => undefined);
}

function detectPrimeLogin(): LoginStatus {
  if (document.querySelector('[data-a-target="user-dropdown-first-name-text"]')) {
    return 'logged_in';
  }
  const hasSignIn =
    document.querySelector('[data-a-target="sign-in-button"]') !== null ||
    Array.from(document.querySelectorAll('button, a')).some((el) =>
      matchesStoreLabel(PRIME_MULTI_LABELS.signIn, el.textContent),
    );
  if (hasSignIn) return 'logged_out';
  return 'unknown';
}

function hasActivePrimeMembership(): boolean {
  if (document.querySelector('[data-a-target="try-prime-button"]')) return false;
  return !Array.from(document.querySelectorAll('button')).some((btn) =>
    matchesStoreLabel(PRIME_MULTI_LABELS.tryPrime, btn.textContent),
  );
}

function isCardCollected(card: Element): boolean {
  return Array.from(card.querySelectorAll('p, span')).some((el) =>
    PRIME_COLLECTED_LABELS.has((el.textContent ?? '').trim().toLowerCase()),
  );
}

function readPrimeCodeFromDom(): string | null {
  const inputs = Array.from(
    document.querySelectorAll<HTMLInputElement>('input:not([type="hidden"])'),
  ).map((i) => i.value.trim());
  const fromInput = extractPrimeCodeFromStrings(inputs);
  if (fromInput) return fromInput;

  // Usa innerText (exclui <script> e <style>) somente em páginas /details pós-resgate
  if (/\/details\/?$/.test(location.pathname)) {
    return extractPrimeCodeFromStrings([document.body?.innerText ?? '']);
  }
  return null;
}

async function waitForOfferList(): Promise<Element | null> {
  const gameTab = document.querySelector<HTMLElement>('button[data-type="Game"]');
  if (gameTab) realClick(gameTab);

  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const list = document.querySelector('div[data-a-target="offer-list-FGWP_FULL"]');
    if (list && list.querySelector('.item-card__action')) {
      return list;
    }
    await wait(400);
  }
  return null;
}

function parseOffersFromList(offerList: Element, claimedIds: readonly string[]): FreeGame[] {
  const claimedSet = new Set(claimedIds);
  const seen = new Set<string>();
  const games: FreeGame[] = [];

  const cards = Array.from(offerList.querySelectorAll('.item-card__action'));
  for (const card of cards) {
    const title = card.querySelector('.item-card-details__body__primary')?.textContent?.trim() ?? '';
    if (!title) continue;

    const isInternal = card.querySelector('button[data-a-target="FGWPOffer"]') !== null;
    const rawHref = card.querySelector('a')?.getAttribute('href') ?? '';
    const fullUrl = isInternal
      ? PRIME_CLAIMS_URL
      : rawHref
        ? new URL(rawHref, location.href).toString()
        : PRIME_CLAIMS_URL;

    const extPlatform = isInternal ? 'AmazonGames' : detectPrimeExternalPlatform(fullUrl);
    const slugKey = isInternal
      ? `internal-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`
      : fullUrl.split('/claims/')[1]?.split('?')[0]?.replace(/\/$/, '') ??
        title.toLowerCase().replace(/[^a-z0-9]+/g, '-');

    const id = `prime:${slugKey}`;
    if (seen.has(id)) continue;
    seen.add(id);

    const imgEl = card.querySelector('img.tw-image, img');
    const rawImg =
      imgEl?.getAttribute('src')?.trim() ||
      imgEl?.getAttribute('data-src')?.trim() ||
      imgEl?.getAttribute('data-lazy')?.trim() ||
      '';
    const imageUrl = rawImg ? new URL(rawImg, location.href).toString() : '';

    const collected = isCardCollected(card) || claimedSet.has(id);
    const isDlc = /\b(?:dlc|pack|bundle\s+pack|starter|edition\s+upgrade|loot)\b/i.test(title);
    const platMap: Record<string, { redeem: FreeGame['redeemPlatform']; short: string }> = {
      Epic: { redeem: 'epic', short: 'Epic' },
      GOG: { redeem: 'gog', short: 'GOG' },
      Windows: { redeem: 'microsoft', short: 'Microsoft' },
      AmazonGames: { redeem: 'amazon', short: 'Amazon' },
      Legacy: { redeem: 'other', short: 'Legacy' },
    };
    const mapped = (extPlatform && platMap[extPlatform]) || { redeem: 'amazon', short: 'Amazon' };

    games.push({
      id,
      title,
      itemKind: isDlc ? 'dlc' : 'game',
      redeemPlatform: mapped.redeem,
      platformLabel: mapped.short,
      subtitle: `${mapped.short} · ${isDlc ? 'DLC / Conteúdo extra' : 'Jogo completo'}`,
      store: 'prime',
      url: fullUrl,
      imageUrl,
      status: collected ? 'claimed' : 'available',
      meta: extPlatform ?? 'internal',
    });
  }

  return games;
}

async function listPrimeOffers(): Promise<void> {
  await waitForPageLoad();

  // Poll curto para o cabeçalho do Luna hidratar
  let login: LoginStatus = 'unknown';
  const loginDeadline = Date.now() + 6_000;
  while (Date.now() < loginDeadline) {
    login = detectPrimeLogin();
    if (login !== 'unknown') break;
    await wait(300);
  }

  if (login === 'logged_out') {
    await updateState((s) => {
      updateStoreLogin(s, 'prime', 'logged_out');
    });
    await sendBg({ action: 'closeSenderTab' });
    return;
  }

  if (login === 'logged_in') {
    await updateState((s) => {
      updateStoreLogin(s, 'prime', 'logged_in');
    });
  }

  if (!hasActivePrimeMembership()) {
    await updateState((s) => {
      s.health.prime.needsAction = true;
      s.health.prime.actionMessage = 'Conta Amazon conectada sem assinatura Prime ativa';
    });
    await sendBg({ action: 'closeSenderTab' });
    return;
  }

  const offerList = await waitForOfferList();
  if (!offerList) {
    await sendBg({ action: 'closeSenderTab' });
    return;
  }

  const state = await loadState();
  const offers = parseOffersFromList(offerList, state.claimedIds);

  await updateState((s) => {
    s.games = [...s.games.filter((g) => g.store !== 'prime'), ...offers];
  });

  await sendBg({ action: 'closeSenderTab' });
}

async function claimPrimeOffer(gameId: string): Promise<void> {
  await waitForPageLoad();
  await wait(randomBetween(400, 800));

  let login: LoginStatus = 'unknown';
  const loginDeadline = Date.now() + 6_000;
  while (Date.now() < loginDeadline) {
    login = detectPrimeLogin();
    if (login !== 'unknown') break;
    await wait(300);
  }

  if (login === 'logged_out') {
    await sendBg({ action: 'reportClaimResult', store: 'prime', gameId, status: 'signed_out' });
    await sendBg({ action: 'closeSenderTab' });
    return;
  }

  if (!hasActivePrimeMembership()) {
    await sendBg({
      action: 'reportClaimResult',
      store: 'prime',
      gameId,
      status: 'unavailable',
      message: 'Prime Gaming: conta Amazon não possui assinatura Prime ativa.',
    });
    await sendBg({ action: 'closeSenderTab' });
    return;
  }

  // Caso 1: Página individual de oferta (/claims/<slug>/dp/<id>)
  if (isPrimeOfferDetailsPath(location.pathname)) {
    const extPlatform = detectPrimeExternalPlatform(location.pathname);
    const offerTitle = document.querySelector('h1')?.textContent?.trim() || 'Prime Gaming';

    // Se já caiu direto em /details, tenta ler o código
    if (/\/details\/?$/.test(location.pathname)) {
      const existingCode = readPrimeCodeFromDom();
      await sendBg({
        action: 'reportClaimResult',
        store: 'prime',
        gameId,
        status: existingCode ? 'claimed' : 'owned',
        title: offerTitle,
        code: existingCode ?? undefined,
        url: location.href,
        message: existingCode
          ? `Prime Gaming: código obtido para "${offerTitle}"`
          : `Prime Gaming: "${offerTitle}" já coletado`,
      });
      await sendBg({ action: 'closeSenderTab' });
      return;
    }

    let ctaBtn: HTMLButtonElement | HTMLElement | null = null;
    const ctaDeadline = Date.now() + 15_000;
    while (Date.now() < ctaDeadline) {
      ctaBtn =
        document.querySelector<HTMLButtonElement>('button[data-a-target="buy-box_call-to-action"]') ||
        Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
          containsStorePhrase(PRIME_MULTI_LABELS.claimCta, b.textContent),
        ) ||
        null;
      if (ctaBtn) break;
      await wait(300);
    }

    if (!ctaBtn || (ctaBtn as HTMLButtonElement).disabled) {
      // Oferta já coletada anteriormente
      await sendBg({
        action: 'reportClaimResult',
        store: 'prime',
        gameId,
        status: 'owned',
        title: offerTitle,
        url: location.href,
        message: `Prime Gaming: "${offerTitle}" já coletado na conta`,
      });
      await sendBg({ action: 'closeSenderTab' });
      return;
    }

    const startPath = location.pathname.replace(/\/$/, '');
    realClick(ctaBtn);

    // Aguarda transição pós-clique (rota /details com código, ou resgate direto AmazonGames/Epic)
    const claimDeadline = Date.now() + 18_000;
    while (Date.now() < claimDeadline) {
      await wait(400);

      const currentPath = location.pathname.replace(/\/$/, '');
      const landedOnSuccessDetails = currentPath === `${startPath}/details`;

      // Se saiu de /claims/ para fluxo de vinculação de conta (ex.: Epic não vinculada)
      if (!isPrimeOfferDetailsPath(location.pathname)) {
        await sendBg({
          action: 'reportClaimResult',
          store: 'prime',
          gameId,
          status: 'captcha',
          message: `Prime Gaming: vincule sua conta ${extPlatform ?? 'externa'} na aba aberta para concluir.`,
        });
        await sendBg({ action: 'bringTabToFront' });
        await sendBg({ action: 'releaseSenderTab' });
        return;
      }

      const code = readPrimeCodeFromDom();
      if (code) {
        await sendBg({
          action: 'reportClaimResult',
          store: 'prime',
          gameId,
          status: 'claimed',
          title: offerTitle,
          code,
          url: location.href,
          message: `Prime Gaming: código resgatado para "${offerTitle}" (${code})`,
        });
        await sendBg({ action: 'closeSenderTab' });
        return;
      }

      const stillHasBtn = document.querySelector('button[data-a-target="buy-box_call-to-action"]');
      if (
        (landedOnSuccessDetails || !stillHasBtn) &&
        (extPlatform === 'AmazonGames' || extPlatform === 'Epic')
      ) {
        await sendBg({
          action: 'reportClaimResult',
          store: 'prime',
          gameId,
          status: 'claimed',
          title: offerTitle,
          url: location.href,
          message: `Prime Gaming: "${offerTitle}" adicionado à biblioteca`,
        });
        await sendBg({ action: 'closeSenderTab' });
        return;
      }
    }

    await sendBg({
      action: 'reportClaimResult',
      store: 'prime',
      gameId,
      status: 'error',
      message: `Prime Gaming: não foi possível confirmar o resgate de "${offerTitle}".`,
    });
    await sendBg({ action: 'closeSenderTab' });
    return;
  }

  // Caso 2: Ofertas internas na página inicial (/claims/home)
  const offerList = await waitForOfferList();
  if (offerList) {
    let anyClicked = false;
    const cards = Array.from(offerList.querySelectorAll('.item-card__action'));
    for (const card of cards) {
      const btn = card.querySelector<HTMLButtonElement>('button[data-a-target="FGWPOffer"]');
      if (!btn) continue;
      const title =
        card.querySelector('.item-card-details__body__primary')?.textContent?.trim() ??
        'Prime Gaming';
      const cardGameId = `prime:internal-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;

      if (isCardCollected(card)) {
        await sendBg({
          action: 'reportClaimResult',
          store: 'prime',
          gameId: cardGameId,
          status: 'owned',
          title,
          message: `Prime Gaming: "${title}" já coletado`,
        });
        continue;
      }

      anyClicked = true;
      realClick(btn);
      const waitEnd = Date.now() + 5_500;
      while (Date.now() < waitEnd && !isCardCollected(card)) {
        await wait(300);
      }
      if (isCardCollected(card)) {
        await sendBg({
          action: 'reportClaimResult',
          store: 'prime',
          gameId: cardGameId,
          status: 'claimed',
          title,
          message: `Prime Gaming: "${title}" resgatado`,
        });
      }
      await wait(randomBetween(600, 1100));
    }

    if (!anyClicked) {
      await sendBg({
        action: 'reportClaimResult',
        store: 'prime',
        gameId,
        status: 'owned',
        message: 'Prime Gaming: ofertas diretas já coletadas',
      });
    }
  }

  await sendBg({ action: 'closeSenderTab' });
}

void (async () => {
  await waitForPageLoad();
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const login = detectPrimeLogin();
    if (login !== 'unknown') {
      void sendBg({ action: 'reportLoginState', store: 'prime', login });
      break;
    }
    await wait(300);
  }
})();

if (!(globalThis as { __fgcPrimeReady?: boolean }).__fgcPrimeReady) {
  (globalThis as { __fgcPrimeReady?: boolean }).__fgcPrimeReady = true;
  chrome.runtime.onMessage.addListener((rawMsg: unknown, sender, sendResponse) => {
    if (!isSelfExtensionSender(sender)) return false;
    const msg = rawMsg as { target?: string; action?: string; gameId?: string } | undefined;
    if (!msg || msg.target !== 'content') return false;
    if (msg.action === 'ping') {
      sendResponse({ pong: true });
      return false;
    }
    if (msg.action === 'primeListOffers') {
      void listPrimeOffers();
      sendResponse({ ok: true });
    } else if (msg.action === 'primeClaimOffer' && msg.gameId) {
      void claimPrimeOffer(msg.gameId);
      sendResponse({ ok: true });
    }
    return false;
  });
}
