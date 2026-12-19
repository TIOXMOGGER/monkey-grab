import { appendActivity, updateState, updateStoreLogin } from '../shared/storage';
import type { LoginStatus } from '../shared/types';
import {
  ALIENWARE_USER_KEYS_URL,
  type AlienwareAssignedKey,
  extractAlienwareArpCost,
} from '../stores/alienware';
import {
  extractKeyFromText,
  findButtonByText,
  handleFirstPartyReadRequest,
  isSelfExtensionSender,
  randomBetween,
  realClick,
  showBanner,
  wait,
  waitForPageLoad,
} from './dom';

function sendBg(message: Record<string, unknown>): Promise<unknown> {
  return chrome.runtime.sendMessage({ target: 'background', ...message }).catch(() => undefined);
}

function isElementVisible(el: HTMLElement | null): boolean {
  if (!el) return false;
  let cur: HTMLElement | null = el;
  while (cur) {
    if (
      cur.hasAttribute('hidden') ||
      cur.classList.contains('d-none') ||
      cur.classList.contains('hidden')
    ) {
      return false;
    }
    const style = window.getComputedStyle(cur);
    if (style.display === 'none' || style.visibility === 'hidden') {
      return false;
    }
    cur = cur.parentElement;
  }
  return el.getClientRects().length > 0;
}

function detectAlienwareLogin(): LoginStatus {
  if (location.pathname === '/login' || location.pathname.startsWith('/login/')) {
    return 'logged_out';
  }

  for (const script of document.querySelectorAll('script:not([src])')) {
    const match = /\buser_is_logged_in\s*=\s*(true|false)\b/.exec(script.textContent ?? '');
    if (match?.[1] === 'true') return 'logged_in';
    if (match?.[1] === 'false') return 'logged_out';
  }

  if (
    document.querySelector(
      'a[href*="/logout"], .um-arp-total, .user-profile__arp, a[href="/account/personalization"]',
    )
  ) {
    return 'logged_in';
  }

  if (
    document.querySelector(
      'a.nav-link-login, a[href="/login"], form[action*="/login"], a[href*="/login?return="]',
    )
  ) {
    return 'logged_out';
  }

  return 'unknown';
}

function readAccountArpAndTier(): { arpBalance: number | null; tier: number | null; info?: string } {
  let tier: number | null = null;
  for (const script of document.querySelectorAll('script:not([src])')) {
    const m = /\barp_tier\s*=\s*(\d+)\b/.exec(script.textContent ?? '');
    if (m?.[1]) {
      tier = Number(m[1]);
      break;
    }
  }

  let arpBalance: number | null = null;
  const arpSelectors = [
    '.um-arp-total',
    '.user-profile__arp',
    '.nav-arp-count',
    '[class*="arp-total"]',
    '[class*="arp-balance"]',
  ];
  for (const sel of arpSelectors) {
    const raw = document.querySelector<HTMLElement>(sel)?.textContent ?? '';
    const digits = raw.replace(/[^0-9]/g, '');
    if (digits) {
      const val = Number(digits);
      if (Number.isFinite(val)) {
        arpBalance = val;
        break;
      }
    }
  }

  const parts: string[] = [];
  if (arpBalance !== null) parts.push(`${arpBalance} ARP`);
  if (tier !== null) parts.push(`Tier ${tier}`);
  return {
    arpBalance,
    tier,
    info: parts.length > 0 ? parts.join(' · ') : undefined,
  };
}

function detectPageArpCost(): number {
  const modalBody = document.querySelector<HTMLElement>('#arp-confirmation-modal .modal-body');
  if (modalBody) {
    const cost = extractAlienwareArpCost(modalBody.textContent ?? '');
    if (cost) return cost;
  }

  for (const span of document.querySelectorAll<HTMLElement>(
    '.giveaway-status-wrapper .text-danger, #giveaway-actions .text-danger, .text-danger',
  )) {
    const cost = extractAlienwareArpCost(span.textContent ?? '');
    if (cost) return cost;
  }
  return 0;
}

function extractNumericGiveawayId(gameId: string): string | null {
  const fromGameId = /^alienware:(\d+)$/.exec(gameId)?.[1];
  if (fromGameId) return fromGameId;
  const fromUrl = /\/ucf\/show\/(\d+)/.exec(location.pathname)?.[1];
  return fromUrl ?? null;
}

async function fetchAssignedKeyFromApi(numericId: string | null): Promise<string | null> {
  if (!numericId) return null;
  try {
    const res = await fetch(ALIENWARE_USER_KEYS_URL, {
      credentials: 'include',
      headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) return null;
    const list = (await res.json()) as AlienwareAssignedKey[];
    if (!Array.isArray(list)) return null;
    for (let i = list.length - 1; i >= 0; i--) {
      const item = list[i];
      if (String(item?.giveaway_id ?? '') === numericId) {
        const val = (item.value ?? '').replace(/\\r|\\n/g, ' ').trim();
        if (val) return val;
      }
    }
  } catch {
    // Ignorar falha de rede transitória
  }
  return null;
}

function extractExplicitAssignedKey(text: string): string | null {
  const labeled = /\b(?:your\s+key|key\s*assigned|key)\s*:\s*([A-Z0-9]{3,}(?:-[A-Z0-9]{2,}){1,6}|[A-Z0-9]{10,32})\b/i.exec(
    text,
  );
  if (labeled?.[1]) return labeled[1].trim();
  return extractKeyFromText(text);
}

function readAssignedKeyOnPage(): string | null {
  const prioritySelectors = [
    '#giveaway-flash-message',
    '#giveaway-key',
    '#user-key',
    '.key-value',
    '.user-key',
    '[data-notify="container"] [data-notify="message"]',
    '[data-notify="container"]',
    '.alert-success',
    'input[readonly]',
  ];

  for (const sel of prioritySelectors) {
    for (const el of document.querySelectorAll<HTMLElement>(sel)) {
      if (!(el instanceof HTMLInputElement) && !isElementVisible(el)) continue;
      const raw = el instanceof HTMLInputElement ? el.value : (el.textContent ?? '');
      const key = extractExplicitAssignedKey(raw);
      if (key) return key;
    }
  }
  return null;
}

function detectUnavailableReason(cleanTitle: string): string | null {
  const noKeysEl = document.querySelector<HTMLElement>('#no-keys-left');
  if (isElementVisible(noKeysEl)) {
    return `Alienware Arena: chaves esgotadas para "${cleanTitle}".`;
  }

  const tierBlockEl = document.querySelector<HTMLElement>('#no-keys-left-until-tier');
  if (isElementVisible(tierBlockEl)) {
    const reqTier = document.querySelector<HTMLElement>('#keys-required-tier')?.textContent?.trim();
    return reqTier
      ? `Alienware Arena: "${cleanTitle}" exige Tier ${reqTier}+ na conta.`
      : `Alienware Arena: "${cleanTitle}" exige Tier ARP superior.`;
  }

  for (const script of document.querySelectorAll('script:not([src])')) {
    const txt = script.textContent ?? '';
    const countryMatch = /\buser_country\s*=\s*['"]([A-Z]{2})['"]/.exec(txt);
    const keysMatch = /\bcountryKeys\s*=\s*(\{[\s\S]*?\});/.exec(txt);
    if (countryMatch?.[1] && keysMatch?.[1]) {
      try {
        const parsed = JSON.parse(keysMatch[1]) as Record<string, Record<string, number> | unknown[]>;
        const countries = Object.keys(parsed);
        const bucket = parsed[countryMatch[1]];
        if (countries.length > 0 && bucket === undefined) {
          return `Alienware Arena: oferta indisponível na sua região (${countryMatch[1]}) para "${cleanTitle}".`;
        }
        if (Array.isArray(bucket) && bucket.length === 0) {
          return `Alienware Arena: sem chaves na sua região (${countryMatch[1]}) para "${cleanTitle}".`;
        }
        if (bucket && typeof bucket === 'object' && !Array.isArray(bucket)) {
          const total = Object.values(bucket).reduce((acc, n) => acc + (Number(n) || 0), 0);
          if (total <= 0) {
            return `Alienware Arena: chaves esgotadas na sua região (${countryMatch[1]}) para "${cleanTitle}".`;
          }
        }
      } catch {
        // Ignora erro de parse
      }
    }
  }

  return null;
}

async function claimAlienwareGame(
  gameId: string,
  manualClaim = false,
  maxArp = 0,
): Promise<void> {
  await waitForPageLoad();
  await wait(randomBetween(500, 900));

  const headingText =
    document.querySelector('h1.giveaway-title, main h1, article h1, .ucf-show h1, h1')?.textContent ??
    document.querySelector('.giveaway-title')?.textContent ??
    document.title;
  const cleanTitle =
    headingText?.split('|')[0]?.replace(/\s+/g, ' ').trim() || 'Alienware Giveaway';

  const login = detectAlienwareLogin();
  const account = readAccountArpAndTier();

  if (login === 'logged_out') {
    await sendBg({
      action: 'reportClaimResult',
      store: 'alienware',
      gameId,
      status: 'signed_out',
      message: 'Alienware Arena: sessão desconectada. Faça login em alienwarearena.com/login.',
    });
    await sendBg({ action: 'closeSenderTab' });
    return;
  }

  if (login === 'logged_in') {
    await sendBg({
      action: 'reportLoginState',
      store: 'alienware',
      login: 'logged_in',
      accountInfo: account.info,
    });
  }

  const numericId = extractNumericGiveawayId(gameId);
  let pageArpCost = detectPageArpCost();

  // 1. Checa em /giveaways/keys se esta chave já foi resgatada na conta
  const existingApiKey = await fetchAssignedKeyFromApi(numericId);
  if (existingApiKey) {
    await sendBg({
      action: 'reportClaimResult',
      store: 'alienware',
      gameId,
      status: 'owned',
      title: cleanTitle,
      code: existingApiKey,
      arpCost: pageArpCost || undefined,
      accountInfo: account.info,
      url: location.href,
      message: `Alienware Arena: chave já atribuída para "${cleanTitle}" (${existingApiKey})`,
    });
    await sendBg({ action: 'closeSenderTab' });
    return;
  }

  // 2. Verifica custo em ARP ANTES de gastar pontos!
  if (pageArpCost > 0) {
    if (account.arpBalance !== null && account.arpBalance < pageArpCost) {
      await sendBg({
        action: 'reportClaimResult',
        store: 'alienware',
        gameId,
        status: 'skipped_arp',
        arpCost: pageArpCost,
        accountInfo: account.info,
        message: `Alienware Arena: "${cleanTitle}" exige ${pageArpCost} ARP (seu saldo atual é ${account.arpBalance} ARP).`,
      });
      await sendBg({ action: 'closeSenderTab' });
      return;
    }

    if (!manualClaim && pageArpCost > maxArp) {
      await sendBg({
        action: 'reportClaimResult',
        store: 'alienware',
        gameId,
        status: 'skipped_arp',
        arpCost: pageArpCost,
        accountInfo: account.info,
        message: `Alienware Arena: "${cleanTitle}" custa ${pageArpCost} ARP (acima do limite automático de ${maxArp} ARP — clique em Resgatar no card para autorizar).`,
      });
      await sendBg({ action: 'closeSenderTab' });
      return;
    }
  }

  // 3. Aguarda até 15s pelo botão #giveaway-get-key (jQuery $keyActions.show() após carregar)
  let getKeyBtn: HTMLElement | null = null;
  const pollDeadline = Date.now() + 15_000;

  while (Date.now() < pollDeadline) {
    const existingDomKey = readAssignedKeyOnPage();
    if (existingDomKey) {
      await sendBg({
        action: 'reportClaimResult',
        store: 'alienware',
        gameId,
        status: 'owned',
        title: cleanTitle,
        code: existingDomKey,
        arpCost: pageArpCost || undefined,
        accountInfo: account.info,
        url: location.href,
        message: `Alienware Arena: chave já atribuída para "${cleanTitle}" (${existingDomKey})`,
      });
      await sendBg({ action: 'closeSenderTab' });
      return;
    }

    const candidate =
      Array.from(
        document.querySelectorAll<HTMLElement>(
          '#giveaway-get-key, a.btn-giveaway-get-key, a.btn-get-key, button.btn-get-key',
        ),
      ).find((el) => isElementVisible(el)) ||
      findButtonByText(document, 'get key', false) ||
      findButtonByText(document, 'claim key', false);

    if (candidate && isElementVisible(candidate)) {
      getKeyBtn = candidate;
      pageArpCost = detectPageArpCost() || pageArpCost;
      break;
    }

    if (detectUnavailableReason(cleanTitle)) {
      break;
    }

    await wait(350);
  }

  if (!getKeyBtn) {
    const unavailableMsg = detectUnavailableReason(cleanTitle);
    await sendBg({
      action: 'reportClaimResult',
      store: 'alienware',
      gameId,
      status: unavailableMsg ? 'unavailable' : 'error',
      arpCost: pageArpCost || undefined,
      accountInfo: account.info,
      message:
        unavailableMsg ?? `Alienware Arena: botão GET KEY indisponível em "${cleanTitle}".`,
    });
    await sendBg({ action: 'closeSenderTab' });
    return;
  }

  // Revalida custo ARP caso o texto .text-danger tenha hidratado junto com #giveaway-get-key
  if (pageArpCost > 0) {
    if (account.arpBalance !== null && account.arpBalance < pageArpCost) {
      await sendBg({
        action: 'reportClaimResult',
        store: 'alienware',
        gameId,
        status: 'skipped_arp',
        arpCost: pageArpCost,
        accountInfo: account.info,
        message: `Alienware Arena: "${cleanTitle}" exige ${pageArpCost} ARP (seu saldo atual é ${account.arpBalance} ARP).`,
      });
      await sendBg({ action: 'closeSenderTab' });
      return;
    }
    if (!manualClaim && pageArpCost > maxArp) {
      await sendBg({
        action: 'reportClaimResult',
        store: 'alienware',
        gameId,
        status: 'skipped_arp',
        arpCost: pageArpCost,
        accountInfo: account.info,
        message: `Alienware Arena: "${cleanTitle}" custa ${pageArpCost} ARP (acima do limite automático de ${maxArp} ARP — clique em Resgatar no card para autorizar).`,
      });
      await sendBg({ action: 'closeSenderTab' });
      return;
    }
  }

  realClick(getKeyBtn);

  // 4. Se abrir o modal "ARP Confirmation" (#arp-confirmation-modal -> #confirm-arp-spend), valida e confirma!
  const modalDeadline = Date.now() + 3_500;
  while (Date.now() < modalDeadline) {
    const confirmArpBtn = document.querySelector<HTMLButtonElement>('#confirm-arp-spend');
    if (confirmArpBtn && isElementVisible(confirmArpBtn)) {
      const modalCost = detectPageArpCost() || pageArpCost;
      pageArpCost = modalCost || pageArpCost;
      if (account.arpBalance !== null && modalCost > account.arpBalance) {
        await sendBg({
          action: 'reportClaimResult',
          store: 'alienware',
          gameId,
          status: 'skipped_arp',
          arpCost: modalCost,
          accountInfo: account.info,
          message: `Alienware Arena: saldo insuficiente para "${cleanTitle}" (${modalCost} ARP exigidos, saldo ${account.arpBalance} ARP).`,
        });
        await sendBg({ action: 'closeSenderTab' });
        return;
      }
      if (!manualClaim && modalCost > maxArp) {
        await sendBg({
          action: 'reportClaimResult',
          store: 'alienware',
          gameId,
          status: 'skipped_arp',
          arpCost: modalCost,
          accountInfo: account.info,
          message: `Alienware Arena: "${cleanTitle}" exige ${modalCost} ARP (clique em Resgatar no card se quiser gastar seus pontos).`,
        });
        await sendBg({ action: 'closeSenderTab' });
        return;
      }
      await wait(randomBetween(250, 500));
      realClick(confirmArpBtn);
      break;
    }
    await wait(250);
  }

  // 5. Aguarda até 45s (ou 3 min em CAPTCHA interativo), consultando /giveaways/keys a cada 3s e mensagens flash na hora
  let removeBanner: (() => void) | null = null;
  let captchaAnnounced = false;
  let waitDeadline = Date.now() + 45_000;
  let lastApiPollAt = 0;

  try {
    while (Date.now() < waitDeadline) {
      const domKey = readAssignedKeyOnPage();
      const now = Date.now();
      let apiKey: string | null = null;
      if (!domKey && now - lastApiPollAt >= 3_000) {
        lastApiPollAt = now;
        apiKey = await fetchAssignedKeyFromApi(numericId);
      }

      const finalKey = domKey ?? apiKey;
      if (finalKey) {
        const refreshedAccount = readAccountArpAndTier();
        await sendBg({
          action: 'reportClaimResult',
          store: 'alienware',
          gameId,
          status: 'claimed',
          title: cleanTitle,
          code: finalKey,
          arpCost: pageArpCost || undefined,
          accountInfo: refreshedAccount.info ?? account.info,
          url: location.href,
          message: `Alienware Arena: chave obtida para "${cleanTitle}" (${finalKey})`,
        });
        await sendBg({ action: 'closeSenderTab' });
        return;
      }

      const flashText = Array.from(
        document.querySelectorAll<HTMLElement>(
          '#giveaway-flash-message, [data-notify="container"], .alert-danger, .toast-body',
        ),
      )
        .filter((el) => isElementVisible(el))
        .map((el) => (el.textContent ?? '').replace(/\s+/g, ' ').trim())
        .join(' ');
      const lowerFlash = flashText.toLowerCase();

      if (lowerFlash && !lowerFlash.includes('loading')) {
        if (
          lowerFlash.includes('not enough arp') ||
          lowerFlash.includes('insufficient arp') ||
          lowerFlash.includes('arp balance')
        ) {
          await sendBg({
            action: 'reportClaimResult',
            store: 'alienware',
            gameId,
            status: 'skipped_arp',
            arpCost: pageArpCost || undefined,
            accountInfo: account.info,
            message: `Alienware Arena: ARP insuficiente para resgatar "${cleanTitle}".`,
          });
          await sendBg({ action: 'closeSenderTab' });
          return;
        }

        if (
          lowerFlash.includes('ran out of keys') ||
          lowerFlash.includes('out of keys') ||
          lowerFlash.includes('no keys left') ||
          lowerFlash.includes('not eligible to receive a key')
        ) {
          await sendBg({
            action: 'reportClaimResult',
            store: 'alienware',
            gameId,
            status: 'unavailable',
            arpCost: pageArpCost || undefined,
            message: `Alienware Arena: sem chaves elegíveis para "${cleanTitle}".`,
          });
          await sendBg({ action: 'closeSenderTab' });
          return;
        }

        if (
          lowerFlash.includes('captcha validation failure') ||
          lowerFlash.includes('recaptcha validation failure')
        ) {
          await sendBg({
            action: 'reportClaimResult',
            store: 'alienware',
            gameId,
            status: 'error',
            arpCost: pageArpCost || undefined,
            message: `Alienware Arena: falha na validação hCaptcha em "${cleanTitle}". Tente novamente em alguns minutos.`,
          });
          await sendBg({ action: 'closeSenderTab' });
          return;
        }
      }

      const captchaVisible = Array.from(
        document.querySelectorAll<HTMLIFrameElement>(
          'iframe[src*="hcaptcha.com"], iframe[src*="recaptcha"], iframe[src*="turnstile"]',
        ),
      ).some((frame) => {
        const r = frame.getBoundingClientRect();
        return r.width > 60 && r.height > 60 && isElementVisible(frame);
      });

      if (captchaVisible && !captchaAnnounced) {
        captchaAnnounced = true;
        waitDeadline = Date.now() + 3 * 60_000;
        removeBanner = showBanner(
          document,
          'Conclua o desafio hCaptcha no Alienware Arena para liberar sua chave.',
        );
        await sendBg({
          action: 'reportClaimResult',
          store: 'alienware',
          gameId,
          status: 'captcha',
          message: `Alienware Arena solicitou verificação humana para "${cleanTitle}".`,
        });
        await sendBg({ action: 'bringTabToFront' });
      }

      await wait(600);
    }

    await sendBg({
      action: 'reportClaimResult',
      store: 'alienware',
      gameId,
      status: 'error',
      arpCost: pageArpCost || undefined,
      message: `Alienware Arena: tempo esgotado (45s) aguardando fila de chave para "${cleanTitle}".`,
    });
  } finally {
    removeBanner?.();
  }

  await sendBg({ action: 'closeSenderTab' });
}

async function runAlienwareDailyQuests(): Promise<void> {
  await waitForPageLoad();
  await wait(randomBetween(1000, 1600));

  const login = detectAlienwareLogin();
  if (login === 'logged_out') {
    await sendBg({ action: 'reportLoginState', store: 'alienware', login: 'logged_out' });
    await sendBg({ action: 'closeSenderTab' });
    return;
  }

  // Aguarda até 10s pelos cards do Control Center
  const widgetDeadline = Date.now() + 10_000;
  while (Date.now() < widgetDeadline) {
    if (
      document.querySelector(
        '.user-profile__card-body, .promotional-calendar__day, a.quest-title, .um-arp-total',
      )
    ) {
      break;
    }
    await wait(350);
  }

  const account = readAccountArpAndTier();
  await sendBg({
    action: 'reportLoginState',
    store: 'alienware',
    login: 'logged_in',
    accountInfo: account.info,
  });

  let claimedCalendarItems = 0;
  let claimedClickQuests = 0;
  let trackedTimeOnSite = false;

  // 1. Coleta itens do calendário promocional/semanal ("GET ITEM" / "CLAIM")
  for (const dayEl of document.querySelectorAll<HTMLElement>('div.promotional-calendar__day')) {
    const actionBtn =
      findButtonByText(dayEl, 'get item', false) ||
      findButtonByText(dayEl, 'claim', false);
    if (actionBtn && isElementVisible(actionBtn) && !(actionBtn as HTMLButtonElement).disabled) {
      realClick(actionBtn);
      claimedCalendarItems += 1;
      await wait(randomBetween(700, 1200));
    }
  }

  // 2. Coleta missões diárias de clique direto (data-award-on-click="true")
  const questLinks = document.querySelectorAll<HTMLAnchorElement>(
    'a.quest-title[data-award-on-click="true"][data-quest-id]',
  );
  for (const questLink of questLinks) {
    const questId = questLink.getAttribute('data-quest-id')?.trim();
    if (!questId) continue;
    try {
      const res = await fetch(`/ajax/user/quest-award/${encodeURIComponent(questId)}`, {
        method: 'GET',
        credentials: 'include',
        headers: { 'X-Requested-With': 'XMLHttpRequest' },
        signal: AbortSignal.timeout(10_000),
      });
      if (res.ok) {
        claimedClickQuests += 1;
      }
    } catch {
      // Ignora falha individual
    }
    await wait(randomBetween(350, 650));
  }

  // 3. Registra presença diária Time-on-Site (/tos/track -> até 5 ARP diários)
  try {
    const tosRes = await fetch('/tos/track', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
      body: JSON.stringify({ url: `${location.origin}/account/personalization` }),
      signal: AbortSignal.timeout(8_000),
    });
    trackedTimeOnSite = tosRes.ok;
  } catch {
    // Opcional
  }

  const finalAccount = readAccountArpAndTier();
  const details: string[] = ['check-in diário/semanal ARP concluído'];
  if (claimedCalendarItems > 0) details.push(`${claimedCalendarItems} item(ns) do calendário`);
  if (claimedClickQuests > 0) details.push(`${claimedClickQuests} missão(ões)`);
  if (trackedTimeOnSite) details.push('tempo no site registrado');
  if (finalAccount.info) details.push(finalAccount.info);

  await updateState((s) => {
    s.lastAwaQuestAt = Date.now();
    updateStoreLogin(s, 'alienware', 'logged_in');
    if (finalAccount.info) {
      s.health.alienware.accountInfo = finalAccount.info;
    }
    appendActivity(
      s,
      'alienware',
      claimedCalendarItems > 0 || claimedClickQuests > 0 ? 'success' : 'info',
      `Alienware Arena: ${details.join(' · ')}.`,
    );
  });

  await sendBg({ action: 'closeSenderTab' });
}

void waitForPageLoad().then(() => {
  const login = detectAlienwareLogin();
  if (login !== 'unknown') {
    const account = readAccountArpAndTier();
    void sendBg({
      action: 'reportLoginState',
      store: 'alienware',
      login,
      accountInfo: account.info,
    });
  }
});

if (!(globalThis as { __fgcAwaReady?: boolean }).__fgcAwaReady) {
  (globalThis as { __fgcAwaReady?: boolean }).__fgcAwaReady = true;
  chrome.runtime.onMessage.addListener((rawMsg: unknown, sender, sendResponse) => {
    if (!isSelfExtensionSender(sender)) return false;
    const msg = rawMsg as
      | {
          target?: string;
          action?: string;
          gameId?: string;
          manualClaim?: boolean;
          maxArp?: number;
          apiUrl?: string;
        }
      | undefined;
    if (!msg || msg.target !== 'content') return false;
    if (msg.action === 'ping') {
      sendResponse({ pong: true });
      return false;
    }
    if (msg.action === 'readFirstPartyText') {
      handleFirstPartyReadRequest(msg.apiUrl, 'alienware').then(sendResponse);
      return true;
    }
    if (msg.action === 'alienwareClaimGame' && msg.gameId) {
      void claimAlienwareGame(
        msg.gameId,
        Boolean(msg.manualClaim),
        typeof msg.maxArp === 'number' ? msg.maxArp : 0,
      );
      sendResponse({ ok: true });
      return false;
    }
    if (msg.action === 'alienwareDailyQuests') {
      void runAlienwareDailyQuests();
      sendResponse({ ok: true });
      return false;
    }
    return false;
  });
}
