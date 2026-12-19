import { parse } from 'node-html-parser';
import { classifyGameGenres, parseSteamTagIdsAttr } from '../shared/genres';
import { assertTrustedCookieResponse } from '../shared/security';
import type { FreeGame, ItemKind, LoginStatus } from '../shared/types';

export const STEAM_SEARCH_URL =
  'https://store.steampowered.com/search/?sort_by=Price_ASC&maxprice=free&category1=998&specials=1&ndl=1';
export const STEAM_DLC_SEARCH_URL =
  'https://store.steampowered.com/search/?sort_by=Price_ASC&maxprice=free&category1=21&specials=1&ndl=1';
export const STEAM_LOGIN_URL = 'https://store.steampowered.com/login/';
export const STEAM_REGISTER_KEY_URL = 'https://store.steampowered.com/account/registerkey';

export function buildSteamKeyActivationUrl(code: string): string {
  return `${STEAM_REGISTER_KEY_URL}?key=${encodeURIComponent(code.trim())}&l=english`;
}

export function classifySteamKeyError(message: string): { redeemed: boolean; note: string } {
  if (
    /already owns|já possui|ya posee|possède déjà|besitzt .* bereits|posiada już|уже есть|zaten sahip|يمتلك بالفعل|すでに所有|이미 보유|已拥有|已擁有/i.test(
      message,
    )
  ) {
    return { redeemed: true, note: 'Jogo já pertencia à conta Steam' };
  }
  if (
    /already been activated|já foi ativado|ya ha sido activado|déjà été activé|bereits aktiviert|już aktywowany|уже активирован|zaten etkinleştirildi|تم تنشيطه|すでに有効化|이미 등록|已被激活|已被啟動/i.test(
      message,
    )
  ) {
    return { redeemed: false, note: 'Chave já utilizada em outra conta' };
  }
  if (
    /not valid or is not a product code|inválido|no es válido|non valide|ungültig|nieprawidłowy|недействителен|geçersiz|غير صالح|無効|유효하지 않|无效|無效/i.test(
      message,
    )
  ) {
    return { redeemed: false, note: 'Formato não reconhecido pela Steam' };
  }
  if (
    /too many recent activation attempts|muitas tentativas|demasiados intentos|trop de tentatives|zu viele|zbyt wiele|слишком много|çok fazla|محاولات كثيرة|試行回数が多すぎ|시도가 너무 많|尝试次数过多|嘗試次數過多/i.test(
      message,
    )
  ) {
    return { redeemed: false, note: 'Limite temporário de ativações da Steam' };
  }
  if (
    /not available for purchase in this country|indisponível .* país|no está disponible .* país|non disponible .* pays|nicht verfügbar|niedostępny|недоступен .* стране|ülkede kullanılamıyor|غير متوفر في هذا البلد|この国では|국가에서는|国家\/地区不可用|國家\/地區無法使用/i.test(
      message,
    )
  ) {
    return { redeemed: false, note: 'Restrição regional na Steam' };
  }
  if (
    /requires ownership of another product|exige .* outro produto|requiere .* otro producto|nécessite .* autre produit|erfordert .* anderen produkts|wymaga posiadania|требуется наличие|başka bir ürüne sahip|يتطلب امتلاك|別の製品の所有|기본 게임이 필요|需要先拥有|需要先擁有/i.test(
      message,
    )
  ) {
    return { redeemed: false, note: 'Exige o jogo base na Steam' };
  }
  return { redeemed: false, note: message.slice(0, 90) || 'Falha ao ativar na Steam' };
}

/**
 * Executado via chrome.scripting.executeScript({ world: 'MAIN' }) em /account/registerkey.
 * Precisa ser 100% autocontido.
 */
export function registerSteamKeyInMainWorld(): boolean {
  const agree = document.getElementById('accept_ssa') as HTMLInputElement | null;
  const registerFn = (window as unknown as { RegisterProductKey?: () => void }).RegisterProductKey;
  if (!agree || typeof registerFn !== 'function') return false;
  agree.checked = true;
  registerFn();
  return true;
}

function stripQuery(rawUrl: string): string {
  const u = new URL(rawUrl, 'https://store.steampowered.com');
  return `${u.origin}${u.pathname}`;
}

function extractSteamId(cleanUrl: string): string {
  const match = cleanUrl.match(/\/(app|sub|bundle)\/(\d+)/);
  return match ? `steam:${match[1]}/${match[2]}` : `steam:${cleanUrl}`;
}

export function parseSteamLoginFromHtml(html: string): LoginStatus {
  const root = parse(html);
  const globalActions = root.querySelector('#global_actions');
  if (globalActions) {
    return globalActions.querySelector('#account_pulldown') ? 'logged_in' : 'logged_out';
  }
  if (root.querySelector('#account_pulldown')) return 'logged_in';
  if (root.querySelector('a.global_action_link[href*="/login"]')) return 'logged_out';
  return 'unknown';
}

export function parseSteamFreeGames(
  html: string,
  claimedIds: readonly string[] = [],
  itemKind: ItemKind = 'game',
  unavailableIds: readonly string[] = [],
): { games: FreeGame[]; login: LoginStatus } {
  const root = parse(html);
  const login = parseSteamLoginFromHtml(html);
  const container = root.querySelector('div#search_result_container');
  if (!container) {
    return { games: [], login };
  }

  const claimedSet = new Set(claimedIds);
  const unavailableSet = new Set(unavailableIds);
  const rows = container.querySelectorAll('a.search_result_row');
  const games: FreeGame[] = [];

  for (const row of rows) {
    const discountText = row.querySelector('.discount_pct')?.text?.trim() ?? '';
    const discountAttr = row.querySelector('[data-discount]')?.getAttribute('data-discount') ?? '';
    if (!discountText.includes('-100%') && discountAttr !== '100') continue;

    const href = row.getAttribute('href') ?? '';
    const title = row.querySelector('span.title')?.text?.trim() ?? '';
    if (!href || !title) continue;

    const cleanUrl = stripQuery(href);
    const id = extractSteamId(cleanUrl);
    const isOwned = row.classList.contains('ds_owned') || claimedSet.has(id);
    const isUnavail = !isOwned && unavailableSet.has(id);

    const imgEl = row.querySelector('img');
    const rawImg =
      imgEl?.getAttribute('src')?.trim() ||
      imgEl?.getAttribute('data-src')?.trim() ||
      imgEl?.getAttribute('data-lazy')?.trim() ||
      '';
    const imageUrl = rawImg ? new URL(rawImg, 'https://store.steampowered.com').toString() : '';
    const steamTagIds = parseSteamTagIdsAttr(row.getAttribute('data-ds-tagids'));
    const genres = classifyGameGenres({ steamTagIds, texts: [title] });

    games.push({
      id,
      title,
      itemKind,
      ...(genres.length > 0 ? { genres } : {}),
      redeemPlatform: 'steam',
      platformLabel: 'Steam',
      subtitle: itemKind === 'dlc' ? 'Steam · DLC (-100%)' : 'Steam · Jogo completo (-100%)',
      store: 'steam',
      url: cleanUrl,
      imageUrl,
      status: isOwned ? 'claimed' : isUnavail ? 'unavailable' : 'available',
    });
  }

  return { games, login };
}

export async function fetchSteamFreeGames(
  claimedIds: readonly string[],
  unavailableIds: readonly string[] = [],
): Promise<{ games: FreeGame[]; login: LoginStatus }> {
  const [gamesRes, dlcRes] = await Promise.all([
    fetch(STEAM_SEARCH_URL, {
      credentials: 'include',
      signal: AbortSignal.timeout(20_000),
    }),
    fetch(STEAM_DLC_SEARCH_URL, {
      credentials: 'include',
      signal: AbortSignal.timeout(20_000),
    }).catch(() => null),
  ]);

  if (!gamesRes.ok) {
    throw new Error(`Steam retornou HTTP ${gamesRes.status}`);
  }
  assertTrustedCookieResponse(gamesRes, 'steam');
  if (dlcRes) {
    assertTrustedCookieResponse(dlcRes, 'steam');
  }

  const baseParsed = parseSteamFreeGames(
    await gamesRes.text(),
    claimedIds,
    'game',
    unavailableIds,
  );
  const seen = new Set(baseParsed.games.map((g) => g.id));
  const combined = [...baseParsed.games];

  if (dlcRes && dlcRes.ok) {
    const dlcParsed = parseSteamFreeGames(
      await dlcRes.text(),
      claimedIds,
      'dlc',
      unavailableIds,
    );
    for (const dlc of dlcParsed.games) {
      if (!seen.has(dlc.id)) {
        seen.add(dlc.id);
        combined.push(dlc);
      }
    }
  }

  return { games: combined, login: baseParsed.login };
}

export function extractSteamAppId(url: string): number | null {
  const match = /\/app\/(\d+)/.exec(url);
  return match ? Number(match[1]) : null;
}

export function calculatePositiveReviewPercent(
  totalPositive?: number,
  totalReviews?: number,
): number | null {
  if (!totalReviews || totalReviews <= 0 || totalPositive === undefined) return null;
  return (totalPositive / totalReviews) * 100;
}

export async function meetsSteamReviewThreshold(
  gameUrl: string,
  minPercent: number | null,
): Promise<boolean> {
  if (minPercent === null) return true;
  const appId = extractSteamAppId(gameUrl);
  if (appId === null) return true;

  try {
    const res = await fetch(
      `https://store.steampowered.com/appreviews/${appId}?json=1&language=all&purchase_type=all&num_per_page=0`,
      { signal: AbortSignal.timeout(10_000) },
    );
    if (!res.ok) return true;
    const data = (await res.json()) as {
      query_summary?: { total_positive?: number; total_reviews?: number };
    };
    const pct = calculatePositiveReviewPercent(
      data?.query_summary?.total_positive,
      data?.query_summary?.total_reviews,
    );
    if (pct === null) return false;
    return pct >= minPercent;
  } catch {
    return true;
  }
}

/**
 * Executado via chrome.scripting.executeScript({ world: 'MAIN' }) na aba da Steam.
 * Precisa ser 100% autocontido (sem referências a variáveis de módulo).
 */
export async function addSteamFreeLicenseInMainWorld(
  subId: number,
): Promise<'sent' | 'signed_out' | 'no_form' | 'failed'> {
  const form =
    document.querySelector<HTMLFormElement>(`form[name="add_to_cart_${subId}"]`) ??
    document.querySelector<HTMLFormElement>(`form[name="add_to_account_${subId}"]`);
  const action = form?.getAttribute('action') ?? '';
  if (!form || !action.includes('/freelicense/')) {
    return 'no_form';
  }

  const body = new URLSearchParams();
  for (const [key, value] of new FormData(form)) {
    if (typeof value === 'string') {
      body.append(key, value);
    }
  }

  try {
    const res = await fetch(action, {
      method: 'POST',
      body,
      credentials: 'same-origin',
      signal: AbortSignal.timeout(30_000),
    });
    if (res.redirected && new URL(res.url).pathname.startsWith('/login')) {
      return 'signed_out';
    }
    return res.ok ? 'sent' : 'failed';
  } catch {
    return 'failed';
  }
}

/**
 * Executado via chrome.scripting.executeScript({ world: 'MAIN' }) na página de agecheck da Steam.
 * Precisa ser 100% autocontido.
 */
export function submitSteamAgeCheckInMainWorld(): 'submitted' | 'no_form' {
  const daySelect = document.querySelector<HTMLSelectElement>('#ageDay');
  if (daySelect) daySelect.value = '1';
  const monthSelect = document.querySelector<HTMLSelectElement>('#ageMonth');
  if (monthSelect) monthSelect.value = 'January';
  const yearSelect = document.querySelector<HTMLSelectElement>('#ageYear');
  if (yearSelect) yearSelect.value = '1990';

  const viewBtn = document.querySelector<HTMLElement>(
    '#view_product_page_btn, [onclick*="ViewProductPage"], #agegate_box .btnv6_blue_hoverfade',
  );
  if (viewBtn) {
    viewBtn.click();
    return 'submitted';
  }
  const form = document.querySelector<HTMLFormElement>('#agecheck_form');
  if (form) {
    form.submit();
    return 'submitted';
  }
  return 'no_form';
}
