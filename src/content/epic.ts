import {
  containsStorePhrase,
  EPIC_MULTI_LABELS,
  matchesStoreLabel,
  normalizeStoreLabel,
} from '../shared/store-labels';
import type { LoginStatus } from '../shared/types';
import { isEpicIosUrl } from '../stores/epic';
import {
  findButtonByText,
  isSelfExtensionSender,
  randomBetween,
  realClick,
  sameOriginFrameDocuments,
  showBanner,
  wait,
  waitForPageLoad,
} from './dom';

const RESUME_KEY = 'fgc_epic_resume_game_id';
const EPIC_BUY_BUTTON_SELECTOR =
  '[data-testid="purchase-cta-button"], button[class*="_sidebarBuyButton_"]';
const LAUNCHER_PROMPT_SELECTOR = [
  '#launcher-onboard-install-prompt-title',
  '#launcher-onboard-rewards-intro-title',
  '#launcher-onboard-install-retry-title',
].join(', ');

function sendBg(message: Record<string, unknown>): Promise<unknown> {
  return chrome.runtime.sendMessage({ target: 'background', ...message }).catch(() => undefined);
}

/**
 * Epic renderiza o cabeçalho no web component <egs-navigation> com atributo
 * isloggedin="true" | "false" após hidratar. Mantém fallback para seletores legados.
 */
function detectEpicLogin(): LoginStatus {
  const navAttr = document.querySelector('egs-navigation')?.getAttribute('isloggedin');
  if (navAttr === 'true') return 'logged_in';
  if (navAttr === 'false') return 'logged_out';

  const signInLink = document.querySelector(
    'a[href*="/id/login"], [data-testid="egs-header-sign-in"]',
  );
  if (signInLink) return 'logged_out';
  const accountMenu = document.querySelector(
    '[data-testid="egs-header-account"], [data-component="AccountDropdown"]',
  );
  if (accountMenu) return 'logged_in';
  return 'unknown';
}

function findEpicBuyButtons(doc: Document): HTMLButtonElement[] {
  return Array.from(doc.querySelectorAll<HTMLButtonElement>(EPIC_BUY_BUTTON_SELECTOR));
}

function findEpicGetButton(doc: Document): HTMLButtonElement | null {
  return (
    findEpicBuyButtons(doc).find(
      (btn) =>
        matchesStoreLabel(EPIC_MULTI_LABELS.get, btn.textContent) &&
        !matchesStoreLabel(EPIC_MULTI_LABELS.buyNow, btn.textContent),
    ) ?? null
  );
}

function countOwnedBuyButtons(doc: Document): number {
  return findEpicBuyButtons(doc).filter((btn) =>
    matchesStoreLabel(EPIC_MULTI_LABELS.owned, btn.textContent),
  ).length;
}

function findMatchingActionButton(
  root: ParentNode,
  labelSet: ReadonlySet<string>,
  forbidPaid = false,
): HTMLElement | null {
  const candidates = Array.from(
    root.querySelectorAll<HTMLElement>('button, [role="button"], input[type="submit"]'),
  );
  for (const el of candidates) {
    if ((el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true') {
      continue;
    }
    const text = el instanceof HTMLInputElement ? el.value : (el.textContent ?? '');
    if (!matchesStoreLabel(labelSet, text)) continue;
    if (forbidPaid && EPIC_MULTI_LABELS.paidDangerPattern.test(normalizeStoreLabel(text))) {
      continue;
    }
    return el;
  }
  return null;
}

function findDeviceNotSupportedContinue(root: Document): HTMLElement | null {
  const dialogs = Array.from(root.querySelectorAll<HTMLElement>('[role="dialog"]'));
  for (const dialog of dialogs) {
    if (containsStorePhrase(EPIC_MULTI_LABELS.deviceNotSupported, dialog.textContent)) {
      const btn = findMatchingActionButton(dialog, EPIC_MULTI_LABELS.continueBtn);
      if (btn) return btn;
    }
  }
  return null;
}

function isCaptchaPresent(doc: Document): boolean {
  const frames = Array.from(
    doc.querySelectorAll<HTMLIFrameElement>(
      'iframe[src*="hcaptcha.com"], iframe[src*="arkoselabs"], iframe[src*="funcaptcha"], iframe[src*="recaptcha"]',
    ),
  );
  return frames.some((frame) => {
    const rect = frame.getBoundingClientRect();
    const view = frame.ownerDocument.defaultView;
    const isHidden = view?.getComputedStyle(frame).visibility === 'hidden';
    return rect.width > 0 && rect.height > 0 && !isHidden;
  });
}

function isCloudflareCheck(doc: Document): boolean {
  return (
    /^just a moment/i.test(doc.title.trim()) ||
    doc.querySelector('.cf_challenge_container, #challenge-form, #challenge-running') !== null
  );
}

function isRegionUnavailable(doc: Document): boolean {
  const gate = doc.querySelector<HTMLElement>('section[data-testid="content-gate"]');
  if (gate) {
    const gateText = `${gate.getAttribute('aria-label') ?? ''} ${gate.textContent ?? ''}`;
    if (containsStorePhrase(EPIC_MULTI_LABELS.regionGatePhrases, gateText)) return true;
  }
  return containsStorePhrase(EPIC_MULTI_LABELS.regionGatePhrases, doc.body?.innerText);
}

function isUserGate(doc: Document): boolean {
  if (isCloudflareCheck(doc)) return true;
  const gate = doc.querySelector<HTMLElement>('section[data-testid="content-gate"]');
  if (gate && !isRegionUnavailable(doc)) return true;
  return containsStorePhrase(EPIC_MULTI_LABELS.ageGatePhrases, doc.body?.innerText);
}

function isPurchaseComplete(doc: Document, roots: Document[], ownedBefore: number): boolean {
  if (countOwnedBuyButtons(doc) > ownedBefore) return true;
  if (roots.some((r) => r.querySelector(LAUNCHER_PROMPT_SELECTOR) !== null)) return true;
  if (roots.some((r) => containsStorePhrase(EPIC_MULTI_LABELS.donePhrases, r.body?.innerText))) {
    return true;
  }
  return false;
}

let isRunning = false;

async function claimEpicGame(gameId: string): Promise<void> {
  if (isRunning) return;
  isRunning = true;

  let removeBanner: (() => void) | null = null;

  try {
    await waitForPageLoad();
    await wait(randomBetween(350, 750));

    let getBtn: HTMLButtonElement | null = null;
    const hydrationDeadline = Date.now() + 40_000;

    while (Date.now() < hydrationDeadline) {
      if (isCloudflareCheck(document)) {
        try {
          sessionStorage.setItem(RESUME_KEY, gameId);
        } catch {
          // ignorar
        }
        removeBanner = showBanner(
          document,
          'Resolva a verificação de segurança (Cloudflare) na página da Epic para continuar.',
        );
        await sendBg({
          action: 'reportClaimResult',
          store: 'epic',
          gameId,
          status: 'captcha',
          message: 'Epic: verificação de segurança (Cloudflare) aguardando você.',
        });
        await sendBg({ action: 'bringTabToFront' });

        const cfDeadline = Date.now() + 10 * 60_000;
        while (Date.now() < cfDeadline && isCloudflareCheck(document)) {
          await wait(1000);
        }
        removeBanner?.();
        removeBanner = null;
      }

      const login = detectEpicLogin();
      if (login === 'logged_out') {
        await sendBg({ action: 'reportClaimResult', store: 'epic', gameId, status: 'signed_out' });
        await sendBg({ action: 'closeSenderTab' });
        return;
      }
      if (login === 'logged_in') {
        void sendBg({ action: 'reportLoginState', store: 'epic', login: 'logged_in' });
      }

      if (isRegionUnavailable(document)) {
        await sendBg({
          action: 'reportClaimResult',
          store: 'epic',
          gameId,
          status: 'unavailable',
          message: 'Epic: jogo indisponível nesta região ou plataforma.',
        });
        await sendBg({ action: 'closeSenderTab' });
        return;
      }

      if (document.querySelector('[data-testid="content-gate-loading"]')) {
        await wait(400);
        continue;
      }

      if (isUserGate(document)) {
        removeBanner = showBanner(
          document,
          'Resolva a verificação de idade ou PIN na página da Epic para continuar.',
        );
        await sendBg({
          action: 'reportClaimResult',
          store: 'epic',
          gameId,
          status: 'captcha',
          message: 'Epic pediu verificação de idade ou PIN.',
        });
        await sendBg({ action: 'bringTabToFront' });

        const gateDeadline = Date.now() + 10 * 60_000;
        while (Date.now() < gateDeadline && isUserGate(document)) {
          await wait(1000);
        }
        removeBanner?.();
        removeBanner = null;
      }

      getBtn = findEpicGetButton(document);
      if (getBtn && !getBtn.disabled) break;

      const allBuyButtons = findEpicBuyButtons(document);
      const isLoadingBuy = allBuyButtons.some((b) =>
        matchesStoreLabel(EPIC_MULTI_LABELS.loading, b.textContent),
      );
      if (!isLoadingBuy && countOwnedBuyButtons(document) > 0 && !getBtn) {
        await sendBg({
          action: 'reportClaimResult',
          store: 'epic',
          gameId,
          status: 'owned',
          message: 'Epic: jogo já está na biblioteca.',
        });
        await sendBg({ action: 'closeSenderTab' });
        return;
      }

      await wait(400);
    }

    if (!getBtn || getBtn.disabled) {
      if (isEpicIosUrl(location.href)) {
        await sendBg({
          action: 'reportClaimResult',
          store: 'epic',
          gameId,
          status: 'unavailable',
          message: 'Epic: oferta iOS disponível apenas para contas da União Europeia.',
        });
      } else {
        await sendBg({
          action: 'reportClaimResult',
          store: 'epic',
          gameId,
          status: 'error',
          message: 'Epic: botão "Get" não encontrado na página.',
        });
      }
      await sendBg({ action: 'closeSenderTab' });
      return;
    }

    const ownedBefore = countOwnedBuyButtons(document);
    realClick(getBtn);

    const clickedLabels = new Set<string>();
    let checkoutDeadline = Date.now() + 75_000;
    let captchaAnnounced = false;

    while (Date.now() < checkoutDeadline) {
      const roots = [...sameOriginFrameDocuments(document), document];

      if (isPurchaseComplete(document, roots, ownedBefore)) {
        try {
          sessionStorage.removeItem(RESUME_KEY);
        } catch {
          // ignorar
        }
        await sendBg({
          action: 'reportClaimResult',
          store: 'epic',
          gameId,
          status: 'claimed',
          message: `Epic: "${document.title.split('|')[0].trim()}" resgatado`,
        });
        await sendBg({ action: 'closeSenderTab' });
        return;
      }

      if (roots.some((r) => isCaptchaPresent(r))) {
        if (!captchaAnnounced) {
          captchaAnnounced = true;
          checkoutDeadline = Date.now() + 10 * 60_000;
          removeBanner = showBanner(document, 'Resolva o CAPTCHA da Epic para concluir o resgate.');
          await sendBg({
            action: 'reportClaimResult',
            store: 'epic',
            gameId,
            status: 'captcha',
            message: 'CAPTCHA detectado no checkout da Epic.',
          });
          await sendBg({ action: 'bringTabToFront' });
        }
        await wait(1000);
        continue;
      }

      if (captchaAnnounced) {
        captchaAnnounced = false;
        removeBanner?.();
        removeBanner = null;
        clickedLabels.clear();
        await wait(2500);
        continue;
      }

      let clickedSomething = false;
      for (const root of roots) {
        const cont = findDeviceNotSupportedContinue(root);
        if (cont) {
          await wait(randomBetween(200, 400));
          realClick(cont);
          clickedSomething = true;
          break;
        }
      }
      if (clickedSomething) {
        await wait(500);
        continue;
      }

      const checkoutGroups: Array<{ key: string; set: ReadonlySet<string>; forbidPaid: boolean }> = [
        { key: 'consent', set: EPIC_MULTI_LABELS.consentBtn, forbidPaid: false },
        { key: 'freeOrder', set: EPIC_MULTI_LABELS.freeCheckoutBtn, forbidPaid: true },
      ];
      for (const group of checkoutGroups) {
        if (clickedLabels.has(group.key)) continue;
        for (const root of roots) {
          // Bloqueia qualquer clique caso o checkout mostre valor pago diferente de zero
          if (
            group.forbidPaid &&
            EPIC_MULTI_LABELS.paidDangerPattern.test(normalizeStoreLabel(root.body?.innerText ?? ''))
          ) {
            continue;
          }
          const btn = findMatchingActionButton(root, group.set, group.forbidPaid);
          if (btn) {
            clickedLabels.add(group.key);
            await wait(randomBetween(250, 450));
            realClick(btn);
            checkoutDeadline = Math.max(checkoutDeadline, Date.now() + 30_000);
            clickedSomething = true;
            break;
          }
        }
        if (clickedSomething) break;
      }

      await wait(clickedSomething ? 900 : 300);
    }

    await sendBg({
      action: 'reportClaimResult',
      store: 'epic',
      gameId,
      status: 'error',
      message: 'Epic: tempo esgotado no checkout.',
    });
    await sendBg({ action: 'closeSenderTab' });
  } finally {
    removeBanner?.();
    isRunning = false;
  }
}

// Poll curto para aguardar a hidratação do web component <egs-navigation>
void (async () => {
  await waitForPageLoad();
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const login = detectEpicLogin();
    if (login !== 'unknown') {
      void sendBg({ action: 'reportLoginState', store: 'epic', login });
      break;
    }
    await wait(300);
  }
})();

try {
  const resumeId = sessionStorage.getItem(RESUME_KEY);
  if (resumeId) {
    sessionStorage.removeItem(RESUME_KEY);
    void claimEpicGame(resumeId);
  }
} catch {
  // ignorar
}

if (!(globalThis as { __fgcEpicReady?: boolean }).__fgcEpicReady) {
  (globalThis as { __fgcEpicReady?: boolean }).__fgcEpicReady = true;
  chrome.runtime.onMessage.addListener((rawMsg: unknown, sender, sendResponse) => {
    if (!isSelfExtensionSender(sender)) return false;
    const msg = rawMsg as { target?: string; action?: string; gameId?: string } | undefined;
    if (!msg || msg.target !== 'content') return false;
    if (msg.action === 'ping') {
      sendResponse({ pong: true });
      return false;
    }
    if (msg.action === 'epicClaimGame' && msg.gameId) {
      void claimEpicGame(msg.gameId);
      sendResponse({ ok: true });
    }
    return false;
  });
}
