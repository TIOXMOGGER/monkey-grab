import { classifyGameGenres } from '../shared/genres';
import { assertTrustedCookieResponse } from '../shared/security';
import type { FreeGame, ItemKind, LoginStatus, RedeemPlatform } from '../shared/types';

export const AMD_PROMOTIONS_JSON_URL = 'https://www.amdgaming.com/promotions.json';
export const AMD_PROMOTIONS_PAGE_URL = 'https://www.amdgaming.com/promotions';
export const AMD_MY_LOOT_JSON_URL = 'https://www.amdgaming.com/cp/user-giveaways/me';
export const AMD_SESSION_JSON_URL = 'https://www.amdgaming.com/session/current.json';

export interface AmdStatRequirement {
  statId?: string;
  minPoints?: number;
}

export interface AmdPromotionItem {
  id?: string;
  slug?: string;
  title?: string | null;
  content?: string | null;
  redemptionInstructions?: string | null;
  thumbnailImageUrl?: string | null;
  status?: string | null;
  platform?: string | null;
  requireConnectedAccount?: boolean;
  statRequirements?: AmdStatRequirement[] | null;
  deleted?: boolean;
  keysAvailable?: boolean | number | null;
  featured?: boolean;
}

export interface AmdLootItem {
  giveaway_id?: string;
  giveawayId?: string;
  slug?: string;
  title?: string;
  code?: string;
  key?: string;
}

function stripTags(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

export function detectAmdPlatform(item: AmdPromotionItem): {
  redeemPlatform: RedeemPlatform;
  platformLabel: string;
} {
  const rawPlat = (item.platform ?? '').trim();
  const lowerPlat = rawPlat.toLowerCase();
  const instrLower = (item.redemptionInstructions ?? '').toLowerCase();

  if (
    lowerPlat === 'steam' ||
    instrLower.includes('steam://open/activateproduct') ||
    instrLower.includes('activate a product on steam')
  ) {
    return { redeemPlatform: 'steam', platformLabel: 'Steam' };
  }
  if (lowerPlat.includes('epic') || instrLower.includes('epicgames.com')) {
    return { redeemPlatform: 'epic', platformLabel: 'Epic' };
  }
  if (lowerPlat.includes('gog') || instrLower.includes('gog.com/redeem')) {
    return { redeemPlatform: 'gog', platformLabel: 'GOG' };
  }
  if (lowerPlat.includes('microsoft') || lowerPlat.includes('xbox')) {
    return { redeemPlatform: 'microsoft', platformLabel: 'Microsoft' };
  }
  if (lowerPlat.includes('wargaming')) {
    return { redeemPlatform: 'other', platformLabel: 'Wargaming' };
  }
  if (lowerPlat.includes('discord')) {
    return { redeemPlatform: 'other', platformLabel: 'Discord' };
  }
  return {
    redeemPlatform: 'other',
    platformLabel: rawPlat || 'Site externo',
  };
}

export function classifyAmdItemKind(
  title: string,
  h2Sub: string,
  redeemPlatform: RedeemPlatform,
): ItemKind {
  const combined = `${title} ${h2Sub}`.toLowerCase();
  if (/\b(?:playtest|closed\s+beta|open\s+beta|beta\s+key|alpha\s+key)\b/i.test(combined)) {
    return 'playtest';
  }
  if (
    /\b(?:dlc|pack|kit\s+giveaway|bonus\s+code|holiday\s+ops|nitro|trial|cosmetic|bundle\s+code|starter|skin|loot)\b/i.test(
      combined,
    )
  ) {
    if (!/\bgame\s+key\s+giveaway\b/i.test(combined)) {
      return 'dlc';
    }
  }
  if (redeemPlatform === 'other' && !/\bgame\s+key\b/i.test(combined)) {
    return 'dlc';
  }
  return 'game';
}

export function formatAmdStatRequirements(reqs?: AmdStatRequirement[] | null): string | undefined {
  if (!Array.isArray(reqs) || reqs.length === 0) return undefined;
  const parts = reqs
    .filter((r) => r?.statId && typeof r.minPoints === 'number' && r.minPoints > 0)
    .map((r) => `${r.minPoints} ${r.statId}`);
  return parts.length > 0 ? parts.join(' · ') : undefined;
}

export function extractAmdTitleAndSubtitle(item: AmdPromotionItem): {
  title: string;
  h2Sub: string;
} {
  const content = item.content ?? '';
  const h1Match = /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(content);
  const h2Match = /<h2[^>]*>([\s\S]*?)<\/h2>/i.exec(content);

  const explicitTitle = (item.title ?? '').trim();
  const h1Title = h1Match?.[1] ? stripTags(h1Match[1]) : '';
  const h2Sub = h2Match?.[1] ? stripTags(h2Match[1]) : '';

  const slugFallback = (item.slug ?? 'promo')
    .split('-')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');

  return {
    title: explicitTitle || h1Title || slugFallback,
    h2Sub,
  };
}

export function parseAmdPromotionsPayload(
  payload: unknown,
  claimedIds: readonly string[] = [],
  unavailableIds: readonly string[] = [],
  claimedGiveawayUuids: ReadonlySet<string> = new Set(),
): FreeGame[] {
  const items = (payload as { items?: unknown[] } | null)?.items;
  if (!Array.isArray(items)) return [];

  const claimedSet = new Set(claimedIds);
  const unavailableSet = new Set(unavailableIds);
  const games: FreeGame[] = [];

  for (const raw of items) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as AmdPromotionItem;
    if (item.deleted) continue;
    if (item.status && item.status !== 'active') continue;
    const slug = (item.slug ?? '').trim();
    if (!slug) continue;

    const id = `amdgaming:${slug}`;
    const uuid = (item.id ?? '').trim();
    const { title, h2Sub } = extractAmdTitleAndSubtitle(item);
    const { redeemPlatform, platformLabel } = detectAmdPlatform(item);
    const itemKind = classifyAmdItemKind(title, h2Sub, redeemPlatform);
    const pointsNote = formatAmdStatRequirements(item.statRequirements);

    const outOfKeys =
      item.keysAvailable === false ||
      (typeof item.keysAvailable === 'number' && item.keysAvailable <= 0);

    let status: FreeGame['status'] = 'available';
    if (claimedSet.has(id) || (uuid && claimedGiveawayUuids.has(uuid))) {
      status = 'claimed';
    } else if (unavailableSet.has(id) || outOfKeys) {
      status = 'unavailable';
    }

    const kindLabel =
      itemKind === 'playtest' ? 'Playtest' : itemKind === 'dlc' ? 'DLC / Bônus' : 'Jogo completo';
    const subParts = [platformLabel, kindLabel, pointsNote ? `Requer ${pointsNote}` : ''].filter(
      Boolean,
    );

    const genres = classifyGameGenres({
      texts: [title, h2Sub, stripTags(item.content ?? ''), slug.replace(/[-_]+/g, ' ')],
    });

    games.push({
      id,
      title,
      itemKind,
      ...(genres.length > 0 ? { genres } : {}),
      redeemPlatform,
      platformLabel,
      pointsNote,
      subtitle: subParts.join(' · '),
      store: 'amdgaming',
      url: `https://www.amdgaming.com/promotions/${encodeURIComponent(slug)}`,
      imageUrl: (item.thumbnailImageUrl ?? '').trim(),
      status,
      meta: uuid || undefined,
    });
  }

  return games;
}

export interface AmdFetchResult {
  games: FreeGame[];
  login: LoginStatus;
  lootKeys: Array<{ giveawayId?: string; title: string; code: string }>;
}

export async function fetchAmdGamingPromotions(
  claimedIds: readonly string[],
  unavailableIds: readonly string[],
): Promise<AmdFetchResult> {
  const res = await fetch(AMD_PROMOTIONS_JSON_URL, {
    credentials: 'include',
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) {
    throw new Error(`AMD Gaming retornou HTTP ${res.status}`);
  }
  assertTrustedCookieResponse(res, 'amdgaming');
  const data = (await res.json()) as unknown;

  let login: LoginStatus = 'unknown';
  const claimedUuids = new Set<string>();
  const lootKeys: Array<{ giveawayId?: string; title: string; code: string }> = [];

  try {
    const sessionRes = await fetch(AMD_SESSION_JSON_URL, {
      credentials: 'include',
      headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
      signal: AbortSignal.timeout(8_000),
    });
    if (sessionRes.ok) {
      assertTrustedCookieResponse(sessionRes, 'amdgaming');
      login = 'logged_in';
      const lootRes = await fetch(AMD_MY_LOOT_JSON_URL, {
        credentials: 'include',
        headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
        signal: AbortSignal.timeout(8_000),
      });
      if (lootRes.ok) {
        assertTrustedCookieResponse(lootRes, 'amdgaming');
        const lootData = (await lootRes.json().catch(() => null)) as { items?: AmdLootItem[] } | null;
        for (const entry of lootData?.items ?? []) {
          const gid = entry.giveaway_id ?? entry.giveawayId;
          if (gid) claimedUuids.add(gid);
          const code = (entry.code ?? entry.key ?? '').trim();
          if (code) {
            lootKeys.push({
              giveawayId: gid,
              title: entry.title?.trim() || 'AMD Gaming Key',
              code,
            });
          }
        }
      }
    }
  } catch {
    // Opcional
  }

  const games = parseAmdPromotionsPayload(data, claimedIds, unavailableIds, claimedUuids);
  return { games, login, lootKeys };
}
