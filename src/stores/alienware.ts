import { classifyGameGenres } from '../shared/genres';
import { assertTrustedCookieResponse } from '../shared/security';
import type { FreeGame, ItemKind, LoginStatus, RedeemPlatform } from '../shared/types';

export const ALIENWARE_ORIGIN = 'https://www.alienwarearena.com';
export const ALIENWARE_LOGIN_URL = 'https://www.alienwarearena.com/login';
export const ALIENWARE_ESI_GIVEAWAY_URL =
  'https://www.alienwarearena.com/esi/featured-tile-data/Giveaway';
export const ALIENWARE_USER_KEYS_URL = 'https://www.alienwarearena.com/giveaways/keys';
export const ALIENWARE_CONTROL_CENTER_URL = 'https://www.alienwarearena.com/control-center';

export interface AlienwareEsiItem {
  id?: number | string;
  title?: string;
  image?: string;
  url?: string;
  upvotes?: number;
  upVotes?: number;
  points?: number;
  userHasEntered?: boolean;
  contentType?: string;
  instructions?: string;
  description?: string;
  subtitle?: string;
  isCommunityGiveaway?: boolean;
}

export interface AlienwareEsiPayload extends AlienwareEsiItem {
  data?: AlienwareEsiItem[];
}

export interface AlienwareAssignedKey {
  giveaway_id?: number | string;
  value?: string;
}

function normalizeAlienwareUrl(rawUrl: string): string {
  try {
    return new URL(rawUrl, ALIENWARE_ORIGIN).toString();
  } catch {
    return `${ALIENWARE_ORIGIN}/ucf/Giveaway`;
  }
}

function stripHtml(raw: string): string {
  return raw
    .replace(/&nbsp;/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractAlienwareArpCost(text: string, pointsField?: number): number | undefined {
  const clean = stripHtml(text);
  const match =
    /requires\s+(?:redeeming\s+)?(\d[\d,]*)\s*arp/i.exec(clean) ??
    /spend\s+(\d[\d,]*)\s*arp\s+to\s+claim/i.exec(clean) ??
    /cost\s*:\s*(\d[\d,]*)\s*arp/i.exec(clean);
  if (match?.[1]) {
    const num = Number(match[1].replace(/,/g, ''));
    if (Number.isFinite(num) && num > 0) return num;
  }
  if (typeof pointsField === 'number' && pointsField > 0) {
    return pointsField;
  }
  return undefined;
}

export function detectAlienwarePlatform(
  title: string,
  instructionsHtml: string,
): { redeemPlatform: RedeemPlatform; platformLabel: string } {
  const lowerTitle = title.toLowerCase();
  const lowerInstr = instructionsHtml.toLowerCase();

  if (
    lowerInstr.includes('steam://open/activateproduct') ||
    lowerInstr.includes('activate a product on steam') ||
    /\bsteam\s+(?:game|key|playtest|dlc)\b/i.test(title)
  ) {
    return { redeemPlatform: 'steam', platformLabel: 'Steam' };
  }
  if (lowerInstr.includes('epicgames.com') || /\bepic\s+games\b/i.test(title)) {
    return { redeemPlatform: 'epic', platformLabel: 'Epic' };
  }
  if (lowerInstr.includes('gog.com/redeem') || /\bgog\.com\b/i.test(lowerInstr)) {
    return { redeemPlatform: 'gog', platformLabel: 'GOG' };
  }
  if (lowerInstr.includes('microsoft.com') || lowerInstr.includes('xbox.com')) {
    return { redeemPlatform: 'microsoft', platformLabel: 'Microsoft' };
  }
  if (
    lowerInstr.includes('worldoftanks') ||
    lowerInstr.includes('worldofwarships') ||
    lowerInstr.includes('wo.ws/') ||
    lowerInstr.includes('wargaming') ||
    lowerTitle.includes('world of tanks') ||
    lowerTitle.includes('world of warships')
  ) {
    return { redeemPlatform: 'other', platformLabel: 'Wargaming' };
  }
  if (
    lowerInstr.includes('enter store') ||
    lowerInstr.includes('in-game') ||
    lowerInstr.includes('inside the game') ||
    lowerInstr.includes('redeem code')
  ) {
    return { redeemPlatform: 'other', platformLabel: 'In-Game' };
  }
  return { redeemPlatform: 'other', platformLabel: 'Site externo' };
}

export function classifyAlienwareItemKind(
  title: string,
  instructionsHtml: string,
  redeemPlatform: RedeemPlatform,
): ItemKind {
  const lower = title.toLowerCase();
  const instrLower = stripHtml(instructionsHtml).toLowerCase();

  if (
    /\b(?:playtest|closed\s+alpha|closed\s+beta|open\s+beta|beta\s+key|alpha\s+key|demo)\b/i.test(
      title,
    )
  ) {
    return 'playtest';
  }

  if (
    /\b(?:dlc|cosmetic|pack|bloodpoints|bonus\s+code|starter|bundle\s+key|flag\s+pack|effect|skin|soundtrack|trial\s+key|day\s+trial|currency|boost|loot|item)\b/i.test(
      lower,
    )
  ) {
    // Exceção apenas se for explicitamente "Steam GameBundle" completo sem ser in-game
    if (!lower.includes('steam game')) {
      return 'dlc';
    }
  }

  // Se não ativa na Steam/Epic/GOG (ex.: código para conta em jogo F2P ou site próprio), classifica como DLC/Item extra
  if (
    redeemPlatform === 'other' &&
    (instrLower.includes('enter store') ||
      instrLower.includes('existing account') ||
      instrLower.includes('create a new') ||
      instrLower.includes('bonus code'))
  ) {
    return 'dlc';
  }

  return 'game';
}

export function parseAlienwareEsiPayload(
  payload: unknown,
  claimedIds: readonly string[] = [],
  unavailableIds: readonly string[] = [],
  assignedKeyMap: ReadonlyMap<string, string> = new Map(),
): FreeGame[] {
  if (!payload || typeof payload !== 'object') return [];
  const root = payload as AlienwareEsiPayload;

  const candidates: AlienwareEsiItem[] = [];
  if (root.id !== undefined && root.url) {
    candidates.push(root);
  }
  if (Array.isArray(root.data)) {
    candidates.push(...root.data);
  }

  const claimedSet = new Set(claimedIds);
  const unavailableSet = new Set(unavailableIds);
  const seen = new Set<string>();
  const games: FreeGame[] = [];

  for (const item of candidates) {
    if (!item || typeof item !== 'object') continue;
    const rawId = item.id !== undefined ? String(item.id).trim() : '';
    const rawUrl = (item.url ?? '').trim();
    const title = (item.title ?? '').replace(/\s+/g, ' ').trim();
    if (!rawId || !rawUrl || !title) continue;
    if (seen.has(rawId)) continue;
    seen.add(rawId);

    const id = `alienware:${rawId}`;
    const instructions = item.instructions ?? '';
    const description = item.description ?? '';
    const { redeemPlatform, platformLabel } = detectAlienwarePlatform(title, instructions);
    const itemKind = classifyAlienwareItemKind(title, instructions, redeemPlatform);
    const arpCost = extractAlienwareArpCost(description, item.points);

    let status: FreeGame['status'] = 'available';
    if (item.userHasEntered === true || claimedSet.has(id) || assignedKeyMap.has(rawId)) {
      status = 'claimed';
    } else if (unavailableSet.has(id)) {
      status = 'unavailable';
    }

    const kindText =
      itemKind === 'playtest' ? 'Playtest' : itemKind === 'dlc' ? 'DLC / Item' : 'Jogo completo';

    const image = (item.image ?? '').trim();
    const genres = classifyGameGenres({
      texts: [title, stripHtml(description), item.subtitle, item.contentType],
    });
    games.push({
      id,
      title,
      itemKind,
      ...(genres.length > 0 ? { genres } : {}),
      redeemPlatform,
      platformLabel,
      arpCost,
      pointsNote: arpCost ? `${arpCost} ARP` : undefined,
      subtitle: `${platformLabel} · ${kindText}${arpCost ? ` · ${arpCost} ARP` : ''}`,
      store: 'alienware',
      url: normalizeAlienwareUrl(rawUrl),
      imageUrl: image ? normalizeAlienwareUrl(image) : '',
      status,
    });
  }

  return games;
}

export interface AlienwarePageDetails {
  arpCost: number;
  keysLeft?: number;
  requiredTier?: number;
  login: LoginStatus;
  accountInfo?: string;
}

export function parseAlienwareGiveawayPageHtml(html: string): AlienwarePageDetails {
  // Extrai custo exato em pontos ARP ("Requires 1000 ARP to claim" / "Spend 1000 ARP to claim this key?")
  const arpMatch =
    /requires\s+(?:redeeming\s+)?(\d[\d,]*)\s*arp\b/i.exec(html) ??
    /spend\s+(\d[\d,]*)\s*arp\s+to\s+claim/i.exec(html) ??
    /cost\s*:\s*(\d[\d,]*)\s*arp\b/i.exec(html);
  const parsedArp = arpMatch?.[1] ? Number(arpMatch[1].replace(/,/g, '')) : 0;
  const arpCost = Number.isFinite(parsedArp) && parsedArp > 0 ? parsedArp : 0;

  // Detecta sessão e saldo/tier de ARP caso autenticado
  let login: LoginStatus = 'unknown';
  const loginVar = /\buser_is_logged_in\s*=\s*(true|false)\b/i.exec(html);
  if (loginVar?.[1]?.toLowerCase() === 'true') {
    login = 'logged_in';
  } else if (loginVar?.[1]?.toLowerCase() === 'false') {
    login = 'logged_out';
  }

  let accountInfo: string | undefined;
  if (login === 'logged_in') {
    const tierMatch = /\barp_tier\s*=\s*(\d+)\b/i.exec(html);
    const balMatch =
      /class=["'][^"']*(?:um-arp-total|user-profile__arp|nav-arp-count)[^"']*["'][^>]*>\s*([\d,.\s]+)\s*</i.exec(
        html,
      );
    const parts: string[] = [];
    if (balMatch?.[1]) {
      const digits = balMatch[1].replace(/[^0-9]/g, '');
      if (digits) parts.push(`${Number(digits)} ARP`);
    }
    if (tierMatch?.[1]) {
      parts.push(`Tier ${Number(tierMatch[1])}`);
    }
    if (parts.length > 0) {
      accountInfo = parts.join(' · ');
    }
  }

  // Extrai estoque de chaves no país do usuário e Tier mínimo exigido a partir de countryKeys
  let keysLeft: number | undefined;
  let requiredTier: number | undefined;
  const countryMatch = /\buser_country\s*=\s*['"]([A-Z]{2})['"]/i.exec(html);
  const ckMatch = /\bcountryKeys\s*=\s*(\{[^\n;]+\})\s*;/.exec(html);
  if (ckMatch?.[1]) {
    try {
      const ckMap = JSON.parse(ckMatch[1]) as Record<
        string,
        Record<string, number> | unknown[]
      >;
      const preferredCountry = countryMatch?.[1]?.toUpperCase();
      const pool =
        (preferredCountry && preferredCountry in ckMap ? ckMap[preferredCountry] : undefined) ??
        ckMap.BR ??
        ckMap.US ??
        Object.values(ckMap)[0];

      if (Array.isArray(pool)) {
        if (pool.length === 0) {
          keysLeft = 0;
        }
      } else if (pool && typeof pool === 'object') {
        const positiveTiers: number[] = [];
        const positiveCounts: number[] = [];
        for (const [tierKey, countVal] of Object.entries(pool)) {
          const count = Number(countVal);
          const tierNum = Number(tierKey);
          if (Number.isFinite(count) && count > 0) {
            positiveCounts.push(count);
            if (Number.isFinite(tierNum) && tierNum > 0) {
              positiveTiers.push(tierNum);
            }
          }
        }
        if (positiveCounts.length === 0) {
          keysLeft = 0;
        } else {
          keysLeft = Math.max(...positiveCounts);
          if (positiveTiers.length > 0) {
            requiredTier = Math.min(...positiveTiers);
          }
        }
      }
    } catch {
      // Ignorar caso o layout de countryKeys mude
    }
  }

  return {
    arpCost,
    keysLeft,
    requiredTier,
    login,
    accountInfo,
  };
}

export interface AlienwareFetchResult {
  games: FreeGame[];
  assignedKeys: Array<{ giveawayId: string; code: string }>;
  login: LoginStatus;
  accountInfo?: string;
}

export async function fetchAlienwareGiveaways(
  claimedIds: readonly string[],
  unavailableIds: readonly string[],
): Promise<AlienwareFetchResult> {
  const res = await fetch(ALIENWARE_ESI_GIVEAWAY_URL, {
    credentials: 'include',
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) {
    throw new Error(`Alienware Arena retornou HTTP ${res.status}`);
  }
  assertTrustedCookieResponse(res, 'alienware');
  const data = (await res.json()) as unknown;

  // Tenta sincronizar chaves já atribuídas na conta via /giveaways/keys
  const assignedKeyMap = new Map<string, string>();
  const assignedKeys: Array<{ giveawayId: string; code: string }> = [];
  try {
    const keysRes = await fetch(ALIENWARE_USER_KEYS_URL, {
      credentials: 'include',
      headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
      signal: AbortSignal.timeout(8_000),
    });
    if (keysRes.ok) {
      assertTrustedCookieResponse(keysRes, 'alienware');
      const list = (await keysRes.json().catch(() => null)) as AlienwareAssignedKey[] | null;
      if (Array.isArray(list)) {
        for (const entry of list) {
          const gid = entry.giveaway_id !== undefined ? String(entry.giveaway_id).trim() : '';
          const code = (entry.value ?? '').replace(/\\r|\\n/g, ' ').trim();
          if (gid && code) {
            assignedKeyMap.set(gid, code);
            assignedKeys.push({ giveawayId: gid, code });
          }
        }
      }
    }
  } catch {
    // Opcional quando deslogado
  }

  const baseGames = parseAlienwareEsiPayload(data, claimedIds, unavailableIds, assignedKeyMap);

  // Enriquecer cada giveaway com o custo real em pontos ARP, chaves restantes e Tier exigido (lotes de 5)
  let detectedLogin: LoginStatus = assignedKeys.length > 0 ? 'logged_in' : 'unknown';
  let detectedAccountInfo: string | undefined;
  const enrichedGames = [...baseGames];
  const CONCURRENCY = 5;

  for (let start = 0; start < enrichedGames.length; start += CONCURRENCY) {
    const slice = enrichedGames.slice(start, start + CONCURRENCY);
    await Promise.all(
      slice.map(async (game, offset) => {
        const idx = start + offset;
        try {
          const pageRes = await fetch(game.url, {
            credentials: 'include',
            headers: { Accept: 'text/html' },
            signal: AbortSignal.timeout(10_000),
          });
          if (!pageRes.ok) return;
          assertTrustedCookieResponse(pageRes, 'alienware');
          const html = await pageRes.text();
          const details = parseAlienwareGiveawayPageHtml(html);

          if (details.login !== 'unknown' && detectedLogin === 'unknown') {
            detectedLogin = details.login;
          }
          if (details.accountInfo && !detectedAccountInfo) {
            detectedAccountInfo = details.accountInfo;
          }

          const arpCost = details.arpCost;
          const pointsNote = arpCost > 0 ? `${arpCost} ARP` : '0 ARP (Grátis)';
          const nextStatus: FreeGame['status'] =
            game.status === 'claimed'
              ? 'claimed'
              : details.keysLeft === 0
                ? 'unavailable'
                : game.status;

          enrichedGames[idx] = {
            ...game,
            arpCost,
            pointsNote,
            keysLeft: details.keysLeft,
            requiredTier: details.requiredTier,
            status: nextStatus,
          };
        } catch {
          // Mantém dados básicos do ESI se uma página individual oscilar
        }
      }),
    );
  }

  return {
    games: enrichedGames,
    assignedKeys,
    login: detectedLogin,
    accountInfo: detectedAccountInfo,
  };
}
