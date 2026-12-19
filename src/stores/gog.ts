import { classifyGameGenres } from '../shared/genres';
import { assertTrustedCookieResponse } from '../shared/security';
import type { FreeGame, LoginStatus } from '../shared/types';

export const GOG_HOMEPAGE_URL = 'https://www.gog.com/en/';
export const GOG_STATUS_URL = 'https://www.gog.com/giveaway/status';
export const GOG_CLAIM_URL = 'https://www.gog.com/giveaway/claim';
export const GOG_REDEEM_URL = 'https://www.gog.com/en/redeem';
export const GOG_OWNED_GAMES_URL = 'https://www.gog.com/user/data/games';
export const GOG_LOGIN_URL = 'https://www.gog.com/en/';

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function readStr(obj: Record<string, unknown>, keys: string[]): string {
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return '';
}

function titleFromSlug(slug: string): string {
  return slug
    .split(/[_-]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

export function parseGogGiveawayFromHtml(html: string, now = new Date()): FreeGame | null {
  const match = html.match(
    /<script id="gogcom-store-state" type="application\/json">([\s\S]*?)<\/script>/,
  );
  if (!match?.[1]) return null;

  let state: Record<string, unknown>;
  try {
    state = JSON.parse(match[1]) as Record<string, unknown>;
  } catch {
    return null;
  }

  let sections: Array<Record<string, unknown>> = [];
  for (const [key, entry] of Object.entries(state)) {
    const cleanKey = key.split('?')[0];
    if (!/\/v1\/pages\/[^/]+$/.test(cleanKey)) continue;
    const body = asRecord(asRecord(entry)?.body);
    if (Array.isArray(body?.sections)) {
      sections = body.sections
        .map(asRecord)
        .filter((s): s is Record<string, unknown> => s !== null);
      break;
    }
  }

  // GOG usa sectionType: "GIVEAWAY_SECTION" e sectionId (mantemos fallback para type / id)
  const giveawaySection = sections.find(
    (s) => s.sectionType === 'GIVEAWAY_SECTION' || s.type === 'GIVEAWAY_SECTION',
  );
  if (!giveawaySection) return null;

  const sectionId = readStr(giveawaySection, ['sectionId', 'id']);
  const sectionKey = sectionId
    ? Object.keys(state).find((k) => k.split('?')[0].endsWith(`/sections/${sectionId}`))
    : undefined;
  const sectionBody = sectionKey ? asRecord(asRecord(state[sectionKey])?.body) : null;
  const props =
    asRecord(sectionBody?.properties) ?? asRecord(giveawaySection.properties) ?? sectionBody;
  if (!props) return null;

  const endDateRaw = readStr(props, ['endDate']);
  let endDate: string | undefined;
  if (endDateRaw) {
    const parsedEnd = Date.parse(endDateRaw);
    if (!Number.isNaN(parsedEnd)) {
      if (parsedEnd <= now.getTime()) return null;
      endDate = new Date(parsedEnd).toISOString();
    }
  }

  const product = asRecord(props.product) ?? props;
  const slug = readStr(product, ['slug']);
  const title = readStr(product, ['title', 'name']) || titleFromSlug(slug);
  const productUrl = readStr(product, ['url', 'storeUrl']);
  const id = readStr(product, ['id']) || slug || title;
  if (!title) return null;

  const url = productUrl
    ? new URL(productUrl, 'https://www.gog.com').toString()
    : slug
      ? `https://www.gog.com/en/game/${slug}`
      : GOG_HOMEPAGE_URL;

  const imageUrl = readStr(product, ['coverHorizontal', 'image', 'coverVertical', 'boxArtImage']);
  const isDlc = /\b(?:dlc|goodies|artbook|soundtrack|upgrade|pack)\b/i.test(title);
  const rawGogTags = [
    ...(Array.isArray(product.genres) ? product.genres : []),
    ...(Array.isArray(product.tags) ? product.tags : []),
  ].map((entry) => {
    if (typeof entry === 'string') return entry;
    const rec = asRecord(entry);
    return rec ? `${readStr(rec, ['name', 'slug'])}` : '';
  });
  const genres = classifyGameGenres({
    texts: [title, slug.replace(/[_-]+/g, ' '), readStr(product, ['description']), ...rawGogTags],
  });

  return {
    id: `gog:${id}`,
    title,
    itemKind: isDlc ? 'dlc' : 'game',
    ...(genres.length > 0 ? { genres } : {}),
    redeemPlatform: 'gog',
    platformLabel: 'GOG',
    subtitle: isDlc ? 'GOG · DLC / Pacote extra' : 'GOG · Jogo completo (DRM-Free)',
    store: 'gog',
    url,
    imageUrl: imageUrl.startsWith('//') ? `https:${imageUrl}` : imageUrl,
    status: 'available',
    endDate,
  };
}

export interface GogLookupResult {
  game: FreeGame | null;
  login: LoginStatus;
  needsTabClaim: boolean;
}

export async function fetchGogGiveawayDirect(
  claimedIds: readonly string[],
): Promise<GogLookupResult> {
  const homeRes = await fetch(GOG_HOMEPAGE_URL, {
    credentials: 'include',
    signal: AbortSignal.timeout(15_000),
  });
  assertTrustedCookieResponse(homeRes, 'gog');
  if (!homeRes.ok) {
    throw new Error(`GOG retornou HTTP ${homeRes.status}`);
  }
  const html = await homeRes.text();
  const game = parseGogGiveawayFromHtml(html);

  const statusRes = await fetch(GOG_STATUS_URL, {
    credentials: 'include',
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(10_000),
  });
  assertTrustedCookieResponse(statusRes, 'gog');

  // 401 do service worker pode ser falta de cookie SameSite ou usuário deslogado
  if (statusRes.status === 401 || statusRes.status === 403) {
    if (game && claimedIds.includes(game.id)) {
      game.status = 'claimed';
    }
    return {
      game,
      login: 'unknown',
      needsTabClaim: Boolean(game && game.status === 'available'),
    };
  }

  // 404 significa logado, porém nenhum giveaway ativo no momento
  const login: LoginStatus = statusRes.ok || statusRes.status === 404 ? 'logged_in' : 'unknown';

  if (!game) {
    return { game: null, login, needsTabClaim: false };
  }

  let isClaimed = claimedIds.includes(game.id);
  if (statusRes.ok) {
    const body = (await statusRes.json().catch(() => null)) as { isClaimed?: boolean } | null;
    if (body?.isClaimed === true) {
      isClaimed = true;
    }
  }

  game.status = isClaimed ? 'claimed' : 'available';
  return {
    game,
    login,
    needsTabClaim: !isClaimed,
  };
}
