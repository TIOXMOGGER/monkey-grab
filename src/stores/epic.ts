import { classifyGameGenres } from '../shared/genres';
import type { FreeGame, ItemKind } from '../shared/types';

export const EPIC_API_URL =
  'https://store-site-backend-static-ipv4.ak.epicgames.com/freeGamesPromotions?locale=en-US';
export const EPIC_GRAPHQL_URL = 'https://store.epicgames.com/graphql';
export const EPIC_STORE_HOME = 'https://store.epicgames.com/en-US/free-games';

const MOBILE_SLUG_RE = /-(?:android|ios)-[0-9a-f]{6}$/i;
const FULL_GAME_OFFER_TYPES = new Set(['BASE_GAME', 'BUNDLE']);

const EPIC_FREE_SALES_QUERY = `query searchStoreQuery($count: Int, $start: Int, $country: String!) {
  Catalog {
    searchStore(onSale: true, priceRange: "[0, 0]", count: $count, start: $start, sortBy: "currentPrice", sortDir: "ASC", country: $country) {
      elements {
        id title description offerType productSlug
        categories { path }
        tags { id name }
        offerMappings { pageSlug pageType }
        catalogNs { mappings(pageType: "productHome") { pageSlug } }
        keyImages { type url }
        price(country: $country) { totalPrice { discountPrice originalPrice } lineOffers { appliedRules { endDate } } }
        promotions { promotionalOffers { promotionalOffers { startDate endDate discountSetting { discountPercentage } } } }
      }
      paging { count total }
    }
  }
}`;

export interface EpicPromoOffer {
  startDate?: string;
  endDate?: string;
  discountSetting?: {
    discountType?: string;
    discountPercentage?: number;
  };
}

export interface EpicElement {
  id?: string;
  title?: string;
  description?: string;
  offerType?: string;
  productSlug?: string | null;
  categories?: Array<{ path?: string }>;
  tags?: Array<{ id?: string | number; name?: string }>;
  keyImages?: Array<{ type?: string; url?: string }>;
  price?: {
    totalPrice?: {
      discountPrice?: number;
      originalPrice?: number;
    };
    lineOffers?: Array<{
      appliedRules?: Array<{ endDate?: string }>;
    }>;
  };
  catalogNs?: {
    mappings?: Array<{ pageSlug?: string; pageType?: string }>;
  };
  offerMappings?: Array<{ pageSlug?: string; pageType?: string }>;
  promotions?: {
    promotionalOffers?: Array<{ promotionalOffers?: EpicPromoOffer[] }>;
    upcomingPromotionalOffers?: Array<{ promotionalOffers?: EpicPromoOffer[] }>;
  };
}

export function isEpicMobileSlug(slug: string): boolean {
  return MOBILE_SLUG_RE.test(slug);
}

export function isEpicIosUrl(url: string): boolean {
  return /-ios-[0-9a-f]{6}/i.test(url);
}

function cleanSlug(raw: string | null | undefined): string {
  const trimmed = (raw ?? '').trim().replace(/^\/+|\/+$/g, '');
  if (!trimmed || trimmed === '[]') return '';
  return trimmed.split('/')[0] ?? '';
}

export function resolveEpicSlug(el: EpicElement): string {
  const candidates = [
    ...(el.catalogNs?.mappings ?? []).map((m) => m?.pageSlug),
    ...(el.offerMappings ?? []).map((m) => m?.pageSlug),
    el.productSlug,
  ];
  for (const candidate of candidates) {
    const slug = cleanSlug(candidate);
    if (slug) return slug;
  }
  return '';
}

export function buildEpicProductUrl(el: EpicElement): string {
  const slug = resolveEpicSlug(el);
  if (!slug) return EPIC_STORE_HOME;
  const isBundle =
    el.offerType === 'BUNDLE' ||
    (Array.isArray(el.categories) && el.categories.some((c) => c?.path === 'bundles'));
  const segment = isBundle ? 'bundle' : 'p';
  return `https://store.epicgames.com/en-US/${segment}/${slug}?lang=en-US`;
}

export function epicProductKey(url: string): string | null {
  try {
    const match = new URL(url).pathname.match(/\/(p|bundle)\/([^/]+)/);
    return match ? `${match[1]}/${match[2]}` : null;
  } catch {
    return null;
  }
}

function pickEpicImage(el: EpicElement): string {
  const images = el.keyImages ?? [];
  const preferredTypes = [
    'OfferImageWide',
    'DieselStoreFrontWide',
    'Thumbnail',
    'OfferImageTall',
  ];
  for (const type of preferredTypes) {
    const found = images.find((img) => img.type === type && img.url);
    if (found?.url) return found.url;
  }
  return images.find((img) => img.url)?.url ?? '';
}

function formatEpicElement(
  el: EpicElement,
  upcoming: boolean,
  claimedSet: ReadonlySet<string>,
  unavailableSet: ReadonlySet<string>,
): FreeGame {
  const url = buildEpicProductUrl(el);
  const key = epicProductKey(url);
  const id = key ? `epic:${key}` : `epic:${el.id ?? el.title ?? 'unknown'}`;
  const promo = upcoming
    ? el.promotions?.upcomingPromotionalOffers?.[0]?.promotionalOffers?.[0]
    : el.promotions?.promotionalOffers?.[0]?.promotionalOffers?.[0];
  const fallbackEnd = el.price?.lineOffers?.[0]?.appliedRules?.[0]?.endDate;

  let status: FreeGame['status'] = upcoming ? 'upcoming' : 'available';
  if (!upcoming) {
    if (claimedSet.has(id)) status = 'claimed';
    else if (unavailableSet.has(id)) status = 'unavailable';
  }

  const isDlc =
    el.offerType === 'ADD_ON' ||
    (Array.isArray(el.categories) && el.categories.some((c) => c?.path === 'addons'));
  const itemKind: ItemKind = isDlc ? 'dlc' : 'game';
  const cleanTitle = (el.title ?? 'Jogo Epic').trim();
  const epicTagIds = (el.tags ?? [])
    .map((t) => t?.id)
    .filter((tid): tid is string | number => tid !== undefined && tid !== null);
  const tagNames = (el.tags ?? []).map((t) => t?.name);
  const catPaths = (el.categories ?? []).map((c) => c?.path);
  const genres = classifyGameGenres({
    epicTagIds,
    texts: [cleanTitle, el.description, ...tagNames, ...catPaths],
  });

  return {
    id,
    title: cleanTitle,
    itemKind,
    ...(genres.length > 0 ? { genres } : {}),
    redeemPlatform: 'epic',
    platformLabel: 'Epic',
    subtitle: isDlc ? 'Epic Games · DLC / Add-on' : 'Epic Games · Jogo completo',
    store: 'epic',
    url,
    imageUrl: pickEpicImage(el),
    status,
    startDate: promo?.startDate,
    endDate: promo?.endDate ?? fallbackEnd,
  };
}

export function parseEpicFreeGames(
  elements: EpicElement[],
  claimedIds: readonly string[] = [],
  unavailableIds: readonly string[] = [],
): FreeGame[] {
  const claimedSet = new Set(claimedIds);
  const unavailableSet = new Set(unavailableIds);

  const currentElements = elements.filter((el) => {
    const discountPrice = el.price?.totalPrice?.discountPrice;
    const activePromos = el.promotions?.promotionalOffers ?? [];
    const hasZeroOffer = activePromos.some((group) =>
      (group.promotionalOffers ?? []).some(
        (offer) => offer.discountSetting?.discountPercentage === 0,
      ),
    );
    return discountPrice === 0 && activePromos.length > 0 && hasZeroOffer;
  });

  const currentTitles = new Set(
    currentElements.map((el) => (el.title ?? '').trim().toLowerCase()),
  );

  const upcomingElements = elements.filter((el) => {
    const titleKey = (el.title ?? '').trim().toLowerCase();
    if (!titleKey || currentTitles.has(titleKey)) return false;
    const upcoming =
      el.promotions?.upcomingPromotionalOffers?.[0]?.promotionalOffers?.[0];
    return upcoming?.discountSetting?.discountPercentage === 0;
  });

  return [
    ...currentElements.map((el) => formatEpicElement(el, false, claimedSet, unavailableSet)),
    ...upcomingElements.map((el) => formatEpicElement(el, true, claimedSet, unavailableSet)),
  ];
}

export function parseEpicFreeSales(
  elements: EpicElement[],
  claimedIds: readonly string[] = [],
  unavailableIds: readonly string[] = [],
): FreeGame[] {
  const claimedSet = new Set(claimedIds);
  const unavailableSet = new Set(unavailableIds);

  return elements
    .filter((el) => {
      const total = el.price?.totalPrice;
      const slug = resolveEpicSlug(el);
      return (
        FULL_GAME_OFFER_TYPES.has(el.offerType ?? '') &&
        total?.discountPrice === 0 &&
        (total.originalPrice ?? 0) > 0 &&
        slug !== '' &&
        !isEpicMobileSlug(slug)
      );
    })
    .map((el) => formatEpicElement(el, false, claimedSet, unavailableSet));
}

export async function fetchEpicFreeGames(
  claimedIds: readonly string[],
  unavailableIds: readonly string[],
): Promise<FreeGame[]> {
  const response = await fetch(EPIC_API_URL, {
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) {
    throw new Error(`Epic API retornou HTTP ${response.status}`);
  }
  const payload = (await response.json()) as {
    data?: { Catalog?: { searchStore?: { elements?: EpicElement[] } } };
  };
  const elements = payload?.data?.Catalog?.searchStore?.elements;
  if (!Array.isArray(elements)) {
    throw new Error('Formato inesperado da API da Epic');
  }
  return parseEpicFreeGames(elements, claimedIds, unavailableIds);
}

export async function fetchEpicFreeSales(
  claimedIds: readonly string[],
  unavailableIds: readonly string[],
): Promise<FreeGame[]> {
  const elements: EpicElement[] = [];
  for (let page = 0; page < 3; page++) {
    const res = await fetch(EPIC_GRAPHQL_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: EPIC_FREE_SALES_QUERY,
        variables: { count: 40, country: 'US', start: elements.length },
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) break;
    const payload = (await res.json()) as {
      data?: {
        Catalog?: {
          searchStore?: {
            elements?: EpicElement[];
            paging?: { total?: number };
          };
        };
      };
    };
    const batch = payload?.data?.Catalog?.searchStore?.elements;
    if (!Array.isArray(batch) || batch.length === 0) break;
    elements.push(...batch);
    const total = payload?.data?.Catalog?.searchStore?.paging?.total ?? elements.length;
    if (elements.length >= total) break;
  }
  return parseEpicFreeSales(elements, claimedIds, unavailableIds);
}

interface MobilePurchase {
  purchaseType?: string;
  purchaseStateEffectiveDate?: string;
  discount?: { discountEndDate?: string };
}

interface MobileOffer {
  content?: {
    title?: string;
    mapping?: { slug?: string };
    media?: { card16x9?: { imageSrc?: string }; appIcon?: { imageSrc?: string } };
    purchase?: MobilePurchase[];
  };
}

export async function fetchEpicMobileGames(
  platform: 'android' | 'ios',
  claimedIds: readonly string[],
  unavailableIds: readonly string[],
  now = new Date(),
): Promise<FreeGame[]> {
  const params = new URLSearchParams({
    count: '10',
    country: 'US',
    locale: 'en',
    platform,
    start: '0',
    store: 'EGS',
  });
  const url = `https://egs-platform-service.store.epicgames.com/api/v2/public/discover/home?${params}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) {
    throw new Error(`Epic Mobile (${platform}) retornou HTTP ${res.status}`);
  }
  const payload = (await res.json()) as {
    data?: Array<{ type?: string; offers?: MobileOffer[] }>;
  };
  const modules = payload?.data ?? [];
  const claimedSet = new Set(claimedIds);
  const unavailableSet = new Set(unavailableIds);
  const label = platform === 'android' ? 'Android' : 'iOS';
  const results: FreeGame[] = [];

  for (const mod of modules) {
    if (mod.type !== 'freeGame' || !Array.isArray(mod.offers)) continue;
    for (const offer of mod.offers) {
      const slug = offer.content?.mapping?.slug?.trim();
      const title = offer.content?.title?.trim();
      const purchases = [...(offer.content?.purchase ?? [])].sort((a, b) => {
        const ta = new Date(a.purchaseStateEffectiveDate ?? 0).getTime() || 0;
        const tb = new Date(b.purchaseStateEffectiveDate ?? 0).getTime() || 0;
        return ta - tb;
      });
      if (!slug || !title || purchases.length === 0) continue;

      const started = purchases.filter(
        (p) => (new Date(p.purchaseStateEffectiveDate ?? 0).getTime() || 0) <= now.getTime(),
      ).length;
      const idx = Math.max(started - 1, 0);
      const current = purchases[idx];
      if (current?.purchaseType !== 'Claim') continue;

      const id = `epic:p/${slug}`;
      let status: FreeGame['status'] = 'available';
      if (claimedSet.has(id)) status = 'claimed';
      else if (unavailableSet.has(id)) status = 'unavailable';

      const next = purchases[idx + 1];
      const endDate = current.discount?.discountEndDate ?? next?.purchaseStateEffectiveDate;

      results.push({
        id,
        title: `${title} (${label})`,
        itemKind: 'game',
        redeemPlatform: 'epic',
        platformLabel: `Epic ${label}`,
        subtitle: `Epic Mobile (${label}) · Jogo completo`,
        store: 'epic',
        url: `https://store.epicgames.com/en-US/p/${slug}?lang=en-US`,
        imageUrl:
          offer.content?.media?.card16x9?.imageSrc ??
          offer.content?.media?.appIcon?.imageSrc ??
          '',
        status,
        endDate,
      });
    }
  }

  return results;
}

export function deduplicateGames(games: FreeGame[]): FreeGame[] {
  const map = new Map<string, FreeGame>();
  for (const g of games) {
    if (!map.has(g.id)) {
      map.set(g.id, g);
    }
  }
  return Array.from(map.values());
}
