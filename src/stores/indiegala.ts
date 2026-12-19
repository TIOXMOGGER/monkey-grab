import { parse } from 'node-html-parser';
import { classifyGameGenres } from '../shared/genres';
import { assertTrustedCookieResponse } from '../shared/security';
import type { FreeGame, LoginStatus } from '../shared/types';

export const INDIEGALA_ORIGIN = 'https://www.indiegala.com';
export const INDIEGALA_FREEBIES_URL = 'https://freebies.indiegala.com/';
export const INDIEGALA_WHEEL_URL = 'https://www.indiegala.com/';
export const INDIEGALA_LIBRARY_URL = 'https://www.indiegala.com/library';
export const INDIEGALA_LOGIN_URL = 'https://www.indiegala.com/login';

const PRODUCT_ID_RE = /\/imgs\/devs\/freebies\/products\/([0-9a-f-]{36})\//i;

export function extractIndieGalaProductId(source: string): string | null {
  const match = PRODUCT_ID_RE.exec(source);
  return match?.[1] ?? null;
}

/**
 * Seletores reais da IndieGala:
 * - freebies.indiegala.com renderiza .header-top-user em todas as páginas,
 *   com .header-top-notlogged dentro dele apenas quando desconectado.
 * - www.indiegala.com injeta #main-menu-user > .logged quando logado.
 */
export function parseIndieGalaLoginFromHtml(html: string): LoginStatus {
  const root = parse(html);
  const topUser = root.querySelector('.header-top-user');
  if (topUser) {
    return topUser.querySelector('.header-top-notlogged') ? 'logged_out' : 'logged_in';
  }
  if (root.querySelector('#main-menu-user > .logged')) {
    return 'logged_in';
  }
  return 'unknown';
}

export function parseIndieGalaFreebies(
  html: string,
  claimedIds: readonly string[] = [],
): { games: FreeGame[]; login: LoginStatus } {
  const root = parse(html);
  const login = parseIndieGalaLoginFromHtml(html);
  const cards = root.querySelectorAll('.products-col-inner');
  const claimedSet = new Set(claimedIds);
  const games: FreeGame[] = [];

  for (const card of cards) {
    const href = card.querySelector('a.fit-click')?.getAttribute('href') ?? '';
    const title = card.querySelector('.product-title')?.text?.trim() ?? '';
    const img =
      card.querySelector('img')?.getAttribute('data-img-src')?.trim() ||
      card.querySelector('img')?.getAttribute('src')?.trim() ||
      '';

    let slug = '';
    try {
      slug = new URL(href, INDIEGALA_FREEBIES_URL).pathname.replace(/^\/+|\/+$/g, '');
    } catch {
      slug = '';
    }
    const productId = extractIndieGalaProductId(img);
    if (!slug || !title || !productId) continue;

    const id = `indiegala:${slug}`;
    const genres = classifyGameGenres({ texts: [title, slug.replace(/[-_]+/g, ' ')] });
    games.push({
      id,
      title,
      itemKind: 'game',
      ...(genres.length > 0 ? { genres } : {}),
      redeemPlatform: 'drmfree',
      platformLabel: 'DRM-Free',
      subtitle: 'DRM-Free · Jogo completo (IndieGala)',
      store: 'indiegala',
      url: new URL(href, INDIEGALA_FREEBIES_URL).toString(),
      imageUrl: img,
      status: claimedSet.has(id) ? 'claimed' : 'available',
      meta: productId,
    });
  }

  return { games, login };
}

export async function fetchIndieGalaFreebies(
  claimedIds: readonly string[],
): Promise<{ games: FreeGame[]; login: LoginStatus }> {
  const res = await fetch(INDIEGALA_FREEBIES_URL, {
    credentials: 'include',
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) {
    throw new Error(`IndieGala retornou HTTP ${res.status}`);
  }
  assertTrustedCookieResponse(res, 'indiegala');
  const html = await res.text();
  return parseIndieGalaFreebies(html, claimedIds);
}

export interface IndieGalaGiftEntry {
  url: string;
  password: string | null;
}

export function parseIndieGalaLibraryGifts(html: string): IndieGalaGiftEntry[] | null {
  const tab = parse(html).querySelector('.profile-private-page-library-tab-gameplay');
  if (!tab) return null;

  const gifts: IndieGalaGiftEntry[] = [];
  for (const item of tab.querySelectorAll('.profile-private-page-library-gift-item')) {
    const href = item.querySelector('a[href*="/gift-bundle/"]')?.getAttribute('href');
    if (!href) continue;
    const passwordCell = item
      .querySelectorAll('.profile-private-page-library-gift-title-item')
      .find((cell) => cell.querySelector('.fa-unlock'));
    const password = passwordCell?.querySelector('span')?.text?.trim() || null;
    gifts.push({
      url: new URL(href, INDIEGALA_ORIGIN).toString(),
      password,
    });
  }
  return gifts;
}

export async function fetchIndieGalaLibraryGifts(): Promise<IndieGalaGiftEntry[] | null> {
  const res = await fetch(INDIEGALA_LIBRARY_URL, {
    credentials: 'include',
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) return null;
  assertTrustedCookieResponse(res, 'indiegala');
  return parseIndieGalaLibraryGifts(await res.text());
}

export function isSteamKeyWheelPrize(label: string): boolean {
  return /steam\s*key/i.test(label);
}
