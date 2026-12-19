import { isGameAllowedByGenres } from './shared/genres';
import {
  buildClaimNotificationTarget,
  buildNewOffersNotificationTarget,
  sanitizeNotificationTarget,
} from './shared/notifications';
import { hasStoreHostPermission } from './shared/permissions';
import {
  isAuthorizedContentSender,
  isPrivilegedUiSender,
  redactKeysInText,
  sanitizeStoreExternalUrl,
} from './shared/security';
import {
  appendActivity,
  isCheckDue,
  isGameBlockedByKeywords,
  isRetryCoolingDown,
  loadState,
  saveCapturedKey,
  updateState,
  updateStoreLogin,
} from './shared/storage';
import type {
  FreeGame,
  KeyPlatformKind,
  NotificationTarget,
  RuntimeMessage,
  SavedKey,
  StoreId,
} from './shared/types';
import {
  ALIENWARE_CONTROL_CENTER_URL,
  ALIENWARE_ESI_GIVEAWAY_URL,
  ALIENWARE_LOGIN_URL,
  fetchAlienwareGiveaways,
  parseAlienwareEsiPayload,
} from './stores/alienware';
import {
  AMD_PROMOTIONS_JSON_URL,
  AMD_PROMOTIONS_PAGE_URL,
  fetchAmdGamingPromotions,
  parseAmdPromotionsPayload,
} from './stores/amdgaming';
import {
  deduplicateGames,
  fetchEpicFreeGames,
  fetchEpicFreeSales,
  fetchEpicMobileGames,
} from './stores/epic';
import {
  fetchGogGiveawayDirect,
  GOG_HOMEPAGE_URL,
  GOG_REDEEM_URL,
} from './stores/gog';
import {
  fetchIndieGalaFreebies,
  fetchIndieGalaLibraryGifts,
  INDIEGALA_FREEBIES_URL,
  INDIEGALA_WHEEL_URL,
  isSteamKeyWheelPrize,
  parseIndieGalaFreebies,
} from './stores/indiegala';
import {
  detectPrimeExternalPlatform,
  fetchPrimeOffersDirect,
  PRIME_CLAIMS_URL,
} from './stores/prime';
import {
  buildSteamKeyActivationUrl,
  fetchSteamFreeGames,
  meetsSteamReviewThreshold,
} from './stores/steam';

const STORE_DISPLAY_NAMES: Record<StoreId, string> = {
  epic: 'Epic Games',
  steam: 'Steam',
  gog: 'GOG',
  indiegala: 'IndieGala',
  prime: 'Prime Gaming',
  alienware: 'Alienware Arena',
  amdgaming: 'AMD Gaming',
};

const ALARM_NAME = 'fgc_periodic_check';
const KEEP_ALIVE_MS = 3_000;
let activeCheckPromise: Promise<void> | null = null;
let lastWheelPrizeLabel: string | null = null;

void loadState().then((s) => {
  if (s.isChecking && !activeCheckPromise) {
    void updateState((draft) => {
      draft.isChecking = false;
    });
  }
});

const pendingTabResolvers = new Map<number, () => void>();

function notifyTabDone(tabId: number | undefined): void {
  if (tabId === undefined) return;
  const resolve = pendingTabResolvers.get(tabId);
  if (resolve) {
    pendingTabResolvers.delete(tabId);
    resolve();
  }
}

const NOTIF_TARGETS_STORAGE_KEY = 'fgc_notif_targets_v1';
const MAX_SAVED_NOTIF_TARGETS = 40;

interface StoredNotificationEntry {
  target: NotificationTarget;
  createdAt: number;
}

async function persistNotificationTarget(
  notifId: string,
  target: NotificationTarget | undefined,
): Promise<void> {
  try {
    const cleanTarget = sanitizeNotificationTarget(target);
    const raw = await chrome.storage.local.get(NOTIF_TARGETS_STORAGE_KEY);
    const current =
      raw[NOTIF_TARGETS_STORAGE_KEY] && typeof raw[NOTIF_TARGETS_STORAGE_KEY] === 'object'
        ? (raw[NOTIF_TARGETS_STORAGE_KEY] as Record<string, StoredNotificationEntry>)
        : {};
    const next: Record<string, StoredNotificationEntry> = {
      ...current,
      [notifId]: { target: cleanTarget, createdAt: Date.now() },
    };
    const entries = Object.entries(next);
    if (entries.length > MAX_SAVED_NOTIF_TARGETS) {
      entries
        .sort((a, b) => (a[1]?.createdAt ?? 0) - (b[1]?.createdAt ?? 0))
        .slice(0, entries.length - MAX_SAVED_NOTIF_TARGETS)
        .forEach(([oldId]) => {
          delete next[oldId];
        });
    }
    await chrome.storage.local.set({ [NOTIF_TARGETS_STORAGE_KEY]: next });
  } catch {
    // Ignorar falha de gravação auxiliar
  }
}

async function readNotificationTarget(notifId: string): Promise<NotificationTarget> {
  try {
    const raw = await chrome.storage.local.get(NOTIF_TARGETS_STORAGE_KEY);
    const current = raw[NOTIF_TARGETS_STORAGE_KEY] as
      | Record<string, StoredNotificationEntry>
      | undefined;
    return sanitizeNotificationTarget(current?.[notifId]?.target);
  } catch {
    return { kind: 'extension_view', tab: 'games' };
  }
}

async function removeNotificationTarget(notifId: string): Promise<void> {
  try {
    const raw = await chrome.storage.local.get(NOTIF_TARGETS_STORAGE_KEY);
    const current = raw[NOTIF_TARGETS_STORAGE_KEY] as
      | Record<string, StoredNotificationEntry>
      | undefined;
    if (!current || !(notifId in current)) return;
    const next = { ...current };
    delete next[notifId];
    await chrome.storage.local.set({ [NOTIF_TARGETS_STORAGE_KEY]: next });
  } catch {
    // Ignorar
  }
}

async function focusTabAndWindow(tab: chrome.tabs.Tab | undefined): Promise<void> {
  if (!tab) return;
  if (tab.id !== undefined) {
    await chrome.tabs.update(tab.id, { active: true }).catch(() => undefined);
  }
  if (tab.windowId !== undefined) {
    await chrome.windows?.update?.(tab.windowId, { focused: true }).catch(() => undefined);
  }
}

async function openExtensionTargetView(
  target: Extract<NotificationTarget, { kind: 'extension_view' }>,
): Promise<void> {
  const base = chrome.runtime.getURL('popup/popup.html');
  const params = new URLSearchParams({
    mode: 'tab',
    tab: target.tab,
  });
  if (target.store) {
    params.set('store', target.store);
  }
  if (target.highlightId) {
    params.set('highlight', target.highlightId);
  }
  params.set('nav', String(Date.now()));
  const targetUrl = `${base}?${params.toString()}`;

  const allTabs = await chrome.tabs.query({}).catch(() => [] as chrome.tabs.Tab[]);
  const existing = allTabs.find(
    (t) => typeof t.url === 'string' && t.url.startsWith(base) && t.id !== undefined,
  );

  if (existing && existing.id !== undefined) {
    const updated = await chrome.tabs
      .update(existing.id, { url: targetUrl, active: true })
      .catch(() => existing);
    await focusTabAndWindow(updated ?? existing);
    return;
  }

  const created = await chrome.tabs.create({ url: targetUrl, active: true });
  await focusTabAndWindow(created);
}

async function handleNotificationClick(notificationId: string): Promise<void> {
  await chrome.notifications?.clear?.(notificationId).catch(() => undefined);
  const target = await readNotificationTarget(notificationId);
  await removeNotificationTarget(notificationId);

  if (target.kind === 'external_url') {
    if (typeof target.tabId === 'number') {
      const openTab = await chrome.tabs.get(target.tabId).catch(() => null);
      if (openTab && openTab.id !== undefined) {
        await focusTabAndWindow(openTab);
        return;
      }
    }

    const safeUrl = sanitizeStoreExternalUrl(target.url, target.store, '');
    if (safeUrl) {
      const allTabs = await chrome.tabs.query({}).catch(() => [] as chrome.tabs.Tab[]);
      const existingSameUrl = allTabs.find((t) => t.url === safeUrl && t.id !== undefined);
      if (existingSameUrl) {
        await focusTabAndWindow(existingSameUrl);
        return;
      }
      const created = await chrome.tabs.create({ url: safeUrl, active: true });
      await focusTabAndWindow(created);
      return;
    }

    await openExtensionTargetView({
      kind: 'extension_view',
      tab: 'games',
      store: target.store ?? 'all',
    });
    return;
  }

  await openExtensionTargetView(target);
}

async function sendSystemNotification(
  title: string,
  message: string,
  target?: NotificationTarget,
): Promise<string | null> {
  try {
    const state = await loadState();
    if (!state.settings.notifications) return null;
    const notifId = `fgc-notif-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    await persistNotificationTarget(notifId, target);
    if (!chrome.notifications?.create) return notifId;
    await chrome.notifications.create(notifId, {
      type: 'basic',
      iconUrl: chrome.runtime.getURL('icons/icon128.png'),
      title,
      message: redactKeysInText(message),
    });
    return notifId;
  } catch {
    // Ignorar caso o sistema operacional bloqueie notificações
    return null;
  }
}

async function syncBadge(): Promise<void> {
  const state = await loadState();
  const availableCount = state.games.filter((g) => g.status === 'available').length;
  const anyNeedsAction = (Object.keys(state.settings.stores) as StoreId[]).some(
    (store) => state.settings.stores[store] && Boolean(state.health[store]?.needsAction),
  );

  const badgeText =
    availableCount > 0 ? String(availableCount) : anyNeedsAction ? '!' : '';

  await chrome.action.setBadgeText({ text: badgeText });
  if (badgeText) {
    await chrome.action.setBadgeBackgroundColor({ color: '#18181b' });
    if (typeof chrome.action.setBadgeTextColor === 'function') {
      await chrome.action.setBadgeTextColor({ color: '#f4f4f6' }).catch(() => undefined);
    }
  }
}

function isRealTabReady(tab: chrome.tabs.Tab | undefined): boolean {
  if (!tab || tab.status !== 'complete') return false;
  const url = tab.url ?? '';
  return Boolean(url) && /^https?:/i.test(url);
}

/**
 * No Firefox, chrome.tabs.create({ url, active: false }) nasce em "about:blank" com status === "complete"
 * antes de iniciar a navegação real. Aguardamos até que a URL saia de "about:*" e alcance "complete".
 */
function waitForTabToLoad(tabId: number, timeoutMs = 35_000): Promise<void> {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    let settled = false;
    let pingInFlight = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      chrome.tabs.onUpdated.removeListener(onUpdated);
      clearInterval(poller);
      clearTimeout(timer);
      resolve();
    };

    const checkTab = () => {
      chrome.tabs
        .get(tabId)
        .then((tab) => {
          if (isRealTabReady(tab)) {
            finish();
            return;
          }
          // Se a página já navegou e passou 8s carregando sub-recursos pesados (ex.: 60 capas na IndieGala),
          // verifica se o content script (document_end) já está ativo e pronto para operar.
          const url = tab?.url ?? '';
          if (url && /^https?:/i.test(url) && Date.now() - startedAt >= 8_000 && !pingInFlight) {
            pingInFlight = true;
            Promise.race([
              chrome.tabs.sendMessage(tabId, { target: 'content', action: 'ping' }, { frameId: 0 }),
              new Promise<null>((r) => setTimeout(() => r(null), 800)),
            ])
              .then((resp) => {
                if (resp && typeof resp === 'object' && (resp as { pong?: boolean }).pong) {
                  finish();
                }
              })
              .catch(() => undefined)
              .finally(() => {
                pingInFlight = false;
              });
          }
        })
        .catch(() => finish());
    };

    const onUpdated = (updatedId: number, info: { status?: string }) => {
      if (updatedId === tabId && info.status === 'complete') {
        checkTab();
      }
    };

    const timer = setTimeout(finish, timeoutMs);
    const poller = setInterval(checkTab, 250);
    chrome.tabs.onUpdated.addListener(onUpdated);
  });
}

async function pauseWithKeepAlive(ms: number): Promise<void> {
  let remaining = ms;
  while (remaining > 0) {
    await chrome.storage.local.get(null).catch(() => undefined);
    const step = Math.min(KEEP_ALIVE_MS, remaining);
    await new Promise((r) => setTimeout(r, step));
    remaining -= step;
  }
}

async function sendMessageWithRetry(
  tabId: number,
  message: RuntimeMessage,
  fallbackScriptFile?: string,
): Promise<void> {
  for (let attempt = 0; attempt < 20; attempt++) {
    if (attempt === 4 && fallbackScriptFile) {
      await Promise.race([
        chrome.scripting.executeScript({
          target: { tabId },
          files: [fallbackScriptFile],
          injectImmediately: true,
        }),
        new Promise((r) => setTimeout(r, 2_000)),
      ]).catch(() => undefined);
    }
    try {
      await Promise.race([
        chrome.tabs.sendMessage(tabId, message, { frameId: 0 }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('sendMessage timeout')), 2_500)),
      ]);
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 400));
    }
  }
  throw new Error('Content script não respondeu a tempo');
}

async function fetchTextViaFirstPartyTab(
  pageUrl: string,
  apiUrl?: string,
): Promise<string> {
  const safePageUrl = sanitizeStoreExternalUrl(pageUrl);
  if (!safePageUrl) {
    throw new Error('URL bloqueada pela política de segurança');
  }
  const safeApiUrl = apiUrl ? sanitizeStoreExternalUrl(apiUrl) : undefined;
  if (apiUrl && !safeApiUrl) {
    throw new Error('Endpoint de API bloqueado pela política de segurança');
  }

  const tab = await chrome.tabs.create({ url: safePageUrl, active: false });
  if (tab.id === undefined) {
    throw new Error('Não foi possível abrir aba auxiliar');
  }
  const tabId = tab.id;
  try {
    await waitForTabToLoad(tabId, 30_000);
    const scriptFile = inferContentScriptForUrl(safePageUrl);
    for (let attempt = 0; attempt < 15; attempt++) {
      if (attempt === 3 && scriptFile) {
        await Promise.race([
          chrome.scripting.executeScript({
            target: { tabId },
            files: [scriptFile],
            injectImmediately: true,
          }),
          new Promise((r) => setTimeout(r, 2_000)),
        ]).catch(() => undefined);
      }
      try {
        const res = (await Promise.race([
          chrome.tabs.sendMessage(
            tabId,
            { target: 'content', action: 'readFirstPartyText', apiUrl: safeApiUrl },
            { frameId: 0 },
          ),
          new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 15_000)),
        ])) as { ok?: boolean; text?: string; error?: string } | undefined;
        if (res?.ok && typeof res.text === 'string' && res.text) {
          return res.text;
        }
        if (res && !res.ok) {
          throw new Error(res.error ?? 'Falha na leitura first-party');
        }
      } catch (err) {
        if (attempt === 14) {
          throw err;
        }
        await new Promise((r) => setTimeout(r, 400));
      }
    }
    throw new Error('Conteúdo vazio na aba auxiliar');
  } finally {
    await chrome.tabs.remove(tabId).catch(() => undefined);
  }
}

async function markStoreMissingPermission(store: StoreId): Promise<void> {
  await updateState((s) => {
    s.health[store].lastError = undefined;
    s.health[store].needsAction = true;
    s.health[store].actionMessage = 'Permissão pendente no navegador — clique em Autorizar.';
    s.health[store].updatedAt = Date.now();
    appendActivity(
      s,
      store,
      'warn',
      `${STORE_DISPLAY_NAMES[store]}: aguardando autorização de acesso ao site no Firefox`,
    );
  });
}

function inferContentScriptForUrl(url: string): string | undefined {
  if (url.includes('epicgames.com')) return '/content/epic.js';
  if (url.includes('steampowered.com')) return '/content/steam.js';
  if (url.includes('gog.com')) return '/content/gog.js';
  if (url.includes('indiegala.com')) return '/content/indiegala.js';
  if (url.includes('amazon.')) return '/content/prime.js';
  if (url.includes('alienwarearena.com')) return '/content/alienware.js';
  if (url.includes('amdgaming.')) return '/content/amdgaming.js';
  return undefined;
}

async function openClaimTabAndWait(
  url: string,
  message: RuntimeMessage,
  timeoutMs = 12 * 60_000,
): Promise<void> {
  const safeUrl = sanitizeStoreExternalUrl(url);
  if (!safeUrl) return;
  const tab = await chrome.tabs.create({ url: safeUrl, active: false });
  if (tab.id === undefined) return;
  const tabId = tab.id;

  let isDone = false;
  const donePromise = new Promise<void>((resolve) => {
    const finish = () => {
      if (isDone) return;
      isDone = true;
      chrome.tabs.onRemoved.removeListener(onRemoved);
      clearTimeout(timer);
      pendingTabResolvers.delete(tabId);
      resolve();
    };

    const timer = setTimeout(finish, timeoutMs);
    pendingTabResolvers.set(tabId, finish);

    const onRemoved = (removedId: number) => {
      if (removedId === tabId) finish();
    };
    chrome.tabs.onRemoved.addListener(onRemoved);
  });

  const keepAliveLoop = (async () => {
    while (!isDone) {
      await new Promise((r) => setTimeout(r, KEEP_ALIVE_MS));
      if (isDone) break;
      try {
        await chrome.tabs.get(tabId);
      } catch {
        notifyTabDone(tabId);
        break;
      }
    }
  })();

  await waitForTabToLoad(tabId, 45_000);
  try {
    await sendMessageWithRetry(tabId, message, inferContentScriptForUrl(safeUrl));
  } catch {
    notifyTabDone(tabId);
    await chrome.tabs.remove(tabId).catch(() => undefined);
  }

  await Promise.all([donePromise, keepAliveLoop]);
}

async function claimGameInTab(
  game: FreeGame,
  options: { manualClaim?: boolean; maxArp?: number } = {},
): Promise<void> {
  if (game.store === 'epic') {
    await openClaimTabAndWait(game.url, {
      target: 'content',
      action: 'epicClaimGame',
      gameId: game.id,
    });
  } else if (game.store === 'steam') {
    await openClaimTabAndWait(
      game.url,
      {
        target: 'content',
        action: 'steamClaimGame',
        gameId: game.id,
      },
      75_000,
    );
  } else if (game.store === 'gog') {
    await openClaimTabAndWait(
      GOG_HOMEPAGE_URL,
      {
        target: 'content',
        action: 'gogCheckAndClaim',
        autoClaim: true,
      },
      65_000,
    );
  } else if (game.store === 'indiegala') {
    await openClaimTabAndWait(
      game.url,
      {
        target: 'content',
        action: 'indiegalaClaimGame',
        gameId: game.id,
      },
      60_000,
    );
  } else if (game.store === 'prime') {
    await openClaimTabAndWait(
      game.url || PRIME_CLAIMS_URL,
      {
        target: 'content',
        action: 'primeClaimOffer',
        gameId: game.id,
      },
      90_000,
    );
  } else if (game.store === 'alienware') {
    await openClaimTabAndWait(
      game.url,
      {
        target: 'content',
        action: 'alienwareClaimGame',
        gameId: game.id,
        manualClaim: options.manualClaim,
        maxArp: options.maxArp,
      },
      4 * 60_000,
    );
  } else if (game.store === 'amdgaming') {
    await openClaimTabAndWait(
      game.url || AMD_PROMOTIONS_PAGE_URL,
      {
        target: 'content',
        action: 'amdClaimPromotion',
        gameId: game.id,
        giveawayUUID: game.meta,
      },
      4 * 60_000,
    );
  }
}

async function redeemKeyInTab(
  key: SavedKey,
  targetPlatform?: 'steam' | 'gog',
): Promise<void> {
  const platform = targetPlatform ?? (key.kind === 'gog' ? 'gog' : 'steam');
  if (platform === 'steam') {
    await openClaimTabAndWait(
      buildSteamKeyActivationUrl(key.code),
      {
        target: 'content',
        action: 'steamActivateKey',
        keyId: key.id,
        code: key.code,
        title: key.title,
      },
      50_000,
    );
  } else {
    await openClaimTabAndWait(
      GOG_REDEEM_URL,
      {
        target: 'content',
        action: 'gogRedeemKey',
        keyId: key.id,
        code: key.code,
        title: key.title,
      },
      50_000,
    );
  }
}

async function autoRedeemEligibleKeys(): Promise<void> {
  const state = await loadState();
  if (!state.settings.autoRedeemKeys) return;

  const candidates = state.savedKeys.filter(
    (k) => !k.redeemed && !k.note && (k.kind === 'steam' || k.kind === 'gog'),
  );

  for (const key of candidates) {
    const latest = await loadState();
    const targetStore: StoreId = key.kind === 'gog' ? 'gog' : 'steam';
    if (latest.health[targetStore].login === 'logged_out') continue;

    await redeemKeyInTab(key, targetStore);
    await pauseWithKeepAlive(2_500);
  }
}

function isSameCalendarDay(tsA: number | null, tsB: number): boolean {
  if (!tsA) return false;
  return new Date(tsA).toDateString() === new Date(tsB).toDateString();
}

async function spinWheelAndCollectGiftKey(): Promise<void> {
  const beforeGifts = await fetchIndieGalaLibraryGifts().catch(() => null);
  const beforeUrls = new Set((beforeGifts ?? []).map((g) => g.url));
  lastWheelPrizeLabel = null;

  await openClaimTabAndWait(
    INDIEGALA_WHEEL_URL,
    { target: 'content', action: 'indiegalaSpinWheel' },
    45_000,
  );

  if (!lastWheelPrizeLabel || !isSteamKeyWheelPrize(lastWheelPrizeLabel)) {
    return;
  }

  const afterGifts = await fetchIndieGalaLibraryGifts().catch(() => null);
  if (!afterGifts || afterGifts.length === 0) return;

  const newGifts =
    beforeGifts !== null
      ? afterGifts.filter((g) => !beforeUrls.has(g.url))
      : [afterGifts[0]];

  for (const gift of newGifts) {
    await openClaimTabAndWait(
      gift.url,
      {
        target: 'content',
        action: 'indiegalaRevealGiftKey',
        password: gift.password,
      },
      45_000,
    );
  }
}

async function runCheck(forceClaim = false): Promise<void> {
  if (activeCheckPromise) {
    return activeCheckPromise;
  }

  activeCheckPromise = (async () => {
    await updateState((s) => {
      s.isChecking = true;
      appendActivity(s, 'system', 'info', 'Iniciando varredura em todas as lojas ativas');
    });

    try {
      const state = await loadState();
      const shouldClaim = forceClaim || state.settings.autoClaim;
      const collectedGames: FreeGame[] = [];
      const failedStores = new Set<StoreId>();
      let primeFallbackTabNeeded = false;

      // 1. Epic Games (JSON oficial + promoções -100% + mobile opcional)
      if (state.settings.stores.epic) {
        try {
          let epicGames = await fetchEpicFreeGames(state.claimedIds, state.unavailableIds);
          if (state.settings.epicSales100) {
            const sales = await fetchEpicFreeSales(state.claimedIds, state.unavailableIds).catch(
              () => [],
            );
            epicGames.push(...sales);
          }
          if (state.settings.epicAndroid) {
            const androidGames = await fetchEpicMobileGames(
              'android',
              state.claimedIds,
              state.unavailableIds,
            ).catch(() => []);
            epicGames.push(...androidGames);
          }
          if (state.settings.epicIos) {
            const iosGames = await fetchEpicMobileGames(
              'ios',
              state.claimedIds,
              state.unavailableIds,
            ).catch(() => []);
            epicGames.push(...iosGames);
          }
          epicGames = deduplicateGames(epicGames);
          collectedGames.push(...epicGames);
          const avail = epicGames.filter((g) => g.status === 'available').length;
          await updateState((s) => {
            s.health.epic = { ...s.health.epic, lastError: undefined, updatedAt: Date.now() };
            appendActivity(s, 'epic', 'info', `Epic Games: ${avail} disponível(is)`);
          });
        } catch (err) {
          failedStores.add('epic');
          const msg = err instanceof Error ? err.message : String(err);
          await updateState((s) => {
            s.health.epic = { ...s.health.epic, lastError: msg, updatedAt: Date.now() };
            appendActivity(s, 'epic', 'error', `Epic Games: ${msg}`);
          });
        }
      }

      // 2. Steam (-100% free-to-keep)
      if (state.settings.stores.steam) {
        if (!(await hasStoreHostPermission('steam'))) {
          failedStores.add('steam');
          await markStoreMissingPermission('steam');
        } else {
          try {
            const { games: steamGames, login } = await fetchSteamFreeGames(
              state.claimedIds,
              state.unavailableIds,
            );
            collectedGames.push(...steamGames);
            const avail = steamGames.filter((g) => g.status === 'available').length;
            await updateState((s) => {
              updateStoreLogin(s, 'steam', login);
              s.health.steam.lastError = undefined;
              appendActivity(s, 'steam', 'info', `Steam: ${avail} oferta(s) -100%`);
            });
          } catch (err) {
            failedStores.add('steam');
            const msg = err instanceof Error ? err.message : String(err);
            await updateState((s) => {
              s.health.steam = { ...s.health.steam, lastError: msg, updatedAt: Date.now() };
              appendActivity(s, 'steam', 'error', `Steam: ${msg}`);
            });
          }
        }
      }

      // 3. GOG (Leitura direta de GIVEAWAY_SECTION + /giveaway/status)
      if (state.settings.stores.gog) {
        if (!(await hasStoreHostPermission('gog'))) {
          failedStores.add('gog');
          await markStoreMissingPermission('gog');
        } else {
          try {
            const gogRes = await fetchGogGiveawayDirect(state.claimedIds);
            if (gogRes.game) {
              collectedGames.push(gogRes.game);
            }
            const avail = gogRes.game?.status === 'available' ? 1 : 0;
            await updateState((s) => {
              updateStoreLogin(s, 'gog', gogRes.login);
              s.health.gog.lastError = undefined;
              appendActivity(
                s,
                'gog',
                'info',
                gogRes.game
                  ? `GOG: giveaway ativo "${gogRes.game.title}" (${avail ? 'disponível' : 'resgatado'})`
                  : 'GOG: nenhum giveaway ativo na capa',
              );
            });
          } catch (err) {
            failedStores.add('gog');
            const msg = err instanceof Error ? err.message : String(err);
            await updateState((s) => {
              s.health.gog = { ...s.health.gog, lastError: msg, updatedAt: Date.now() };
              appendActivity(s, 'gog', 'error', `GOG: ${msg}`);
            });
          }
        }
      }

      // 4. IndieGala Freebies
      if (state.settings.stores.indiegala) {
        if (!(await hasStoreHostPermission('indiegala'))) {
          failedStores.add('indiegala');
          await markStoreMissingPermission('indiegala');
        } else {
          try {
            let igResult: { games: FreeGame[]; login: 'logged_in' | 'logged_out' | 'unknown' };
            try {
              igResult = await fetchIndieGalaFreebies(state.claimedIds);
            } catch {
              const html = await fetchTextViaFirstPartyTab(INDIEGALA_FREEBIES_URL);
              igResult = parseIndieGalaFreebies(html, state.claimedIds);
            }
            collectedGames.push(...igResult.games);
            const avail = igResult.games.filter((g) => g.status === 'available').length;
            await updateState((s) => {
              updateStoreLogin(s, 'indiegala', igResult.login);
              s.health.indiegala.lastError = undefined;
              s.health.indiegala.needsAction = false;
              s.health.indiegala.actionMessage = undefined;
              appendActivity(s, 'indiegala', 'info', `IndieGala: ${avail} freebie(s)`);
            });
          } catch (err) {
            failedStores.add('indiegala');
            const msg = err instanceof Error ? err.message : String(err);
            await updateState((s) => {
              s.health.indiegala = { ...s.health.indiegala, lastError: msg, updatedAt: Date.now() };
              appendActivity(s, 'indiegala', 'error', `IndieGala: ${msg}`);
            });
          }
        }
      }

      // 5. Prime Gaming / Luna (GraphQL direto com fallback para aba se necessário)
      if (state.settings.stores.prime) {
        if (!(await hasStoreHostPermission('prime'))) {
          failedStores.add('prime');
          await markStoreMissingPermission('prime');
        } else {
          try {
            const primeRes = await fetchPrimeOffersDirect(state.claimedIds);
            collectedGames.push(...primeRes.games);
            const avail = primeRes.games.filter((g) => g.status === 'available').length;
            await updateState((s) => {
              updateStoreLogin(s, 'prime', primeRes.login);
              s.health.prime.lastError = undefined;
              if (primeRes.noPrime) {
                s.health.prime.needsAction = true;
                s.health.prime.actionMessage = 'Conta Amazon conectada sem assinatura Prime ativa.';
              } else if (primeRes.login === 'logged_out' && avail > 0) {
                s.health.prime.needsAction = true;
                s.health.prime.actionMessage = `${avail} jogo(s) no Prime Gaming — conecte sua conta.`;
              } else {
                s.health.prime.needsAction = false;
                s.health.prime.actionMessage = undefined;
              }
              appendActivity(s, 'prime', 'info', `Prime Gaming: ${avail} disponível(is)`);
            });
          } catch {
            primeFallbackTabNeeded = true;
          }
        }
      }

      // 6. Alienware Arena (Endpoint ESI JSON com todos os giveaways ativos, ex.: Nightholme Playtest)
      if (state.settings.stores.alienware) {
        if (!(await hasStoreHostPermission('alienware'))) {
          failedStores.add('alienware');
          await markStoreMissingPermission('alienware');
        } else {
          try {
            let awaGames: FreeGame[];
            let awaAssigned: Array<{ giveawayId: string; code: string }> = [];
            let awaLogin: 'logged_in' | 'logged_out' | 'unknown' = 'unknown';
            let awaAccountInfo: string | undefined;
            try {
              const awaRes = await fetchAlienwareGiveaways(state.claimedIds, state.unavailableIds);
              awaGames = awaRes.games;
              awaAssigned = awaRes.assignedKeys;
              awaLogin = awaRes.login;
              awaAccountInfo = awaRes.accountInfo;
            } catch {
              const jsonText = await fetchTextViaFirstPartyTab(
                ALIENWARE_LOGIN_URL,
                ALIENWARE_ESI_GIVEAWAY_URL,
              );
              awaGames = parseAlienwareEsiPayload(
                JSON.parse(jsonText),
                state.claimedIds,
                state.unavailableIds,
              );
            }
            collectedGames.push(...awaGames);
            const avail = awaGames.filter((g) => g.status === 'available').length;
            await updateState((s) => {
              for (const assigned of awaAssigned) {
                const matched = awaGames.find((g) => g.id === `alienware:${assigned.giveawayId}`);
                const keyKind: KeyPlatformKind | undefined =
                  matched?.redeemPlatform === 'steam'
                    ? 'steam'
                    : matched?.redeemPlatform === 'gog'
                      ? 'gog'
                      : matched?.redeemPlatform
                        ? 'generic'
                        : undefined;
                saveCapturedKey(
                  s,
                  'alienware',
                  matched?.title ?? `Alienware #${assigned.giveawayId}`,
                  assigned.code,
                  matched?.url ?? ALIENWARE_LOGIN_URL,
                  keyKind,
                  matched?.platformLabel,
                );
              }
              if (awaLogin !== 'unknown') {
                updateStoreLogin(s, 'alienware', awaLogin);
              }
              if (awaAccountInfo) {
                s.health.alienware.accountInfo = awaAccountInfo;
              }
              s.health.alienware.lastError = undefined;
              s.health.alienware.needsAction = false;
              s.health.alienware.actionMessage = undefined;
              s.health.alienware.updatedAt = Date.now();
              appendActivity(s, 'alienware', 'info', `Alienware Arena: ${avail} giveaway(s) ativo(s)`);
            });
          } catch (err) {
            failedStores.add('alienware');
            const msg = err instanceof Error ? err.message : String(err);
            await updateState((s) => {
              s.health.alienware = { ...s.health.alienware, lastError: msg, updatedAt: Date.now() };
              appendActivity(s, 'alienware', 'error', `Alienware Arena: ${msg}`);
            });
          }
        }
      }

      // 7. AMD Gaming (Endpoint Discourse /promotions.json + My Loot, ex.: Killing Floor 3)
      if (state.settings.stores.amdgaming) {
        if (!(await hasStoreHostPermission('amdgaming'))) {
          failedStores.add('amdgaming');
          await markStoreMissingPermission('amdgaming');
        } else {
          try {
            let amdGames: FreeGame[];
            let amdLogin: 'logged_in' | 'logged_out' | 'unknown' = 'unknown';
            let amdLoot: Array<{ giveawayId?: string; title: string; code: string }> = [];
            try {
              const amdRes = await fetchAmdGamingPromotions(state.claimedIds, state.unavailableIds);
              amdGames = amdRes.games;
              amdLogin = amdRes.login;
              amdLoot = amdRes.lootKeys;
            } catch {
              const jsonText = await fetchTextViaFirstPartyTab(
                AMD_PROMOTIONS_PAGE_URL,
                AMD_PROMOTIONS_JSON_URL,
              );
              amdGames = parseAmdPromotionsPayload(
                JSON.parse(jsonText),
                state.claimedIds,
                state.unavailableIds,
              );
            }
            collectedGames.push(...amdGames);
            const avail = amdGames.filter((g) => g.status === 'available').length;
            await updateState((s) => {
              if (amdLogin !== 'unknown') {
                updateStoreLogin(s, 'amdgaming', amdLogin);
              }
              for (const loot of amdLoot) {
                const matched = loot.giveawayId
                  ? amdGames.find((g) => g.meta === loot.giveawayId)
                  : undefined;
                const keyKind: KeyPlatformKind | undefined =
                  matched?.redeemPlatform === 'steam'
                    ? 'steam'
                    : matched?.redeemPlatform === 'gog'
                      ? 'gog'
                      : matched?.redeemPlatform
                        ? 'generic'
                        : undefined;
                saveCapturedKey(
                  s,
                  'amdgaming',
                  matched?.title ?? loot.title,
                  loot.code,
                  matched?.url ?? AMD_PROMOTIONS_PAGE_URL,
                  keyKind,
                  matched?.platformLabel,
                );
              }
              s.health.amdgaming.lastError = undefined;
              s.health.amdgaming.needsAction = false;
              s.health.amdgaming.actionMessage = undefined;
              s.health.amdgaming.updatedAt = Date.now();
              appendActivity(s, 'amdgaming', 'info', `AMD Gaming: ${avail} promoção(ões) ativa(s)`);
            });
          } catch (err) {
            failedStores.add('amdgaming');
            const msg = err instanceof Error ? err.message : String(err);
            await updateState((s) => {
              s.health.amdgaming = { ...s.health.amdgaming, lastError: msg, updatedAt: Date.now() };
              appendActivity(s, 'amdgaming', 'error', `AMD Gaming: ${msg}`);
            });
          }
        }
      }

      // Preserva jogos anteriores caso alguma loja ativa sofra falha temporária de rede ou fallback por aba
      if (primeFallbackTabNeeded || failedStores.size > 0) {
        const beforeState = await loadState();
        const retained = beforeState.games.filter(
          (g) =>
            (primeFallbackTabNeeded && g.store === 'prime') ||
            (failedStores.has(g.store) && beforeState.settings.stores[g.store]),
        );
        collectedGames.push(...retained);
      }

      // Detecta novos jogos/chaves ainda não vistos pelo usuário e emite notificação
      let newlyDiscovered: FreeGame[] = [];
      await updateState((s) => {
        const knownSet = new Set(s.knownGameIds);
        const prevNewSet = new Set(s.games.filter((g) => g.isNew).map((g) => g.id));

        const freshBatch = collectedGames.filter(
          (g) => g.status !== 'upcoming' && !knownSet.has(g.id),
        );
        newlyDiscovered = freshBatch.filter((g) => g.status === 'available');

        const highlightIds =
          freshBatch.length > 0
            ? new Set(freshBatch.map((g) => g.id))
            : prevNewSet;

        // Preserva arpCost descoberto em páginas anteriores do Alienware Arena
        const prevArpById = new Map<string, number>();
        for (const prev of s.games) {
          if (typeof prev.arpCost === 'number' && prev.arpCost >= 0) {
            prevArpById.set(prev.id, prev.arpCost);
          }
        }

        s.games = collectedGames.map((g) => {
          const arpCost = g.arpCost ?? prevArpById.get(g.id);
          return {
            ...g,
            ...(typeof arpCost === 'number'
              ? {
                  arpCost,
                  pointsNote: g.pointsNote ?? (arpCost > 0 ? `${arpCost} ARP` : '0 ARP (Grátis)'),
                }
              : {}),
            isNew: g.status !== 'upcoming' && highlightIds.has(g.id),
          };
        });

        for (const g of collectedGames) {
          if (g.status !== 'upcoming') {
            knownSet.add(g.id);
          }
        }
        s.knownGameIds = Array.from(knownSet).slice(-600);
        s.lastCheckAt = Date.now();

        // Destaca lojas desconectadas que possuem jogos disponíveis
        for (const store of Object.keys(s.settings.stores) as StoreId[]) {
          if (!s.settings.stores[store]) continue;
          const storeAvail = s.games.filter(
            (g) => g.store === store && g.status === 'available',
          ).length;
          if (s.health[store].login === 'logged_out' && storeAvail > 0) {
            s.health[store].needsAction = true;
            s.health[store].actionMessage = `${storeAvail} oferta(s) disponível(is) — faça login em ${STORE_DISPLAY_NAMES[store]}.`;
          }
        }

        if (newlyDiscovered.length > 0) {
          const preview = newlyDiscovered
            .slice(0, 3)
            .map((g) => `${g.title} (${STORE_DISPLAY_NAMES[g.store]})`)
            .join(', ');
          appendActivity(
            s,
            'system',
            'success',
            `Detectadas ${newlyDiscovered.length} nova(s) oferta(s): ${preview}${newlyDiscovered.length > 3 ? '...' : ''}`,
          );
        }
      });

      await syncBadge();

      if (newlyDiscovered.length > 0) {
        const previewLines = newlyDiscovered
          .slice(0, 4)
          .map((g) => `${g.title} (${STORE_DISPLAY_NAMES[g.store]})`)
          .join(', ');
        const extra =
          newlyDiscovered.length > 4 ? ` e mais ${newlyDiscovered.length - 4}` : '';
        await sendSystemNotification(
          `Monkey Grab · ${newlyDiscovered.length} nova(s) oferta(s)`,
          `${previewLines}${extra}`,
          buildNewOffersNotificationTarget(newlyDiscovered),
        );
      }

      if (primeFallbackTabNeeded) {
        await openClaimTabAndWait(
          PRIME_CLAIMS_URL,
          { target: 'content', action: 'primeListOffers' },
          50_000,
        );
      }

      // 8. Recompensas diárias/semanais ARP do Alienware Arena (/control-center)
      const midState = await loadState();
      if (
        shouldClaim &&
        midState.settings.stores.alienware &&
        midState.settings.alienwareQuests &&
        (await hasStoreHostPermission('alienware')) &&
        (forceClaim || midState.health.alienware.login !== 'logged_out') &&
        !isSameCalendarDay(midState.lastAwaQuestAt, Date.now())
      ) {
        await openClaimTabAndWait(
          ALIENWARE_CONTROL_CENTER_URL,
          { target: 'content', action: 'alienwareDailyQuests' },
          45_000,
        );
      }

      // 9. Roleta diária da IndieGala + coleta automática de chave Steam em G. Giveaway
      const preWheelState = await loadState();
      if (
        shouldClaim &&
        preWheelState.settings.stores.indiegala &&
        preWheelState.settings.indiegalaWheel &&
        (await hasStoreHostPermission('indiegala')) &&
        (forceClaim || preWheelState.health.indiegala.login !== 'logged_out') &&
        !isSameCalendarDay(preWheelState.lastWheelSpinAt, Date.now())
      ) {
        await spinWheelAndCollectGiftKey();
      }

      // 10. Resgate automático em todas as 7 lojas com proteção de cooldown (12h em falhas anteriores)
      if (shouldClaim) {
        const latest = await loadState();
        const now = Date.now();
        let alienwareCount = 0;
        let amdCount = 0;
        let gogQueued = false;
        let primeInternalQueued = false;
        const verifiedSignedOutThisRun = new Set<StoreId>();

        const ignoredSet = new Set<string>(latest.ignoredIds ?? []);
        const blockedKw = latest.settings.blockedKeywords ?? [];
        const allowedGenres = latest.settings.allowedGenres ?? [];

        const toClaim = latest.games.filter((g) => {
          if (g.status !== 'available') return false;
          if (!latest.settings.stores[g.store]) return false;
          if (ignoredSet.has(g.id)) return false;
          if (isGameBlockedByKeywords(g.title, blockedKw)) return false;
          if (!isGameAllowedByGenres(g.genres, allowedGenres)) return false;
          if (!forceClaim && isRetryCoolingDown(latest.claimAttempts, g.id, now)) return false;

          // Filtros de preferência: DLCs, Playtests, Somente Steam/GOG em terceiros e Limite ARP Alienware
          if (g.itemKind === 'dlc' && !latest.settings.claimDlcs) return false;
          if (g.itemKind === 'playtest' && !latest.settings.claimPlaytests) return false;
          if (
            latest.settings.onlySteamThirdParty &&
            (g.store === 'alienware' || g.store === 'amdgaming' || g.store === 'prime') &&
            g.redeemPlatform !== 'steam' &&
            g.redeemPlatform !== 'gog'
          ) {
            return false;
          }
          if (g.store === 'alienware') {
            if (!latest.settings.alienwareAutoClaim) return false;
            if (typeof g.arpCost === 'number' && g.arpCost > latest.settings.alienwareMaxArp) {
              return false;
            }
          }

          if (g.store === 'epic' || g.store === 'steam' || g.store === 'indiegala') {
            return true;
          }
          if (g.store === 'gog') {
            if (gogQueued) return false;
            gogQueued = true;
            return true;
          }
          if (g.store === 'prime') {
            if (g.url.endsWith('/claims/home')) {
              if (primeInternalQueued) return false;
              primeInternalQueued = true;
            }
            return true;
          }
          if (g.store === 'alienware') {
            alienwareCount += 1;
            return alienwareCount <= 6;
          }
          if (g.store === 'amdgaming') {
            amdCount += 1;
            return amdCount <= 6;
          }
          return false;
        });

        for (let i = 0; i < toClaim.length; i++) {
          const game = toClaim[i];
          const current = await loadState();
          if (verifiedSignedOutThisRun.has(game.store)) {
            continue;
          }
          if (!forceClaim && current.health[game.store].login === 'logged_out') {
            continue;
          }
          if (!(await hasStoreHostPermission(game.store))) {
            continue;
          }
          if (game.store === 'steam' && current.settings.steamMinReview !== null) {
            const ok = await meetsSteamReviewThreshold(game.url, current.settings.steamMinReview);
            if (!ok) {
              await updateState((s) => {
                appendActivity(
                  s,
                  'steam',
                  'info',
                  `Steam: "${game.title}" ignorado (abaixo de ${current.settings.steamMinReview}%)`,
                );
              });
              continue;
            }
          }

          await updateState((s) => {
            s.claimAttempts[game.id] = Date.now();
          });

          await claimGameInTab(game, {
            manualClaim: false,
            maxArp: current.settings.alienwareMaxArp,
          });

          const afterTab = await loadState();
          if (afterTab.health[game.store].login === 'logged_out') {
            verifiedSignedOutThisRun.add(game.store);
            continue;
          }

          if (i < toClaim.length - 1) {
            const hasMoreEpic = toClaim
              .slice(i + 1)
              .some((g) => g.store === 'epic' && !verifiedSignedOutThisRun.has('epic'));
            const epicJustClaimed =
              game.store === 'epic' && afterTab.claimedIds.includes(game.id);
            const pauseMs =
              epicJustClaimed && hasMoreEpic
                ? 30_000 + Math.floor(Math.random() * 30_000)
                : 2_500;
            await pauseWithKeepAlive(pauseMs);
          }
        }

        // 11. Auto-ativar chaves novas de Steam e GOG capturadas nesta rodada
        await autoRedeemEligibleKeys();
      }

      await updateState((s) => {
        s.lastCheckAt = Date.now();
        appendActivity(s, 'system', 'success', 'Verificação concluída');
      });
    } finally {
      await updateState((s) => {
        s.isChecking = false;
      });
      await syncBadge();
      activeCheckPromise = null;
    }
  })();

  return activeCheckPromise;
}

function inferPreferredKeyKind(
  store: StoreId,
  url: string | undefined,
  matchedGame: FreeGame | undefined,
): KeyPlatformKind | undefined {
  if (matchedGame?.redeemPlatform) {
    if (matchedGame.redeemPlatform === 'steam') return 'steam';
    if (matchedGame.redeemPlatform === 'gog') return 'gog';
    return 'generic';
  }
  if (store === 'prime' && url) {
    const ext = detectPrimeExternalPlatform(url);
    if (ext === 'GOG') return 'gog';
    if (ext === 'Windows' || ext === 'Legacy') return 'generic';
  }
  return undefined;
}

async function handleReportClaimResult(
  store: StoreId,
  gameId: string | undefined,
  status:
    | 'claimed'
    | 'owned'
    | 'unavailable'
    | 'skipped_arp'
    | 'signed_out'
    | 'captcha'
    | 'error',
  message?: string,
  code?: string,
  title?: string,
  url?: string,
  arpCost?: number,
  accountInfo?: string,
  senderTabId?: number,
): Promise<void> {
  let notifyTitle = '';
  let notifyBody = '';
  let notifyTarget: NotificationTarget | undefined;
  let capturedKeyId: string | undefined;
  let matchedGameUrl: string | undefined;

  await updateState((s) => {
    const matchedGame = gameId ? s.games.find((g) => g.id === gameId) : undefined;
    matchedGameUrl = matchedGame?.url;

    if (accountInfo) {
      s.health[store].accountInfo = accountInfo;
    }

    if (typeof arpCost === 'number' && arpCost > 0 && gameId) {
      s.games = s.games.map((g) =>
        g.id === gameId
          ? {
              ...g,
              arpCost,
              pointsNote: `${arpCost} ARP`,
            }
          : g,
      );
    }

    if (code) {
      const preferred = inferPreferredKeyKind(store, url, matchedGame);
      const savedKey = saveCapturedKey(
        s,
        store,
        matchedGame?.title ?? title ?? gameId ?? STORE_DISPLAY_NAMES[store],
        code,
        url ?? matchedGame?.url ?? '',
        preferred,
        matchedGame?.platformLabel,
      );
      capturedKeyId = savedKey?.id;
    }

    if (status === 'skipped_arp') {
      updateStoreLogin(s, store, 'logged_in');
      appendActivity(
        s,
        store,
        'info',
        message ?? `${STORE_DISPLAY_NAMES[store]}: resgate ignorado por custo em ARP`,
      );
      return;
    }

    if (status === 'signed_out') {
      if (gameId) delete s.claimAttempts[gameId];
      updateStoreLogin(s, store, 'logged_out');
      s.health[store].needsAction = true;
      s.health[store].actionMessage = `Faça login em ${STORE_DISPLAY_NAMES[store]} para resgatar automaticamente.`;
      appendActivity(
        s,
        store,
        'warn',
        message ?? `${STORE_DISPLAY_NAMES[store]}: conta desconectada`,
      );
      return;
    }

    if (status === 'captcha') {
      s.health[store].needsAction = true;
      s.health[store].actionMessage = message ?? 'Resolva a verificação na aba aberta.';
      appendActivity(s, store, 'warn', message ?? 'Verificação humana necessária');
      notifyTitle = 'Monkey Grab · Ação necessária';
      notifyBody = message ?? 'Resolva a verificação na aba aberta para concluir o resgate.';
      notifyTarget = buildClaimNotificationTarget({
        store,
        status: 'captcha',
        hasCapturedKey: Boolean(code),
        capturedKeyId,
        gameId,
        url,
        matchedGameUrl,
        senderTabId,
      });
      return;
    }

    if (status === 'error') {
      s.health[store].lastError = message ?? 'Falha ao resgatar.';
      s.health[store].updatedAt = Date.now();
      appendActivity(s, store, 'error', message ?? 'Erro durante o resgate');
      return;
    }

    updateStoreLogin(s, store, 'logged_in');

    if (gameId) {
      delete s.claimAttempts[gameId];

      if (status === 'claimed' || status === 'owned') {
        if (!s.claimedIds.includes(gameId)) {
          s.claimedIds.push(gameId);
        }
        if (status === 'claimed') {
          s.totalClaimed += 1;
        }
      } else if (status === 'unavailable') {
        if (!s.unavailableIds.includes(gameId)) {
          s.unavailableIds.push(gameId);
        }
      }

      s.games = s.games.map((g) => {
        if (g.id !== gameId) return g;
        return {
          ...g,
          status: status === 'unavailable' ? 'unavailable' : 'claimed',
        };
      });
    } else if (status === 'claimed') {
      s.totalClaimed += 1;
    }

    s.health[store].needsAction = false;
    s.health[store].actionMessage = undefined;
    s.health[store].lastError = undefined;
    s.health[store].updatedAt = Date.now();

    if (status === 'claimed') {
      const msg = message ?? `${STORE_DISPLAY_NAMES[store]}: jogo resgatado`;
      appendActivity(s, store, 'success', msg);
      notifyTitle = 'Monkey Grab · Novo resgate';
      notifyBody = msg;
      notifyTarget = buildClaimNotificationTarget({
        store,
        status: 'claimed',
        hasCapturedKey: Boolean(code),
        capturedKeyId,
        gameId,
        url,
        matchedGameUrl,
        senderTabId,
      });
    } else if (status === 'owned') {
      appendActivity(s, store, 'info', message ?? 'Jogo já estava na biblioteca');
    } else if (status === 'unavailable') {
      appendActivity(s, store, 'warn', message ?? 'Indisponível na sua conta ou região');
    }
  });

  await syncBadge();
  if (notifyTitle && notifyBody) {
    await sendSystemNotification(notifyTitle, notifyBody, notifyTarget);
  }
}

async function handleIndieGalaWheelResult(
  status: 'spun' | 'already_spun' | 'signed_out',
  label?: string,
  detail?: string,
): Promise<void> {
  if (status === 'signed_out') {
    await updateState((s) => {
      updateStoreLogin(s, 'indiegala', 'logged_out');
      s.health.indiegala.needsAction = true;
      s.health.indiegala.actionMessage = 'Faça login na IndieGala para girar a roleta diária.';
      appendActivity(s, 'indiegala', 'warn', 'IndieGala Roleta: sessão desconectada');
    });
    await syncBadge();
    return;
  }

  if (status === 'already_spun') {
    await updateState((s) => {
      s.lastWheelSpinAt = Date.now();
      updateStoreLogin(s, 'indiegala', 'logged_in');
      appendActivity(s, 'indiegala', 'info', 'IndieGala Roleta: giro diário já realizado hoje');
    });
    return;
  }

  lastWheelPrizeLabel = label ?? null;
  const fullSummary = [label, detail].filter(Boolean).join(' · ') || 'giro concluído';

  await updateState((s) => {
    s.lastWheelSpinAt = Date.now();
    updateStoreLogin(s, 'indiegala', 'logged_in');
    appendActivity(s, 'indiegala', 'success', `IndieGala Roleta: ${fullSummary}`);
  });

  await sendSystemNotification(
    'Monkey Grab · Roleta IndieGala',
    fullSummary,
    label && isSteamKeyWheelPrize(label)
      ? { kind: 'extension_view', tab: 'keys' }
      : { kind: 'external_url', url: INDIEGALA_WHEEL_URL, store: 'indiegala' },
  );
}

async function handleIndieGalaGiftKeys(
  giftUrl: string,
  keys: Array<{ title: string; key: string | null; isSteam: boolean }>,
): Promise<void> {
  let savedCount = 0;
  let firstSavedKeyId: string | undefined;
  const titles: string[] = [];

  await updateState((s) => {
    for (const entry of keys) {
      if (!entry.key) continue;
      const saved = saveCapturedKey(
        s,
        'indiegala',
        entry.title || 'IndieGala Roleta (Steam)',
        entry.key,
        giftUrl,
        entry.isSteam ? 'steam' : undefined,
      );
      if (saved) {
        savedCount += 1;
        if (!firstSavedKeyId) firstSavedKeyId = saved.id;
        titles.push(saved.title);
      }
    }
    if (savedCount > 0) {
      s.totalClaimed += savedCount;
      appendActivity(
        s,
        'indiegala',
        'success',
        `IndieGala Roleta: chave extraída (${titles.join(', ')})`,
      );
    }
  });

  if (savedCount > 0) {
    await sendSystemNotification(
      'Monkey Grab · Chave da Roleta IndieGala',
      `Chave salva na aba Chaves: ${titles.join(', ')}`,
      { kind: 'extension_view', tab: 'keys', highlightId: firstSavedKeyId },
    );
  }
}

async function handleReportKeyRedeemResult(
  keyId: string,
  platform: 'steam' | 'gog',
  redeemed: boolean,
  note?: string,
): Promise<void> {
  let keyTitle = '';
  await updateState((s) => {
    s.savedKeys = s.savedKeys.map((k) => {
      if (k.id !== keyId) return k;
      keyTitle = k.title;
      return {
        ...k,
        redeemed,
        note: note ?? (redeemed ? `Ativada em ${platform.toUpperCase()}` : 'Não ativada'),
      };
    });

    appendActivity(
      s,
      platform,
      redeemed ? 'success' : 'warn',
      `${platform.toUpperCase()} chave "${keyTitle || keyId}": ${note ?? (redeemed ? 'ativada' : 'pendente')}`,
    );
  });

  if (redeemed) {
    await sendSystemNotification(
      `Monkey Grab · Chave ativada (${platform.toUpperCase()})`,
      `${keyTitle}: ${note ?? 'adicionada à biblioteca'}`,
      { kind: 'extension_view', tab: 'keys', highlightId: keyId },
    );
  }
}

chrome.notifications?.onClicked?.addListener((notificationId) => {
  void handleNotificationClick(notificationId);
});

chrome.notifications?.onClosed?.addListener((notificationId) => {
  void removeNotificationTarget(notificationId);
});

chrome.runtime.onInstalled.addListener(() => {
  chrome.alarms.create(ALARM_NAME, { periodInMinutes: 30 });
  void syncBadge();
});

chrome.runtime.onStartup.addListener(async () => {
  chrome.alarms.create(ALARM_NAME, { periodInMinutes: 30 });
  const state = await loadState();
  if (
    state.settings.frequency === 'startup' ||
    isCheckDue(state.lastCheckAt, state.settings.frequency, Date.now(), state.settings.dailyHour)
  ) {
    void runCheck(false);
  } else {
    void syncBadge();
  }
});

chrome.permissions?.onAdded?.addListener(async () => {
  const stores = Object.keys(STORE_DISPLAY_NAMES) as StoreId[];
  const permitted = new Set<StoreId>();
  for (const store of stores) {
    if (await hasStoreHostPermission(store)) {
      permitted.add(store);
    }
  }
  await updateState((s) => {
    for (const store of permitted) {
      if (
        s.health[store].lastError?.includes('NetworkError') ||
        s.health[store].actionMessage?.includes('Permissão')
      ) {
        s.health[store].lastError = undefined;
        s.health[store].needsAction = false;
        s.health[store].actionMessage = undefined;
      }
    }
  });
  await syncBadge();
  void runCheck(false);
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== ALARM_NAME) return;
  const state = await loadState();
  if (isCheckDue(state.lastCheckAt, state.settings.frequency, Date.now(), state.settings.dailyHour)) {
    void runCheck(false);
  }
});

chrome.runtime.onMessage.addListener((rawMsg: unknown, sender, sendResponse) => {
  const msg = rawMsg as RuntimeMessage | undefined;
  if (!msg || msg.target !== 'background') return false;
  if (!chrome.runtime.id || sender.id !== chrome.runtime.id) return false;

  switch (msg.action) {
    case 'runCheck': {
      if (!isPrivilegedUiSender(sender)) return false;
      void runCheck(Boolean(msg.forceClaim));
      sendResponse({ ok: true });
      return false;
    }

    case 'claimSingleGame': {
      if (!isPrivilegedUiSender(sender)) return false;
      loadState().then(async (state) => {
        const game = state.games.find((g) => g.id === msg.gameId);
        if (game) {
          await updateState((s) => {
            delete s.claimAttempts[game.id];
          });
          await claimGameInTab(game, { manualClaim: true, maxArp: 999_999 });
          await autoRedeemEligibleKeys();
        }
        sendResponse({ ok: true });
      });
      return true;
    }

    case 'redeemSavedKey': {
      if (!isPrivilegedUiSender(sender)) return false;
      loadState().then(async (state) => {
        const key = state.savedKeys.find((k) => k.id === msg.keyId);
        if (key) {
          await redeemKeyInTab(key, msg.targetPlatform);
        }
        sendResponse({ ok: true });
      });
      return true;
    }

    case 'removeSavedKey': {
      if (!isPrivilegedUiSender(sender)) return false;
      updateState((s) => {
        s.savedKeys = s.savedKeys.filter((k) => k.id !== msg.keyId);
      }).then(() => sendResponse({ ok: true }));
      return true;
    }

    case 'clearActivity': {
      if (!isPrivilegedUiSender(sender)) return false;
      updateState((s) => {
        s.activity = [];
      }).then(() => sendResponse({ ok: true }));
      return true;
    }

    case 'triggerNotificationClick': {
      if (!isPrivilegedUiSender(sender)) return false;
      handleNotificationClick(msg.notificationId).then(() => sendResponse({ ok: true }));
      return true;
    }

    case 'bringTabToFront': {
      if (!isAuthorizedContentSender(sender)) return false;
      const tabId = sender.tab?.id;
      const windowId = sender.tab?.windowId;
      if (tabId !== undefined) {
        chrome.tabs.update(tabId, { active: true }).catch(() => undefined);
      }
      if (windowId !== undefined) {
        chrome.windows.update(windowId, { focused: true }).catch(() => undefined);
      }
      sendResponse({ ok: true });
      return false;
    }

    case 'releaseSenderTab': {
      if (!isAuthorizedContentSender(sender)) return false;
      notifyTabDone(sender.tab?.id);
      sendResponse({ ok: true });
      return false;
    }

    case 'closeSenderTab': {
      if (!isAuthorizedContentSender(sender)) return false;
      const tabId = sender.tab?.id;
      notifyTabDone(tabId);
      if (tabId !== undefined) {
        chrome.tabs.remove(tabId).catch(() => undefined);
      }
      sendResponse({ ok: true });
      return false;
    }

    case 'reportLoginState': {
      if (!isAuthorizedContentSender(sender, msg.store)) return false;
      updateState((s) => {
        updateStoreLogin(s, msg.store, msg.login);
        if (msg.accountInfo) {
          s.health[msg.store].accountInfo = msg.accountInfo;
        }
      }).then(async () => {
        await syncBadge();
        sendResponse({ ok: true });
      });
      return true;
    }

    case 'indiegalaWheelResult': {
      if (!isAuthorizedContentSender(sender, 'indiegala')) return false;
      handleIndieGalaWheelResult(msg.status, msg.label, msg.detail).then(() =>
        sendResponse({ ok: true }),
      );
      return true;
    }

    case 'indiegalaGiftKeys': {
      if (!isAuthorizedContentSender(sender, 'indiegala')) return false;
      const safeGiftUrl = sanitizeStoreExternalUrl(msg.giftUrl, 'indiegala', '');
      handleIndieGalaGiftKeys(safeGiftUrl, msg.keys).then(() => sendResponse({ ok: true }));
      return true;
    }

    case 'reportClaimResult': {
      if (!isAuthorizedContentSender(sender, msg.store)) return false;
      const safeUrl = sanitizeStoreExternalUrl(msg.url, msg.store, '');
      handleReportClaimResult(
        msg.store,
        msg.gameId,
        msg.status,
        msg.message,
        msg.code,
        msg.title,
        safeUrl || undefined,
        msg.arpCost,
        msg.accountInfo,
        sender.tab?.id,
      ).then(() => sendResponse({ ok: true }));
      return true;
    }

    case 'reportKeyRedeemResult': {
      if (!isAuthorizedContentSender(sender, msg.platform)) return false;
      handleReportKeyRedeemResult(msg.keyId, msg.platform, msg.redeemed, msg.note).then(() =>
        sendResponse({ ok: true }),
      );
      return true;
    }

    case 'steamRunMainBridge': {
      if (!isAuthorizedContentSender(sender, 'steam')) {
        sendResponse(false);
        return false;
      }
      const tabId = sender.tab?.id;
      if (tabId === undefined) {
        sendResponse(false);
        return false;
      }
      chrome.scripting
        .executeScript({
          target: { tabId },
          world: 'MAIN',
          files: ['/content/steam-bridge.js'],
          injectImmediately: true,
        })
        .then(() => sendResponse(true))
        .catch(() => sendResponse(false));
      return true;
    }

    default:
      return false;
  }
});
