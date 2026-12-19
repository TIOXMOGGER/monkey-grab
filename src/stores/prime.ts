import { classifyGameGenres } from '../shared/genres';
import { assertTrustedCookieResponse } from '../shared/security';
import type { FreeGame, LoginStatus, RedeemPlatform } from '../shared/types';

export const PRIME_CLAIMS_URL = 'https://luna.amazon.com/claims/home';
export const PRIME_LOGIN_URL = 'https://luna.amazon.com/claims/home';
export const LUNA_ORIGIN = 'https://luna.amazon.com';

export const LUNA_HOSTS = [
  'luna.amazon.com',
  'luna.amazon.com.br',
  'luna.amazon.ca',
  'luna.amazon.co.uk',
  'luna.amazon.de',
  'luna.amazon.es',
  'luna.amazon.fr',
  'luna.amazon.it',
  'luna.amazon.nl',
  'luna.amazon.pl',
  'luna.amazon.se',
] as const;

export type PrimeExternalPlatform = 'Epic' | 'GOG' | 'Windows' | 'AmazonGames' | 'Legacy';

const SLUG_SUFFIXES: Array<[PrimeExternalPlatform, string]> = [
  ['Epic', '-epic'],
  ['GOG', '-gog'],
  ['Windows', '-microsoft'],
  ['AmazonGames', '-aga'],
  ['Legacy', '-legacy'],
];

const PLATFORM_REDEEM_MAP: Record<PrimeExternalPlatform, { redeem: RedeemPlatform; short: string }> = {
  Epic: { redeem: 'epic', short: 'Epic' },
  GOG: { redeem: 'gog', short: 'GOG' },
  Windows: { redeem: 'microsoft', short: 'Microsoft' },
  AmazonGames: { redeem: 'amazon', short: 'Amazon' },
  Legacy: { redeem: 'other', short: 'Legacy' },
};

export const PRIME_COLLECTED_LABELS = new Set([
  'collected',
  'coletado',
  'recolhido',
  'resgatado',
  'obtenido',
  'reclamado',
  'récupéré',
  'eingesammelt',
  'abgeholt',
  'raccolto',
  'riscattato',
  'geclaimd',
  'zebrane',
  'odebrano',
  'hämtat',
  'toplandı',
  'alındı',
  'получено',
  'отримано',
  'đã nhận',
  'รับแล้ว',
  'تم الحصول عليها',
  '入手済み',
  '획득함',
  '수령함',
  '已领取',
  '已領取',
]);

export function detectPrimeExternalPlatform(urlOrPath: string): PrimeExternalPlatform | null {
  const slug = urlOrPath.split('/claims/')[1]?.split('/dp/')[0]?.split('?')[0] ?? '';
  for (const [platform, suffix] of SLUG_SUFFIXES) {
    if (slug.endsWith(suffix)) return platform;
  }
  return null;
}

export function isPrimeOfferDetailsPath(pathname: string): boolean {
  return /\/claims\/[^/]+\/dp\//.test(pathname);
}

const PRIME_CODE_RE =
  /\b[A-Z0-9]{5}(?:-[A-Z0-9]{5}){2,4}|\b(?=[A-Z0-9]*[A-Z])(?=[A-Z0-9]*[0-9])[A-Z0-9]{14,24}\b/;

export function extractPrimeCodeFromStrings(candidates: readonly string[]): string | null {
  for (const text of candidates) {
    const match = PRIME_CODE_RE.exec(text);
    if (match?.[0]) return match[0];
  }
  return null;
}

const FREE_GAMES_QUERY = `query PrimeFreeGames($pageSize: Int) {
  currentUser { isSignedIn isAmazonPrime isTwitchPrime }
  games: items(collectionType: FREE_GAMES, pageSize: $pageSize) {
    items {
      id isFGWP isDirectEntitlement
      assets { title externalClaimLink cardMedia { defaultMedia { src1x } } }
      offers { id endTime offerSelfConnection { eligibility { offerState isClaimed canClaim } } }
    }
  }
}`;

export function extractPrimeCsrfToken(html: string): string | null {
  const input = html.match(/<input[^>]*name=["']csrf-key["'][^>]*>/i)?.[0];
  return input?.match(/value=["']([^"']+)["']/i)?.[1] ?? null;
}

function asObj(v: unknown): Record<string, unknown> | null {
  return typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : null;
}

function toLunaClaimLink(externalClaimLink: string, landedOrigin: string): string | null {
  try {
    const path = new URL(externalClaimLink).pathname.replace(/^\/claims/, '').replace(/\/$/, '');
    return /^\/[^/]+\/dp\/[^/]+$/.test(path) ? `${landedOrigin}/claims${path}` : null;
  } catch {
    return null;
  }
}

export async function ensurePrimeOriginRules(): Promise<void> {
  if (!chrome.declarativeNetRequest?.updateSessionRules) return;
  const extensionHost = new URL(chrome.runtime.getURL('/')).hostname;
  const baseRuleId = 4100;
  const rules = LUNA_HOSTS.map((host, idx) => ({
    id: baseRuleId + idx,
    priority: 1,
    action: {
      type: 'modifyHeaders' as chrome.declarativeNetRequest.RuleActionType,
      requestHeaders: [
        {
          header: 'origin',
          operation: 'set' as chrome.declarativeNetRequest.HeaderOperation,
          value: `https://${host}`,
        },
      ],
    },
    condition: {
      urlFilter: `|https://${host}/graphql|`,
      initiatorDomains: [extensionHost],
      resourceTypes: ['xmlhttprequest' as chrome.declarativeNetRequest.ResourceType],
      requestMethods: ['post' as chrome.declarativeNetRequest.RequestMethod],
    },
  }));

  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: rules.map((r) => r.id),
    addRules: rules,
  });
}

export interface PrimeDirectLookupResult {
  games: FreeGame[];
  login: LoginStatus;
  noPrime: boolean;
}

export function parsePrimeGraphqlResponse(
  payload: unknown,
  claimedIds: readonly string[] = [],
  landedOrigin = LUNA_ORIGIN,
): PrimeDirectLookupResult {
  const data = asObj(asObj(payload)?.data);
  const items = asObj(data?.games)?.items;
  if (!Array.isArray(items)) {
    throw new Error('Formato inesperado na resposta GraphQL do Prime Gaming');
  }

  const user = asObj(data?.currentUser);
  let login: LoginStatus = 'unknown';
  let noPrime = false;
  if (user?.isSignedIn === false) {
    login = 'logged_out';
  } else if (user?.isSignedIn === true) {
    login = 'logged_in';
    if (user.isAmazonPrime === false && user.isTwitchPrime === false) {
      noPrime = true;
    }
  }

  const claimedSet = new Set(claimedIds);
  const seen = new Set<string>();
  const games: FreeGame[] = [];
  let anyCanClaim = false;

  for (const raw of items) {
    const item = asObj(raw);
    const assets = asObj(item?.assets);
    const title = typeof assets?.title === 'string' ? assets.title.trim() : '';
    if (!item || !title) continue;

    const claimLink =
      typeof assets?.externalClaimLink === 'string'
        ? toLunaClaimLink(assets.externalClaimLink, landedOrigin)
        : null;
    const isDirect = item.isDirectEntitlement === true && !claimLink;
    const fullUrl = claimLink ?? `${landedOrigin}/claims/home`;

    const extPlatform: PrimeExternalPlatform | null = claimLink
      ? detectPrimeExternalPlatform(claimLink)
      : isDirect
        ? 'AmazonGames'
        : null;

    const slugKey = claimLink
      ? claimLink.split('/claims/')[1]?.split('?')[0]?.replace(/\/$/, '') ??
        title.toLowerCase().replace(/[^a-z0-9]+/g, '-')
      : `internal-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;

    const id = `prime:${slugKey}`;
    if (seen.has(id)) continue;
    seen.add(id);

    const img = asObj(asObj(assets?.cardMedia)?.defaultMedia)?.src1x;
    const offers = Array.isArray(item.offers) ? item.offers : [];

    const parsedOffers: Array<{ isLive: boolean; isClaimed: boolean; canClaim: boolean; endTime?: string }> = [];
    for (const rawOffer of offers) {
      const offer = asObj(rawOffer);
      const elig = asObj(asObj(offer?.offerSelfConnection)?.eligibility);
      if (!elig) continue;
      if (elig.canClaim === true) anyCanClaim = true;
      parsedOffers.push({
        isLive: elig.offerState === 'LIVE',
        isClaimed: elig.isClaimed === true,
        canClaim: elig.canClaim === true,
        endTime: typeof offer?.endTime === 'string' ? offer.endTime : undefined,
      });
    }

    const liveOffers = parsedOffers.filter((o) => o.isLive);
    const relevantOffers = liveOffers.length > 0 ? liveOffers : parsedOffers;

    let isClaimed = relevantOffers.some((o) => o.isClaimed);
    let endDate: string | undefined;
    for (const o of relevantOffers) {
      if (!endDate && o.endTime) {
        const d = new Date(o.endTime);
        if (!Number.isNaN(d.getTime())) endDate = d.toISOString();
      }
    }

    if (claimedSet.has(id)) isClaimed = true;
    const mapped = extPlatform
      ? PLATFORM_REDEEM_MAP[extPlatform]
      : { redeem: 'amazon' as RedeemPlatform, short: 'Amazon' };
    const isDlc = /\b(?:dlc|pack|bundle\s+pack|starter|edition\s+upgrade|loot)\b/i.test(title);
    const genres = classifyGameGenres({ texts: [title, slugKey.replace(/[-_/]+/g, ' ')] });

    games.push({
      id,
      title,
      itemKind: isDlc ? 'dlc' : 'game',
      ...(genres.length > 0 ? { genres } : {}),
      redeemPlatform: mapped.redeem,
      platformLabel: mapped.short,
      subtitle: `${mapped.short} · ${isDlc ? 'DLC / Conteúdo extra' : 'Jogo completo'}`,
      store: 'prime',
      url: fullUrl,
      imageUrl: typeof img === 'string' ? img : '',
      status: isClaimed ? 'claimed' : 'available',
      endDate,
      meta: extPlatform ?? 'internal',
    });
  }

  if (anyCanClaim) noPrime = false;
  return { games, login, noPrime };
}

export async function fetchPrimeOffersDirect(
  claimedIds: readonly string[],
): Promise<PrimeDirectLookupResult> {
  await ensurePrimeOriginRules();

  const pageRes = await fetch(PRIME_CLAIMS_URL, {
    credentials: 'include',
    signal: AbortSignal.timeout(15_000),
  });
  assertTrustedCookieResponse(pageRes, 'prime');
  if (!pageRes.ok) {
    throw new Error(`Luna claims retornou HTTP ${pageRes.status}`);
  }

  let landedOrigin = LUNA_ORIGIN;
  if (pageRes.url) {
    const host = new URL(pageRes.url).host;
    if (!(LUNA_HOSTS as readonly string[]).includes(host)) {
      throw new Error('Redirecionamento Prime Gaming fora dos domínios oficiais bloqueado');
    }
    landedOrigin = `https://${host}`;
  }

  const csrfToken = extractPrimeCsrfToken(await pageRes.text());
  if (!csrfToken) {
    throw new Error('Token CSRF não encontrado na página do Prime Gaming');
  }

  const gqlRes = await fetch(`${landedOrigin}/graphql`, {
    method: 'POST',
    credentials: 'include',
    signal: AbortSignal.timeout(15_000),
    headers: {
      'content-type': 'application/json',
      'csrf-token': csrfToken,
      'client-id': 'CarboniteApp',
      'prime-gaming-language': 'en-US',
    },
    body: JSON.stringify({
      operationName: 'PrimeFreeGames',
      variables: { pageSize: 999 },
      query: FREE_GAMES_QUERY,
    }),
  });
  assertTrustedCookieResponse(gqlRes, 'prime');

  if (!gqlRes.ok) {
    throw new Error(`GraphQL Prime Gaming retornou HTTP ${gqlRes.status}`);
  }

  const json = (await gqlRes.json()) as unknown;
  return parsePrimeGraphqlResponse(json, claimedIds, landedOrigin);
}
