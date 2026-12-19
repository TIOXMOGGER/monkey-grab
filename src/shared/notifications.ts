import { sanitizeStoreExternalUrl } from './security';
import type { FreeGame, NotificationTarget, StoreId } from './types';

export const STORE_DEFAULT_TARGET_URLS: Record<StoreId, string> = {
  epic: 'https://store.epicgames.com/en-US/free-games',
  steam: 'https://store.steampowered.com/search/?maxprice=free&specials=1',
  gog: 'https://www.gog.com/en',
  indiegala: 'https://freebies.indiegala.com/',
  prime: 'https://luna.amazon.com/claims/home',
  alienware: 'https://www.alienwarearena.com/ucf/Giveaway',
  amdgaming: 'https://www.amdgaming.com/promotions',
};

export function sanitizeNotificationTarget(
  target: NotificationTarget | undefined,
): NotificationTarget {
  if (!target) {
    return { kind: 'extension_view', tab: 'games' };
  }

  if (target.kind === 'external_url') {
    const safeUrl = sanitizeStoreExternalUrl(target.url, target.store, '');
    if (!safeUrl && typeof target.tabId !== 'number') {
      return {
        kind: 'extension_view',
        tab: 'games',
        store: target.store ?? 'all',
      };
    }
    return {
      kind: 'external_url',
      url: safeUrl,
      store: target.store,
      tabId: target.tabId,
    };
  }

  return {
    kind: 'extension_view',
    tab: target.tab,
    store: target.store,
    highlightId: target.highlightId,
  };
}

export function buildNewOffersNotificationTarget(newlyDiscovered: FreeGame[]): NotificationTarget {
  if (newlyDiscovered.length === 1) {
    const single = newlyDiscovered[0];
    const safeUrl = sanitizeStoreExternalUrl(single.url, single.store, '');
    if (safeUrl) {
      return {
        kind: 'external_url',
        url: safeUrl,
        store: single.store,
      };
    }
    return {
      kind: 'extension_view',
      tab: 'games',
      store: single.store,
      highlightId: single.id,
    };
  }

  const uniqueStores = Array.from(new Set(newlyDiscovered.map((g) => g.store)));
  const storeFilter: StoreId | 'all' = uniqueStores.length === 1 ? uniqueStores[0] : 'all';
  return {
    kind: 'extension_view',
    tab: 'games',
    store: storeFilter,
    highlightId: newlyDiscovered[0]?.id,
  };
}

export function buildClaimNotificationTarget(opts: {
  store: StoreId;
  status: 'claimed' | 'captcha';
  hasCapturedKey: boolean;
  capturedKeyId?: string;
  gameId?: string;
  url?: string;
  matchedGameUrl?: string;
  senderTabId?: number;
}): NotificationTarget {
  const candidateUrl =
    opts.url || opts.matchedGameUrl || STORE_DEFAULT_TARGET_URLS[opts.store];
  const safeUrl = sanitizeStoreExternalUrl(
    candidateUrl,
    opts.store,
    STORE_DEFAULT_TARGET_URLS[opts.store],
  );

  if (opts.status === 'captcha') {
    return {
      kind: 'external_url',
      url: safeUrl,
      store: opts.store,
      tabId: opts.senderTabId,
    };
  }

  if (opts.hasCapturedKey) {
    return {
      kind: 'extension_view',
      tab: 'keys',
      highlightId: opts.capturedKeyId,
    };
  }

  if (safeUrl) {
    return {
      kind: 'external_url',
      url: safeUrl,
      store: opts.store,
    };
  }

  return {
    kind: 'extension_view',
    tab: 'games',
    store: opts.store,
    highlightId: opts.gameId,
  };
}
