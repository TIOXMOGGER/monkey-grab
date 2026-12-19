import {
  GAME_GENRES,
  isGameAllowedByGenres,
  VALID_GAME_GENRES,
} from '../shared/genres';
import {
  applyDocumentLocale,
  detectBrowserLocale,
  formatLocaleNumber,
  type LanguageSetting,
  LOCALE_MAP,
  type MessageKey,
  resolveActiveLocale,
  SUPPORTED_LOCALES,
  type SupportedLocale,
  t,
} from '../shared/i18n';
import {
  getMissingStorePermissions,
  STORE_REQUIRED_ORIGINS,
} from '../shared/permissions';
import {
  maskSerialCode,
  sanitizeHttpsImageUrl,
  sanitizeStoreExternalUrl,
} from '../shared/security';
import {
  exportStateBackup,
  importStateBackup,
  isGameBlockedByKeywords,
  loadState,
  parseBlockedKeywords,
  updateState,
} from '../shared/storage';
import type {
  ClaimFrequency,
  ExtensionState,
  FreeGame,
  GameGenre,
  ItemKind,
  StoreId,
} from '../shared/types';

const STORE_IDS: StoreId[] = [
  'epic',
  'steam',
  'gog',
  'indiegala',
  'prime',
  'alienware',
  'amdgaming',
];

const STORE_LABELS: Record<StoreId, string> = {
  epic: 'Epic Games',
  steam: 'Steam',
  gog: 'GOG',
  indiegala: 'IndieGala',
  prime: 'Prime Gaming',
  alienware: 'Alienware Arena',
  amdgaming: 'AMD Gaming',
};

const FILTER_CHIP_NAMES: Record<StoreId, string> = {
  epic: 'Epic',
  steam: 'Steam',
  gog: 'GOG',
  indiegala: 'IndieGala',
  prime: 'Prime',
  alienware: 'Alienware',
  amdgaming: 'AMD',
};

const STORE_ICON_PATHS: Record<StoreId, string> = {
  epic: '../icons/stores/epic.svg',
  steam: '../icons/stores/steam.svg',
  gog: '../icons/stores/gog.svg',
  indiegala: '../icons/stores/indiegala.svg',
  prime: '../icons/stores/prime.svg',
  alienware: '../icons/stores/alienware.svg',
  amdgaming: '../icons/stores/amdgaming.svg',
};

const STORE_LOGIN_URLS: Record<StoreId, string> = {
  epic: 'https://store.epicgames.com/en-US/login',
  steam: 'https://store.steampowered.com/login/',
  gog: 'https://www.gog.com/en/',
  indiegala: 'https://www.indiegala.com/login',
  prime: 'https://luna.amazon.com/claims/home',
  alienware: 'https://www.alienwarearena.com/login',
  amdgaming: 'https://www.amdgaming.com/promotions',
};

const VIEW_TITLE_KEYS: Record<string, MessageKey> = {
  games: 'viewTitleGames',
  keys: 'viewTitleKeys',
  stores: 'viewTitleStores',
  automation: 'viewTitleAutomation',
  history: 'viewTitleHistory',
};

const GENRE_MSG_KEYS: Record<GameGenre, MessageKey> = {
  acao: 'genre_acao',
  aventura: 'genre_aventura',
  tiro: 'genre_tiro',
  rpg: 'genre_rpg',
  estrategia: 'genre_estrategia',
  simulacao: 'genre_simulacao',
  corrida_esporte: 'genre_corrida_esporte',
  terror: 'genre_terror',
  puzzle_casual: 'genre_puzzle_casual',
};

type StatusFilter = 'all' | 'available' | 'claimed' | 'upcoming' | 'ignored';
type KindFilter = 'all' | ItemKind;
type GenreFilter = 'all' | GameGenre;
type PlatFilter = 'all' | 'steam' | 'gog' | 'epic' | 'amazon' | 'nonsteam' | 'free_only';
type SortMode = 'priority' | 'newest' | 'ending_soon' | 'title_asc' | 'store';

const VALID_TABS = new Set<string>(['games', 'keys', 'stores', 'automation', 'history']);
const VALID_STATUSES = new Set<string>(['all', 'available', 'claimed', 'upcoming', 'ignored']);
const VALID_KINDS = new Set<string>(['all', 'game', 'dlc', 'playtest']);
const VALID_GENRES = new Set<string>(['all', ...VALID_GAME_GENRES]);
const VALID_PLATS = new Set<string>([
  'all',
  'steam',
  'gog',
  'epic',
  'amazon',
  'nonsteam',
  'free_only',
]);
const VALID_SORTS = new Set<string>(['priority', 'newest', 'ending_soon', 'title_asc', 'store']);

const STATE_STORAGE_KEY = 'fgc_state_v1';
const UI_STATE_KEY = 'fgc_ui_state_v1';

interface PopupUiState {
  tab: string;
  filter: 'all' | StoreId;
  statusFilter: StatusFilter;
  kindFilter: KindFilter;
  genreFilter: GenreFilter;
  platFilter: PlatFilter;
  sortMode: SortMode;
  search: string;
  hideUpcoming: boolean;
  alertsExpanded: boolean;
  scrollMap: Record<string, number>;
}

let activeLocale: SupportedLocale = detectBrowserLocale();
let currentTab = 'games';
let currentFilter: 'all' | StoreId = 'all';
let currentStatusFilter: StatusFilter = 'all';
let currentKindFilter: KindFilter = 'all';
let currentGenreFilter: GenreFilter = 'all';
let currentPlatFilter: PlatFilter = 'all';
let currentSortMode: SortMode = 'priority';
let searchQuery = '';
let hideUpcoming = false;
let alertsExpanded = false;
let scrollMap: Record<string, number> = {};
let isRestoringScroll = false;
let scrollSaveTimer: ReturnType<typeof setTimeout> | null = null;
let highlightedItemId: string | null = null;
let cachedMissingStores: StoreId[] = [];
let cachedMissingOrigins: string[] = [];

function createStoreIcon(store: StoreId, className: string): HTMLImageElement {
  const img = document.createElement('img');
  img.src = STORE_ICON_PATHS[store];
  img.alt = '';
  img.className = `${className} store-icon-${store}`;
  img.decoding = 'async';
  return img;
}

function makeBdi(text: string, className?: string): HTMLElement {
  const bdi = document.createElement('bdi');
  if (className) bdi.className = className;
  bdi.textContent = text;
  return bdi;
}

function translateStaticDom(locale: SupportedLocale): void {
  applyDocumentLocale(document, locale);
  document.querySelectorAll<HTMLElement>('[data-i18n]').forEach((el) => {
    const key = el.dataset.i18n as MessageKey | undefined;
    if (!key) return;
    // Preserve custom status message on backup-status only while temporary notice is active
    if (el.id === 'backup-status' && el.dataset.customNotice === '1') return;
    el.textContent = t(locale, key);
  });

  const searchInput = document.getElementById('search-input') as HTMLInputElement | null;
  if (searchInput) searchInput.placeholder = t(locale, 'searchPlaceholder');

  const blockedInput = document.getElementById('opt-blocked-keywords') as HTMLInputElement | null;
  if (blockedInput) blockedInput.placeholder = t(locale, 'blockedPlaceholder');

  const popoutBtn = document.getElementById('btn-popout');
  if (popoutBtn) {
    const popTitle = t(locale, 'btnPopoutTitle');
    popoutBtn.title = popTitle;
    popoutBtn.setAttribute('aria-label', popTitle);
  }

  const donateBtn = document.getElementById('btn-donate');
  if (donateBtn) {
    donateBtn.title = t(locale, 'btnDonateTitle');
  }
}

function populateLanguageSelect(locale: SupportedLocale, currentSetting: LanguageSetting): void {
  const select = document.getElementById('opt-language') as HTMLSelectElement | null;
  if (!select) return;
  const detected = detectBrowserLocale();
  const detectedName = LOCALE_MAP[detected]?.nativeName ?? 'English';

  select.replaceChildren();
  const autoOpt = document.createElement('option');
  autoOpt.value = 'auto';
  autoOpt.textContent = t(locale, 'langAuto', { lang: detectedName });
  select.append(autoOpt);

  for (const item of SUPPORTED_LOCALES) {
    const opt = document.createElement('option');
    opt.value = item.code;
    opt.textContent = item.nativeName;
    select.append(opt);
  }
  select.value = currentSetting;
}

function currentScrollKey(): string {
  return currentTab === 'games'
    ? `games:${currentFilter}:${currentStatusFilter}:${currentKindFilter}:${currentGenreFilter}:${currentPlatFilter}:${currentSortMode}`
    : currentTab;
}

function buildUiSnapshot(): PopupUiState {
  return {
    tab: currentTab,
    filter: currentFilter,
    statusFilter: currentStatusFilter,
    kindFilter: currentKindFilter,
    genreFilter: currentGenreFilter,
    platFilter: currentPlatFilter,
    sortMode: currentSortMode,
    search: searchQuery,
    hideUpcoming,
    alertsExpanded,
    scrollMap,
  };
}

async function saveUiState(): Promise<void> {
  if (scrollSaveTimer !== null) {
    clearTimeout(scrollSaveTimer);
    scrollSaveTimer = null;
  }
  await chrome.storage.local.set({ [UI_STATE_KEY]: buildUiSnapshot() }).catch(() => undefined);
}

function scheduleSaveUiState(): void {
  if (scrollSaveTimer !== null) {
    clearTimeout(scrollSaveTimer);
  }
  scrollSaveTimer = setTimeout(() => {
    scrollSaveTimer = null;
    void saveUiState();
  }, 60);
}

async function loadUiState(): Promise<void> {
  try {
    const raw = await chrome.storage.local.get(UI_STATE_KEY);
    const saved = raw[UI_STATE_KEY] as Partial<PopupUiState> | undefined;
    if (!saved || typeof saved !== 'object') return;

    if (typeof saved.tab === 'string' && VALID_TABS.has(saved.tab)) {
      currentTab = saved.tab;
    }
    if (
      saved.filter === 'all' ||
      (typeof saved.filter === 'string' && STORE_IDS.includes(saved.filter as StoreId))
    ) {
      currentFilter = saved.filter as 'all' | StoreId;
    }
    if (typeof saved.statusFilter === 'string' && VALID_STATUSES.has(saved.statusFilter)) {
      currentStatusFilter = saved.statusFilter as StatusFilter;
    }
    if (typeof saved.kindFilter === 'string' && VALID_KINDS.has(saved.kindFilter)) {
      currentKindFilter = saved.kindFilter as KindFilter;
    }
    if (typeof saved.genreFilter === 'string' && VALID_GENRES.has(saved.genreFilter)) {
      currentGenreFilter = saved.genreFilter as GenreFilter;
    }
    if (typeof saved.platFilter === 'string' && VALID_PLATS.has(saved.platFilter)) {
      currentPlatFilter = saved.platFilter as PlatFilter;
    }
    if (typeof saved.sortMode === 'string' && VALID_SORTS.has(saved.sortMode)) {
      currentSortMode = saved.sortMode as SortMode;
    }
    if (typeof saved.search === 'string') {
      searchQuery = saved.search;
    }
    if (typeof saved.hideUpcoming === 'boolean') {
      hideUpcoming = saved.hideUpcoming;
    }
    if (typeof saved.alertsExpanded === 'boolean') {
      alertsExpanded = saved.alertsExpanded;
    }
    if (saved.scrollMap && typeof saved.scrollMap === 'object') {
      const cleanMap: Record<string, number> = {};
      for (const [k, v] of Object.entries(saved.scrollMap)) {
        if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
          cleanMap[k] = v;
        }
      }
      scrollMap = cleanMap;
    }
  } catch {
    // Segue com padrão
  }
}

function applyUrlDeepLinkParams(): boolean {
  const params = new URLSearchParams(window.location.search);
  let overridden = false;

  const tabParam = params.get('tab');
  if (tabParam && VALID_TABS.has(tabParam)) {
    currentTab = tabParam;
    overridden = true;
  }

  const storeParam = params.get('store');
  if (storeParam === 'all' || (storeParam && STORE_IDS.includes(storeParam as StoreId))) {
    currentFilter = storeParam as 'all' | StoreId;
    currentStatusFilter = 'all';
    currentKindFilter = 'all';
    currentGenreFilter = 'all';
    currentPlatFilter = 'all';
    searchQuery = '';
    overridden = true;
  }

  const highlightParam = params.get('highlight');
  if (highlightParam) {
    highlightedItemId = highlightParam;
    overridden = true;
  }

  if (overridden) {
    scrollMap[currentScrollKey()] = 0;
    try {
      const cleanParams = new URLSearchParams();
      if (params.get('mode') === 'tab') {
        cleanParams.set('mode', 'tab');
      }
      const qs = cleanParams.toString();
      window.history.replaceState(
        null,
        '',
        qs ? `${window.location.pathname}?${qs}` : window.location.pathname,
      );
    } catch {
      // Ignorar se o ambiente bloquear replaceState
    }
  }

  return overridden;
}

function syncActiveTabDom(): void {
  document.querySelectorAll<HTMLButtonElement>('.nav-item').forEach((navBtn) => {
    const isActive = (navBtn.dataset.tab ?? 'games') === currentTab;
    navBtn.classList.toggle('active', isActive);
    navBtn.setAttribute('aria-selected', isActive ? 'true' : 'false');
  });
  document.querySelectorAll<HTMLElement>('.tab-panel').forEach((panel) => {
    panel.classList.toggle('active', panel.id === `tab-${currentTab}`);
  });
}

function formatRelativeTime(ts: number | null): string {
  if (!ts) return t(activeLocale, 'neverChecked');
  const diffMin = Math.floor((Date.now() - ts) / 60_000);
  if (diffMin < 1) return t(activeLocale, 'checkedNow');
  if (diffMin < 60) {
    return t(activeLocale, 'checkedMinAgo', { n: formatLocaleNumber(activeLocale, diffMin) });
  }
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) {
    return t(activeLocale, 'checkedHoursAgo', { n: formatLocaleNumber(activeLocale, diffHours) });
  }
  const bcp47 = LOCALE_MAP[activeLocale]?.bcp47 ?? 'en';
  return new Date(ts).toLocaleDateString(bcp47);
}

function formatEndDate(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const bcp47 = LOCALE_MAP[activeLocale]?.bcp47 ?? 'en';
  return d.toLocaleDateString(bcp47, { day: '2-digit', month: '2-digit' });
}

function statusLabel(status: FreeGame['status']): string {
  switch (status) {
    case 'available':
      return t(activeLocale, 'stateAvailable');
    case 'claimed':
      return t(activeLocale, 'stateClaimed');
    case 'upcoming':
      return t(activeLocale, 'stateUpcoming');
    case 'unavailable':
      return t(activeLocale, 'stateUnavailable');
  }
}

function kindBadgeLabel(kind?: ItemKind): string {
  if (kind === 'dlc') return t(activeLocale, 'kindDlc');
  if (kind === 'playtest') return t(activeLocale, 'kindPlaytest');
  return t(activeLocale, 'kindGame');
}

function fallbackPlatformLabel(game: FreeGame): string {
  if (game.platformLabel) return game.platformLabel;
  if (game.store === 'steam') return 'Steam';
  if (game.store === 'epic') return 'Epic';
  if (game.store === 'gog') return 'GOG';
  if (game.store === 'indiegala') return 'DRM-Free';
  if (game.store === 'prime') return 'Amazon';
  return t(activeLocale, 'fallbackKey');
}

function isSteamGame(game: FreeGame): boolean {
  return game.redeemPlatform === 'steam' || game.store === 'steam';
}

function matchesPlatformFilter(game: FreeGame, plat: PlatFilter): boolean {
  switch (plat) {
    case 'all':
      return true;
    case 'steam':
      return isSteamGame(game);
    case 'gog':
      return game.redeemPlatform === 'gog' || game.store === 'gog';
    case 'epic':
      return game.redeemPlatform === 'epic' || game.store === 'epic';
    case 'amazon':
      return game.redeemPlatform === 'amazon' || (game.store === 'prime' && !game.redeemPlatform);
    case 'nonsteam':
      return !isSteamGame(game);
    case 'free_only':
      return (game.arpCost ?? 0) <= 0;
  }
}

function matchesSubfilters(game: FreeGame, ignoredSet: ReadonlySet<string>): boolean {
  const isIgnored = ignoredSet.has(game.id);
  if (currentStatusFilter === 'ignored') {
    if (!isIgnored) return false;
  } else {
    if (isIgnored) return false;
    if (currentStatusFilter !== 'all' && game.status !== currentStatusFilter) return false;
  }
  const kind: ItemKind = game.itemKind ?? 'game';
  if (currentKindFilter !== 'all' && kind !== currentKindFilter) return false;
  if (currentGenreFilter !== 'all' && !(game.genres ?? []).includes(currentGenreFilter)) {
    return false;
  }
  if (!matchesPlatformFilter(game, currentPlatFilter)) return false;
  return true;
}

function hasActiveGameFilters(): boolean {
  return (
    currentFilter !== 'all' ||
    currentStatusFilter !== 'all' ||
    currentKindFilter !== 'all' ||
    currentGenreFilter !== 'all' ||
    currentPlatFilter !== 'all' ||
    currentSortMode !== 'priority' ||
    searchQuery.trim().length > 0
  );
}

function loginStatusText(login: ExtensionState['health'][StoreId]['login']): string {
  if (login === 'logged_in') return t(activeLocale, 'loginActive');
  if (login === 'logged_out') return t(activeLocale, 'loginOut');
  return t(activeLocale, 'loginUnknown');
}

function renderSidebarStores(state: ExtensionState): void {
  const list = document.getElementById('sidebar-stores-list')!;
  list.replaceChildren();

  for (const store of STORE_IDS) {
    const enabled = state.settings.stores[store];
    const health = state.health[store];

    const link = document.createElement('a');
    link.className = `sidebar-store-row${enabled ? '' : ' disabled'}`;
    link.href = STORE_LOGIN_URLS[store];
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    const extraInfo = health.accountInfo ? ` · ${health.accountInfo}` : '';
    link.title = `${STORE_LABELS[store]} · ${loginStatusText(health.login)}${extraInfo}`;

    const logo = createStoreIcon(store, 'sidebar-store-logo');
    const name = makeBdi(STORE_LABELS[store], 'sidebar-store-name');
    const dot = document.createElement('span');
    dot.className = `status-dot dot-${health.login}`;

    link.append(logo, name, dot);
    list.append(link);
  }
}

function renderFilterBars(state: ExtensionState): void {
  const ignoredSet = new Set<string>(state.ignoredIds ?? []);

  document.querySelectorAll<HTMLButtonElement>('.filter-btn').forEach((btn) => {
    const key = (btn.dataset.store as 'all' | StoreId) ?? 'all';
    btn.classList.toggle('active', key === currentFilter);
    btn.replaceChildren();

    if (key !== 'all') {
      const health = state.health[key];
      if (state.settings.stores[key] && (health.login === 'logged_out' || health.needsAction)) {
        const dot = document.createElement('span');
        dot.className = 'status-dot dot-logged_out';
        btn.append(dot);
      }
      btn.append(createStoreIcon(key, 'filter-store-icon'));
    }

    const labelText = key === 'all' ? t(activeLocale, 'filterAllStores') : FILTER_CHIP_NAMES[key];
    btn.append(makeBdi(labelText));

    const count = state.games.filter(
      (g) =>
        (currentStatusFilter === 'upcoming' || currentStatusFilter === 'ignored'
          ? true
          : g.status !== 'upcoming') &&
        (key === 'all' || g.store === key) &&
        matchesSubfilters(g, ignoredSet),
    ).length;

    if (count > 0) {
      const countEl = document.createElement('span');
      countEl.className = 'filter-count';
      countEl.textContent = formatLocaleNumber(activeLocale, count);
      btn.append(countEl);
    }
  });

  document.querySelectorAll<HTMLButtonElement>('.seg-btn[data-status]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.status === currentStatusFilter);
    if (btn.dataset.status === 'ignored') {
      const igCount = state.games.filter((g) => ignoredSet.has(g.id)).length;
      btn.textContent =
        igCount > 0
          ? t(activeLocale, 'statusIgnoredCount', { n: formatLocaleNumber(activeLocale, igCount) })
          : t(activeLocale, 'statusIgnored');
      btn.classList.toggle('hidden', igCount === 0 && currentStatusFilter !== 'ignored');
    }
  });
  document.querySelectorAll<HTMLButtonElement>('.seg-btn[data-kind]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.kind === currentKindFilter);
  });

  const genreSelect = document.getElementById('filter-genre') as HTMLSelectElement | null;
  if (genreSelect) genreSelect.value = currentGenreFilter;
  const platSelect = document.getElementById('filter-plat') as HTMLSelectElement | null;
  if (platSelect) platSelect.value = currentPlatFilter;
  const sortSelect = document.getElementById('filter-sort') as HTMLSelectElement | null;
  if (sortSelect) sortSelect.value = currentSortMode;

  const resetBtn = document.getElementById('btn-reset-filters');
  if (resetBtn) {
    resetBtn.classList.toggle('hidden', !hasActiveGameFilters());
  }

  const dlcDot = document.getElementById('quick-dlc-dot')!;
  const dlcText = document.getElementById('quick-dlc-text')!;
  dlcDot.className = `status-dot ${state.settings.claimDlcs ? 'dot-logged_in' : 'dot-unknown'}`;
  dlcText.textContent = state.settings.claimDlcs
    ? t(activeLocale, 'quickDlcOn')
    : t(activeLocale, 'quickDlcOff');

  const arpDot = document.getElementById('quick-arp-dot')!;
  const arpText = document.getElementById('quick-arp-text')!;
  const awaAuto = state.settings.alienwareAutoClaim;
  const maxArp = state.settings.alienwareMaxArp ?? 0;
  if (!awaAuto) {
    arpDot.className = 'status-dot dot-unknown';
    arpText.textContent = t(activeLocale, 'quickArpOff');
  } else if (maxArp <= 0) {
    arpDot.className = 'status-dot dot-logged_in';
    arpText.textContent = t(activeLocale, 'quickArpZero');
  } else if (maxArp >= 99999) {
    arpDot.className = 'status-dot dot-logged_in';
    arpText.textContent = t(activeLocale, 'quickArpUnlimited');
  } else {
    arpDot.className = 'status-dot dot-logged_in';
    arpText.textContent = t(activeLocale, 'quickArpMax', {
      n: formatLocaleNumber(activeLocale, maxArp),
    });
  }

  const awaPanel = document.getElementById('alienware-games-panel')!;
  awaPanel.classList.toggle('hidden', currentFilter !== 'alienware');

  const awaBalanceChip = document.getElementById('awa-games-balance')!;
  const awaAccInfo = state.health.alienware.accountInfo;
  if (awaAccInfo) {
    awaBalanceChip.textContent = t(activeLocale, 'awaBalance', { info: awaAccInfo });
    awaBalanceChip.classList.remove('hidden');
  } else {
    awaBalanceChip.textContent = '';
    awaBalanceChip.classList.add('hidden');
  }

  const awaDesc = document.getElementById('awa-games-desc')!;
  if (!awaAuto) {
    awaDesc.textContent = t(activeLocale, 'awaDescOff');
  } else if (maxArp <= 0) {
    awaDesc.textContent = t(activeLocale, 'awaDescZero');
  } else if (maxArp >= 99999) {
    awaDesc.textContent = t(activeLocale, 'awaDescUnlimited');
  } else {
    awaDesc.textContent = t(activeLocale, 'awaDescMax', {
      n: formatLocaleNumber(activeLocale, maxArp),
    });
  }

  const gamesAwaAutoEl = document.getElementById('opt-games-awa-autoclaim') as HTMLInputElement;
  const gamesAwaMaxEl = document.getElementById('opt-games-awa-max-arp') as HTMLSelectElement;
  gamesAwaAutoEl.checked = awaAuto;
  gamesAwaMaxEl.value = String(maxArp);
  gamesAwaMaxEl.disabled = !awaAuto;
}

function renderAlerts(state: ExtensionState): void {
  const box = document.getElementById('alert-box')!;
  box.replaceChildren();
  let totalRows = 0;
  const missingSet = new Set<StoreId>(cachedMissingStores);

  if (cachedMissingStores.length > 0 && cachedMissingOrigins.length > 0) {
    const originsSnapshot = [...cachedMissingOrigins];
    const row = document.createElement('div');
    row.className = 'alert-row';
    const dot = document.createElement('span');
    dot.className = 'status-dot dot-logged_out';
    const strong = document.createElement('strong');
    strong.textContent = t(activeLocale, 'alertPermTitle');
    const msg = document.createElement('span');
    msg.textContent = t(activeLocale, 'alertPermMsg', {
      stores: cachedMissingStores.map((s) => STORE_LABELS[s]).join(', '),
    });
    const btn = document.createElement('button');
    btn.className = 'btn-primary compact alert-btn';
    btn.textContent = t(activeLocale, 'btnAuthorize');
    btn.onclick = () => {
      const req = chrome.permissions.request({ origins: originsSnapshot });
      void req.then(() => render()).catch(() => undefined);
    };
    row.append(dot, strong, msg, btn);
    box.append(row);
    totalRows++;
  }

  const storeAlerts: HTMLElement[] = [];

  for (const store of STORE_IDS) {
    if (!state.settings.stores[store]) continue;
    if (missingSet.has(store)) continue;
    const health = state.health[store];

    if (health.login === 'logged_out') {
      const row = document.createElement('div');
      row.className = 'alert-row';
      const dot = document.createElement('span');
      dot.className = 'status-dot dot-logged_out';
      const strong = document.createElement('strong');
      strong.append(makeBdi(STORE_LABELS[store]));
      const msg = document.createElement('span');
      msg.textContent = t(activeLocale, 'alertSignOut');
      const link = document.createElement('a');
      link.className = 'btn-secondary compact alert-btn';
      link.href = STORE_LOGIN_URLS[store];
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = t(activeLocale, 'btnConnect');
      row.append(dot, strong, msg, link);
      storeAlerts.push(row);
    } else if (health.needsAction && health.actionMessage) {
      const row = document.createElement('div');
      row.className = 'alert-row';
      const dot = document.createElement('span');
      dot.className = 'status-dot dot-logged_out';
      const strong = document.createElement('strong');
      strong.append(makeBdi(STORE_LABELS[store]));
      const msg = document.createElement('span');
      msg.textContent = health.actionMessage;
      const link = document.createElement('a');
      link.className = 'btn-secondary compact alert-btn';
      link.href = STORE_LOGIN_URLS[store];
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = t(activeLocale, 'btnOpen');
      row.append(dot, strong, msg, link);
      storeAlerts.push(row);
    }
  }

  if (storeAlerts.length >= 3 && !alertsExpanded) {
    const summaryRow = document.createElement('div');
    summaryRow.className = 'alert-row';
    const dot = document.createElement('span');
    dot.className = 'status-dot dot-logged_out';
    const strong = document.createElement('strong');
    strong.textContent = t(activeLocale, 'alertDisconnectedMany', {
      n: formatLocaleNumber(activeLocale, storeAlerts.length),
    });
    const msg = document.createElement('span');
    msg.textContent = t(activeLocale, 'alertDisconnectedMsg');
    const toggleBtn = document.createElement('button');
    toggleBtn.className = 'btn-secondary compact alert-btn';
    toggleBtn.textContent = t(activeLocale, 'btnShow');
    toggleBtn.onclick = () => {
      alertsExpanded = true;
      void saveUiState();
      void render();
    };
    summaryRow.append(dot, strong, msg, toggleBtn);
    box.append(summaryRow);
    totalRows++;
  } else if (storeAlerts.length > 0) {
    for (const r of storeAlerts) {
      box.append(r);
      totalRows++;
    }
    if (storeAlerts.length >= 3) {
      const collapseRow = document.createElement('div');
      collapseRow.className = 'alert-row';
      const hideBtn = document.createElement('button');
      hideBtn.className = 'btn-secondary compact alert-btn';
      hideBtn.textContent = t(activeLocale, 'btnCollapseAlerts');
      hideBtn.onclick = () => {
        alertsExpanded = false;
        void saveUiState();
        void render();
      };
      collapseRow.append(hideBtn);
      box.append(collapseRow);
    }
  }

  box.classList.toggle('hidden', totalRows === 0);
}

function createGameCard(
  game: FreeGame,
  state: ExtensionState,
  ignoredSet: ReadonlySet<string>,
): HTMLElement {
  const card = document.createElement('div');
  card.className =
    highlightedItemId && highlightedItemId === game.id ? 'game-card is-highlighted' : 'game-card';
  card.dataset.gameId = game.id;

  const img = document.createElement('img');
  img.className = 'game-thumb';
  img.src = sanitizeHttpsImageUrl(game.imageUrl) || '../icons/icon128.png';
  img.alt = '';
  img.decoding = 'async';
  img.referrerPolicy = 'no-referrer';
  img.onerror = () => {
    img.onerror = null;
    img.src = '../icons/icon128.png';
  };

  const info = document.createElement('div');
  info.className = 'game-info';

  const titleRow = document.createElement('div');
  titleRow.className = 'game-title-row';

  const title = document.createElement('div');
  title.className = 'game-title';
  title.append(makeBdi(game.title));
  title.title = game.title;
  titleRow.append(title);

  if (game.isNew && game.status === 'available') {
    const newBadge = document.createElement('span');
    newBadge.className = 'tag-new';
    newBadge.textContent = t(activeLocale, 'badgeNew');
    titleRow.append(newBadge);
  }

  info.append(titleRow);

  // Signature: Quiet monospace ticket rail instead of multi-color pill soup
  const rail = document.createElement('div');
  rail.className = 'ticket-rail';

  const primarySpan = document.createElement('span');
  primarySpan.className = 'ticket-rail-primary';
  primarySpan.append(makeBdi(fallbackPlatformLabel(game)));
  rail.append(primarySpan);

  const appendRailPart = (label: string, extraClass?: string) => {
    const sep = document.createElement('span');
    sep.className = 'meta-sep';
    sep.textContent = '·';
    const part = document.createElement('span');
    if (extraClass) part.className = extraClass;
    part.append(makeBdi(label));
    rail.append(sep, part);
  };

  appendRailPart(kindBadgeLabel(game.itemKind));

  const genreNames = (game.genres ?? [])
    .slice(0, 2)
    .map((gid) => t(activeLocale, GENRE_MSG_KEYS[gid]));
  if (genreNames.length > 0) {
    const genreSep = activeLocale === 'ar' ? '، ' : activeLocale === 'ja' || activeLocale.startsWith('zh') ? '・' : ', ';
    appendRailPart(genreNames.join(genreSep));
  }

  if (game.store === 'alienware') {
    if (typeof game.arpCost === 'number' && game.arpCost > 0) {
      appendRailPart(`${formatLocaleNumber(activeLocale, game.arpCost)} ARP`, 'ticket-warn');
    } else {
      appendRailPart(t(activeLocale, 'badgeFreeArp'));
    }
    if (typeof game.requiredTier === 'number' && game.requiredTier > 1) {
      appendRailPart(`Tier ${game.requiredTier}+`);
    }
  } else {
    const costLabel =
      game.pointsNote ||
      (game.arpCost ? `${formatLocaleNumber(activeLocale, game.arpCost)} ARP` : '');
    if (costLabel) {
      appendRailPart(costLabel, 'ticket-warn');
    }
  }

  if (isGameBlockedByKeywords(game.title, state.settings.blockedKeywords)) {
    appendRailPart(t(activeLocale, 'badgeFilteredTitle'), 'ticket-warn');
  } else if (!isGameAllowedByGenres(game.genres, state.settings.allowedGenres)) {
    appendRailPart(t(activeLocale, 'badgeFilteredGenre'), 'ticket-warn');
  }

  info.append(rail);

  const meta = document.createElement('div');
  meta.className = 'game-meta';

  const storeTag = document.createElement('span');
  storeTag.className = 'store-tag';
  storeTag.append(createStoreIcon(game.store, 'store-tag-icon'), makeBdi(STORE_LABELS[game.store]));

  const sep1 = document.createElement('span');
  sep1.className = 'meta-sep';
  sep1.textContent = '·';

  const statePill = document.createElement('span');
  statePill.className = `state-pill state-${game.status}`;
  const stateDot = document.createElement('span');
  stateDot.className = 'state-dot';
  const stateText = document.createElement('span');
  stateText.textContent = statusLabel(game.status);
  statePill.append(stateDot, stateText);

  meta.append(storeTag, sep1, statePill);

  if (typeof game.keysLeft === 'number') {
    const sepKeys = document.createElement('span');
    sepKeys.className = 'meta-sep';
    sepKeys.textContent = '·';
    const keysSpan = document.createElement('span');
    keysSpan.textContent =
      game.keysLeft > 0
        ? t(activeLocale, 'keysLeftCount', { n: formatLocaleNumber(activeLocale, game.keysLeft) })
        : t(activeLocale, 'soldOut');
    meta.append(sepKeys, keysSpan);
  }

  const endFormatted = formatEndDate(game.endDate);
  if (endFormatted) {
    const sep2 = document.createElement('span');
    sep2.className = 'meta-sep';
    sep2.textContent = '·';
    const dateSpan = document.createElement('span');
    dateSpan.textContent = t(activeLocale, 'untilDate', { date: endFormatted });
    meta.append(sep2, dateSpan);
  }

  info.append(meta);

  const actions = document.createElement('div');
  actions.className = 'game-actions';

  if (game.status === 'available') {
    const claimBtn = document.createElement('button');
    claimBtn.className = 'btn-primary compact';
    if (game.store === 'alienware' && typeof game.arpCost === 'number' && game.arpCost > 0) {
      claimBtn.textContent = t(activeLocale, 'btnClaimArp', {
        n: formatLocaleNumber(activeLocale, game.arpCost),
      });
    } else {
      claimBtn.textContent = t(activeLocale, 'btnClaim');
    }
    claimBtn.onclick = async () => {
      claimBtn.disabled = true;
      claimBtn.textContent = t(activeLocale, 'btnOpening');
      await chrome.runtime.sendMessage({
        target: 'background',
        action: 'claimSingleGame',
        gameId: game.id,
      });
    };
    actions.append(claimBtn);
  }

  const safeGameUrl = sanitizeStoreExternalUrl(game.url, game.store, STORE_LOGIN_URLS[game.store]);
  const openLink = document.createElement('a');
  openLink.className = 'btn-secondary compact';
  openLink.href = safeGameUrl;
  openLink.target = '_blank';
  openLink.rel = 'noopener noreferrer';
  openLink.textContent = t(activeLocale, 'btnOpen');
  actions.append(openLink);

  const isIgnored = ignoredSet.has(game.id);
  if (isIgnored || game.status !== 'claimed') {
    const ignoreBtn = document.createElement('button');
    ignoreBtn.type = 'button';
    ignoreBtn.className = 'btn-ghost';
    ignoreBtn.textContent = isIgnored
      ? t(activeLocale, 'btnRestore')
      : t(activeLocale, 'btnIgnore');
    ignoreBtn.onclick = async () => {
      await updateState((s) => {
        const cur = new Set<string>(s.ignoredIds ?? []);
        if (cur.has(game.id)) {
          cur.delete(game.id);
        } else {
          cur.add(game.id);
        }
        s.ignoredIds = [...cur];
      });
    };
    actions.append(ignoreBtn);
  }

  card.append(img, info, actions);
  return card;
}

function compareGamesBySortMode(a: FreeGame, b: FreeGame, mode: SortMode): number {
  const statusOrder: Record<FreeGame['status'], number> = {
    available: 0,
    claimed: 1,
    unavailable: 2,
    upcoming: 3,
  };
  const kindOrder: Record<ItemKind, number> = {
    game: 0,
    playtest: 1,
    dlc: 2,
  };
  const bcp47 = LOCALE_MAP[activeLocale]?.bcp47 ?? 'en';

  if (mode === 'title_asc') {
    return a.title.localeCompare(b.title, bcp47, { sensitivity: 'base' });
  }
  if (mode === 'store') {
    const st = STORE_LABELS[a.store].localeCompare(STORE_LABELS[b.store], bcp47);
    if (st !== 0) return st;
    return a.title.localeCompare(b.title, bcp47, { sensitivity: 'base' });
  }
  if (mode === 'ending_soon') {
    const ta = a.endDate ? new Date(a.endDate).getTime() : Number.POSITIVE_INFINITY;
    const tb = b.endDate ? new Date(b.endDate).getTime() : Number.POSITIVE_INFINITY;
    const va = Number.isNaN(ta) ? Number.POSITIVE_INFINITY : ta;
    const vb = Number.isNaN(tb) ? Number.POSITIVE_INFINITY : tb;
    if (va !== vb) return va - vb;
  }
  if (mode === 'newest') {
    if (Boolean(a.isNew) !== Boolean(b.isNew)) {
      return a.isNew ? -1 : 1;
    }
  }

  if (statusOrder[a.status] !== statusOrder[b.status]) {
    return statusOrder[a.status] - statusOrder[b.status];
  }
  const ka = kindOrder[a.itemKind ?? 'game'];
  const kb = kindOrder[b.itemKind ?? 'game'];
  if (ka !== kb) return ka - kb;
  if (Boolean(a.isNew) !== Boolean(b.isNew)) {
    return a.isNew ? -1 : 1;
  }
  return a.title.localeCompare(b.title, bcp47, { sensitivity: 'base' });
}

function renderGames(state: ExtensionState): void {
  const list = document.getElementById('games-list')!;
  const q = searchQuery.trim().toLowerCase();
  const ignoredSet = new Set<string>(state.ignoredIds ?? []);

  const filtered = state.games.filter((g) => {
    if (currentFilter !== 'all' && g.store !== currentFilter) return false;
    if (!matchesSubfilters(g, ignoredSet)) return false;
    if (
      q &&
      !g.title.toLowerCase().includes(q) &&
      !(g.platformLabel ?? '').toLowerCase().includes(q) &&
      !(g.subtitle ?? '').toLowerCase().includes(q) &&
      !STORE_LABELS[g.store].toLowerCase().includes(q) &&
      !(g.genres ?? []).some((gen) => t(activeLocale, GENRE_MSG_KEYS[gen]).toLowerCase().includes(q))
    ) {
      return false;
    }
    return true;
  });

  if (filtered.length === 0) {
    list.replaceChildren();
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = hasActiveGameFilters()
      ? t(activeLocale, 'emptyFiltered')
      : currentFilter !== 'all'
        ? t(activeLocale, 'emptyStore', { store: STORE_LABELS[currentFilter] })
        : t(activeLocale, 'emptyAll');
    list.append(empty);
    return;
  }

  if (currentStatusFilter === 'upcoming' || currentStatusFilter === 'ignored') {
    const sortedOnly = [...filtered].sort((a, b) => compareGamesBySortMode(a, b, currentSortMode));
    list.replaceChildren();
    for (const game of sortedOnly) {
      list.append(createGameCard(game, state, ignoredSet));
    }
    return;
  }

  const current = filtered
    .filter((g) => g.status !== 'upcoming')
    .sort((a, b) => compareGamesBySortMode(a, b, currentSortMode));
  const upcoming = filtered.filter((g) => g.status === 'upcoming');

  list.replaceChildren();
  for (const game of current) {
    list.append(createGameCard(game, state, ignoredSet));
  }

  if (upcoming.length > 0 && currentStatusFilter === 'all') {
    const header = document.createElement('div');
    header.className = 'upcoming-header';
    const label = document.createElement('span');
    label.textContent = t(activeLocale, 'upcomingHeader', {
      n: formatLocaleNumber(activeLocale, upcoming.length),
    });
    const toggleBtn = document.createElement('button');
    toggleBtn.className = 'btn-secondary compact';
    toggleBtn.textContent = hideUpcoming
      ? t(activeLocale, 'btnShow')
      : t(activeLocale, 'btnHide');
    toggleBtn.onclick = () => {
      hideUpcoming = !hideUpcoming;
      void saveUiState();
      void render();
    };
    header.append(label, toggleBtn);
    list.append(header);

    if (!hideUpcoming) {
      for (const game of upcoming) {
        list.append(createGameCard(game, state, ignoredSet));
      }
    }
  }
}

const revealedKeyIds = new Set<string>();

function renderKeys(state: ExtensionState): void {
  const list = document.getElementById('keys-list')!;
  list.replaceChildren();

  if (state.savedKeys.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = t(activeLocale, 'emptyKeys');
    list.append(empty);
    return;
  }

  for (const item of state.savedKeys) {
    const card = document.createElement('div');
    card.className =
      highlightedItemId && highlightedItemId === item.id ? 'key-card is-highlighted' : 'key-card';
    card.dataset.keyId = item.id;

    const left = document.createElement('div');
    left.className = 'game-info';

    const title = document.createElement('div');
    title.className = 'game-title';
    title.append(makeBdi(item.title));

    const isRevealed = item.redeemed || revealedKeyIds.has(item.id);
    const code = document.createElement('button');
    code.type = 'button';
    code.className = 'key-code';
    code.dir = 'ltr';
    code.textContent = isRevealed ? item.code : maskSerialCode(item.code);
    if (!item.redeemed) {
      code.onclick = () => {
        if (revealedKeyIds.has(item.id)) {
          revealedKeyIds.delete(item.id);
          code.textContent = maskSerialCode(item.code);
        } else {
          revealedKeyIds.add(item.id);
          code.textContent = item.code;
        }
      };
    }

    const metaLine = document.createElement('div');
    metaLine.className = 'key-meta-line';

    const storeChip = document.createElement('span');
    storeChip.className = 'store-tag';
    storeChip.append(createStoreIcon(item.store, 'store-tag-icon'), makeBdi(STORE_LABELS[item.store]));

    const platText = document.createElement('span');
    platText.className = 'ticket-rail';
    platText.append(
      makeBdi(
        item.platformLabel ??
          (item.kind === 'steam' ? 'Steam' : item.kind === 'gog' ? 'GOG' : 'In-Game'),
      ),
    );

    const dot = document.createElement('span');
    dot.className = `status-dot ${item.redeemed ? 'dot-logged_in' : 'dot-unknown'}`;
    const stateSpan = document.createElement('span');
    stateSpan.textContent = item.note
      ? item.note
      : item.redeemed
        ? t(activeLocale, 'keyActivated')
        : item.kind === 'generic'
          ? t(activeLocale, 'keyManual')
          : t(activeLocale, 'keyPending');
    metaLine.append(storeChip, platText, dot, stateSpan);

    left.append(title, code, metaLine);

    const actions = document.createElement('div');
    actions.className = 'game-actions';

    const copyBtn = document.createElement('button');
    copyBtn.className = !item.redeemed ? 'btn-primary compact' : 'btn-secondary compact';
    copyBtn.textContent = t(activeLocale, 'btnCopy');
    copyBtn.onclick = async () => {
      await navigator.clipboard.writeText(item.code).catch(() => undefined);
      copyBtn.textContent = t(activeLocale, 'btnCopied');
      setTimeout(() => {
        copyBtn.textContent = t(activeLocale, 'btnCopy');
      }, 1500);
    };
    actions.append(copyBtn);

    if (!item.redeemed && (item.kind === 'steam' || item.kind === 'gog')) {
      const targetPlatform: 'steam' | 'gog' = item.kind;
      const redeemBtn = document.createElement('button');
      redeemBtn.className = 'btn-secondary compact';
      redeemBtn.textContent =
        targetPlatform === 'gog'
          ? t(activeLocale, 'btnActivateGog')
          : t(activeLocale, 'btnActivateSteam');
      redeemBtn.onclick = async () => {
        redeemBtn.disabled = true;
        redeemBtn.textContent = t(activeLocale, 'btnActivating');
        await chrome.runtime.sendMessage({
          target: 'background',
          action: 'redeemSavedKey',
          keyId: item.id,
          targetPlatform,
        });
      };
      actions.append(redeemBtn);
    } else if (item.url) {
      const safeKeyUrl = sanitizeStoreExternalUrl(item.url, item.store, '');
      if (safeKeyUrl) {
        const siteLink = document.createElement('a');
        siteLink.className = 'btn-secondary compact';
        siteLink.href = safeKeyUrl;
        siteLink.target = '_blank';
        siteLink.rel = 'noopener noreferrer';
        siteLink.textContent = t(activeLocale, 'btnInstructions');
        actions.append(siteLink);
      }
    }

    const removeBtn = document.createElement('button');
    removeBtn.className = 'btn-ghost';
    removeBtn.textContent = t(activeLocale, 'btnRemove');
    removeBtn.onclick = async () => {
      await chrome.runtime.sendMessage({
        target: 'background',
        action: 'removeSavedKey',
        keyId: item.id,
      });
    };
    actions.append(removeBtn);

    card.append(left, actions);
    list.append(card);
  }
}

function renderStoresAndAutomation(state: ExtensionState): void {
  populateLanguageSelect(activeLocale, state.settings.language ?? 'auto');

  const autoClaimEl = document.getElementById('opt-autoclaim') as HTMLInputElement;
  const claimDlcsEl = document.getElementById('opt-claim-dlcs') as HTMLInputElement;
  const claimPlaytestsEl = document.getElementById('opt-claim-playtests') as HTMLInputElement;
  const onlySteamEl = document.getElementById('opt-only-steam') as HTMLInputElement;
  const autoRedeemEl = document.getElementById('opt-autoredeem-keys') as HTMLInputElement;
  const notifEl = document.getElementById('opt-notifications') as HTMLInputElement;
  const freqEl = document.getElementById('opt-frequency') as HTMLSelectElement;
  const dailyHourEl = document.getElementById('opt-daily-hour') as HTMLSelectElement;
  const awaAutoClaimEl = document.getElementById('opt-alienware-autoclaim') as HTMLInputElement;
  const awaMaxArpEl = document.getElementById('opt-alienware-max-arp') as HTMLSelectElement;
  const awaQuestsEl = document.getElementById('opt-alienware-quests') as HTMLInputElement;
  const wheelEl = document.getElementById('opt-indiegala-wheel') as HTMLInputElement;
  const reviewEl = document.getElementById('opt-steam-review') as HTMLSelectElement;
  const epicSalesEl = document.getElementById('opt-epic-sales') as HTMLInputElement;
  const epicAndroidEl = document.getElementById('opt-epic-android') as HTMLInputElement;
  const epicIosEl = document.getElementById('opt-epic-ios') as HTMLInputElement;
  const blockedKwEl = document.getElementById('opt-blocked-keywords') as HTMLInputElement | null;

  autoClaimEl.checked = state.settings.autoClaim;
  claimDlcsEl.checked = state.settings.claimDlcs;
  claimPlaytestsEl.checked = state.settings.claimPlaytests;
  if (blockedKwEl && document.activeElement !== blockedKwEl) {
    blockedKwEl.value = (state.settings.blockedKeywords ?? []).join(', ');
  }

  const genrePicker = document.getElementById('genre-picker-grid');
  if (genrePicker) {
    genrePicker.replaceChildren();
    const selected = new Set<GameGenre>(state.settings.allowedGenres ?? []);

    const allPill = document.createElement('button');
    allPill.type = 'button';
    allPill.className = `genre-pill${selected.size === 0 ? ' active' : ''}`;
    allPill.textContent = t(activeLocale, 'genrePillAll');
    allPill.onclick = async () => {
      await updateState((s) => {
        s.settings.allowedGenres = [];
      });
    };
    genrePicker.append(allPill);

    for (const def of GAME_GENRES) {
      const pill = document.createElement('button');
      pill.type = 'button';
      pill.dataset.genre = def.id;
      pill.className = `genre-pill${selected.has(def.id) ? ' active' : ''}`;
      pill.textContent = t(activeLocale, GENRE_MSG_KEYS[def.id]);
      pill.onclick = async () => {
        await updateState((s) => {
          const cur = new Set<GameGenre>(s.settings.allowedGenres ?? []);
          if (cur.has(def.id)) {
            cur.delete(def.id);
          } else {
            cur.add(def.id);
          }
          s.settings.allowedGenres = GAME_GENRES.map((g) => g.id).filter((id) => cur.has(id));
        });
      };
      genrePicker.append(pill);
    }
  }

  onlySteamEl.checked = state.settings.onlySteamThirdParty;
  autoRedeemEl.checked = state.settings.autoRedeemKeys;
  notifEl.checked = state.settings.notifications;
  freqEl.value = state.settings.frequency;
  dailyHourEl.classList.toggle('hidden', state.settings.frequency !== '24h');
  dailyHourEl.value = String(state.settings.dailyHour ?? 18);
  awaAutoClaimEl.checked = state.settings.alienwareAutoClaim;
  awaMaxArpEl.value = String(state.settings.alienwareMaxArp ?? 0);
  awaMaxArpEl.disabled = !state.settings.alienwareAutoClaim;
  awaQuestsEl.checked = state.settings.alienwareQuests;
  wheelEl.checked = state.settings.indiegalaWheel;
  reviewEl.value =
    state.settings.steamMinReview === null ? 'any' : String(state.settings.steamMinReview);
  epicSalesEl.checked = state.settings.epicSales100;
  epicAndroidEl.checked = state.settings.epicAndroid;
  epicIosEl.checked = state.settings.epicIos;

  const grid = document.getElementById('stores-grid')!;
  grid.replaceChildren();

  for (const store of STORE_IDS) {
    const health = state.health[store];
    const storeAvail = state.games.filter(
      (g) => g.store === store && g.status === 'available',
    ).length;

    const card = document.createElement('div');
    card.className = 'store-card';

    const top = document.createElement('div');
    top.className = 'store-card-top';

    const tile = document.createElement('div');
    tile.className = 'icon-tile';
    tile.append(createStoreIcon(store, 'store-tile-logo'));

    const switchLabel = document.createElement('label');
    switchLabel.className = 'switch';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = state.settings.stores[store];
    input.onchange = () => {
      if (input.checked && chrome.permissions?.request) {
        void chrome.permissions
          .request({ origins: [...STORE_REQUIRED_ORIGINS[store]] })
          .catch(() => undefined);
      }
      void updateState((s) => {
        s.settings.stores[store] = input.checked;
      });
    };
    const slider = document.createElement('span');
    slider.className = 'slider';
    switchLabel.append(input, slider);

    top.append(tile, switchLabel);

    const body = document.createElement('div');
    const title = document.createElement('div');
    title.className = 'store-card-title';
    title.append(makeBdi(STORE_LABELS[store]));

    const status = document.createElement('div');
    status.className = 'store-card-status';
    const dot = document.createElement('span');
    dot.className = `status-dot dot-${health.login}`;
    const statusText = document.createElement('span');

    const statusParts = [loginStatusText(health.login)];
    if (health.accountInfo) statusParts.push(health.accountInfo);
    if (storeAvail > 0) {
      statusParts.push(
        t(
          activeLocale,
          storeAvail === 1 ? 'storeAvailableCount' : 'storeAvailableCountPlural',
          { n: formatLocaleNumber(activeLocale, storeAvail) },
        ),
      );
    }
    statusText.append(makeBdi(statusParts.join(' · ')));
    status.append(dot, statusText);

    body.append(title, status);

    const footer = document.createElement('div');
    footer.className = 'store-card-footer';
    const loginBtn = document.createElement('a');
    loginBtn.className =
      health.login === 'logged_in' ? 'btn-secondary compact' : 'btn-primary compact';
    loginBtn.href = STORE_LOGIN_URLS[store];
    loginBtn.target = '_blank';
    loginBtn.rel = 'noopener noreferrer';
    loginBtn.textContent =
      health.login === 'logged_in'
        ? t(activeLocale, 'btnOpenStore')
        : t(activeLocale, 'btnConnect');
    footer.append(loginBtn);

    card.append(top, body, footer);
    grid.append(card);
  }
}

function renderHistory(state: ExtensionState): void {
  const container = document.getElementById('activity-list')!;
  container.replaceChildren();

  if (state.activity.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = t(activeLocale, 'emptyHistory');
    container.append(empty);
    return;
  }

  const bcp47 = LOCALE_MAP[activeLocale]?.bcp47 ?? 'en';
  for (const item of state.activity) {
    const el = document.createElement('div');
    el.className = 'activity-item';
    const time = new Date(item.timestamp).toLocaleTimeString(bcp47, {
      hour: '2-digit',
      minute: '2-digit',
    });
    const storeName =
      item.store === 'system' ? t(activeLocale, 'systemActor') : STORE_LABELS[item.store];

    const top = document.createElement('div');
    top.className = 'activity-top';
    const storeSpan = document.createElement('span');
    storeSpan.className = 'activity-store';
    storeSpan.append(makeBdi(storeName));
    const timeSpan = document.createElement('span');
    timeSpan.dir = 'ltr';
    timeSpan.textContent = time;
    top.append(storeSpan, timeSpan);

    const msgDiv = document.createElement('div');
    msgDiv.append(makeBdi(item.message));

    el.append(top, msgDiv);
    container.append(el);
  }
}

let isRendering = false;
let pendingRenderOptions: { restoreSavedScroll?: boolean } | null = null;

async function render(options: { restoreSavedScroll?: boolean } = {}): Promise<void> {
  if (isRendering) {
    pendingRenderOptions = {
      restoreSavedScroll: Boolean(
        pendingRenderOptions?.restoreSavedScroll || options.restoreSavedScroll,
      ),
    };
    return;
  }

  isRendering = true;
  try {
    const mainScroll = document.querySelector<HTMLElement>('.main-scroll')!;
    const scrollKey = currentScrollKey();
    const targetScrollTop = options.restoreSavedScroll
      ? (scrollMap[scrollKey] ?? 0)
      : mainScroll.scrollTop;

    const state = await loadState();
    activeLocale = resolveActiveLocale(state.settings.language);
    translateStaticDom(activeLocale);

    const permStatus = await getMissingStorePermissions(state.settings.stores);
    cachedMissingStores = permStatus.missingStores;
    cachedMissingOrigins = permStatus.missingOrigins;
    isRestoringScroll = true;

    syncActiveTabDom();

    const liveStep = state.activity[0]?.message;
    const eyebrowEl = document.getElementById('last-check')!;
    eyebrowEl.textContent = state.isChecking
      ? liveStep || t(activeLocale, 'checkingStores')
      : formatRelativeTime(state.lastCheckAt);
    eyebrowEl.title = eyebrowEl.textContent;

    document.getElementById('claimed-counter')!.textContent = t(activeLocale, 'claimedCounter', {
      n: formatLocaleNumber(activeLocale, state.totalClaimed),
    });

    const availCount = state.games.filter((g) => g.status === 'available').length;
    document.getElementById('nav-count-games')!.textContent = formatLocaleNumber(
      activeLocale,
      availCount,
    );
    document.getElementById('nav-count-keys')!.textContent = formatLocaleNumber(
      activeLocale,
      state.savedKeys.length,
    );

    const checkBtn = document.getElementById('btn-check-now') as HTMLButtonElement;
    const claimAllBtn = document.getElementById('btn-claim-all') as HTMLButtonElement;
    checkBtn.disabled = state.isChecking;
    claimAllBtn.disabled = state.isChecking;
    checkBtn.textContent = state.isChecking
      ? t(activeLocale, 'btnChecking')
      : t(activeLocale, 'btnCheckNow');
    claimAllBtn.textContent = state.isChecking
      ? t(activeLocale, 'btnClaiming')
      : t(activeLocale, 'btnClaimAll');

    document.getElementById('search-box-wrap')!.classList.toggle('hidden', currentTab !== 'games');
    const titleKey = VIEW_TITLE_KEYS[currentTab] ?? 'viewTitleGames';
    document.getElementById('view-title')!.textContent = t(activeLocale, titleKey);

    renderSidebarStores(state);
    renderFilterBars(state);
    renderAlerts(state);
    renderGames(state);
    renderKeys(state);
    renderStoresAndAutomation(state);
    renderHistory(state);

    mainScroll.scrollTop = targetScrollTop;
    requestAnimationFrame(() => {
      mainScroll.scrollTop = targetScrollTop;
      isRestoringScroll = false;
    });
  } finally {
    isRendering = false;
    if (pendingRenderOptions) {
      const nextOpts = pendingRenderOptions;
      pendingRenderOptions = null;
      void render(nextOpts);
    }
  }
}

function setupListeners(): void {
  const mainScroll = document.querySelector<HTMLElement>('.main-scroll')!;
  mainScroll.addEventListener(
    'scroll',
    () => {
      if (isRestoringScroll) return;
      scrollMap[currentScrollKey()] = Math.round(mainScroll.scrollTop);
      scheduleSaveUiState();
    },
    { passive: true },
  );

  const flushUiState = () => {
    if (!isRestoringScroll) {
      scrollMap[currentScrollKey()] = Math.round(mainScroll.scrollTop);
    }
    void saveUiState();
  };
  window.addEventListener('pagehide', flushUiState);
  document.addEventListener(
    'pointerdown',
    () => {
      if (scrollSaveTimer !== null) {
        flushUiState();
      }
    },
    { capture: true },
  );
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      flushUiState();
    }
  });

  const isTabMode = new URLSearchParams(location.search).get('mode') === 'tab';
  const popoutBtn = document.getElementById('btn-popout') as HTMLButtonElement;
  if (isTabMode) {
    document.body.classList.add('tab-mode');
    popoutBtn.classList.add('hidden');
  } else {
    popoutBtn.onclick = async () => {
      flushUiState();
      await chrome.tabs.create({
        url: chrome.runtime.getURL('popup/popup.html?mode=tab'),
        active: true,
      });
      window.close();
    };
  }

  document.querySelectorAll<HTMLButtonElement>('.nav-item').forEach((navBtn) => {
    navBtn.onclick = () => {
      const nextTab = navBtn.dataset.tab ?? 'games';
      if (nextTab === currentTab) return;
      scrollMap[currentScrollKey()] = Math.round(mainScroll.scrollTop);
      currentTab = nextTab;
      syncActiveTabDom();
      void saveUiState();
      void render({ restoreSavedScroll: true });
    };
  });

  const searchInput = document.getElementById('search-input') as HTMLInputElement;
  searchInput.value = searchQuery;
  searchInput.oninput = () => {
    searchQuery = searchInput.value;
    scrollMap[currentScrollKey()] = 0;
    scheduleSaveUiState();
    void render({ restoreSavedScroll: true });
  };
  document.addEventListener('keydown', (e) => {
    if (e.key === '/' && document.activeElement !== searchInput && currentTab === 'games') {
      e.preventDefault();
      searchInput.focus();
    }
  });

  document.querySelectorAll<HTMLButtonElement>('.filter-btn').forEach((btn) => {
    btn.onclick = () => {
      const nextFilter = (btn.dataset.store as 'all' | StoreId) ?? 'all';
      if (nextFilter === currentFilter) return;
      scrollMap[currentScrollKey()] = Math.round(mainScroll.scrollTop);
      currentFilter = nextFilter;
      void saveUiState();
      void render({ restoreSavedScroll: true });
    };
  });

  document.querySelectorAll<HTMLButtonElement>('.seg-btn[data-status]').forEach((btn) => {
    btn.onclick = () => {
      const nextStatus = (btn.dataset.status as StatusFilter) ?? 'all';
      if (nextStatus === currentStatusFilter) return;
      scrollMap[currentScrollKey()] = Math.round(mainScroll.scrollTop);
      currentStatusFilter = nextStatus;
      void saveUiState();
      void render({ restoreSavedScroll: true });
    };
  });

  document.querySelectorAll<HTMLButtonElement>('.seg-btn[data-kind]').forEach((btn) => {
    btn.onclick = () => {
      const nextKind = (btn.dataset.kind as KindFilter) ?? 'all';
      if (nextKind === currentKindFilter) return;
      scrollMap[currentScrollKey()] = Math.round(mainScroll.scrollTop);
      currentKindFilter = nextKind;
      void saveUiState();
      void render({ restoreSavedScroll: true });
    };
  });

  const genreSelect = document.getElementById('filter-genre') as HTMLSelectElement;
  genreSelect.onchange = () => {
    const nextGenre = (genreSelect.value as GenreFilter) || 'all';
    if (nextGenre === currentGenreFilter) return;
    scrollMap[currentScrollKey()] = Math.round(mainScroll.scrollTop);
    currentGenreFilter = nextGenre;
    void saveUiState();
    void render({ restoreSavedScroll: true });
  };

  const platSelect = document.getElementById('filter-plat') as HTMLSelectElement;
  platSelect.onchange = () => {
    const nextPlat = (platSelect.value as PlatFilter) || 'all';
    if (nextPlat === currentPlatFilter) return;
    scrollMap[currentScrollKey()] = Math.round(mainScroll.scrollTop);
    currentPlatFilter = nextPlat;
    void saveUiState();
    void render({ restoreSavedScroll: true });
  };

  const sortSelect = document.getElementById('filter-sort') as HTMLSelectElement;
  sortSelect.onchange = () => {
    const nextSort = (sortSelect.value as SortMode) || 'priority';
    if (nextSort === currentSortMode) return;
    scrollMap[currentScrollKey()] = Math.round(mainScroll.scrollTop);
    currentSortMode = nextSort;
    void saveUiState();
    void render({ restoreSavedScroll: true });
  };

  document.getElementById('btn-reset-filters')!.onclick = () => {
    currentFilter = 'all';
    currentStatusFilter = 'all';
    currentKindFilter = 'all';
    currentGenreFilter = 'all';
    currentPlatFilter = 'all';
    currentSortMode = 'priority';
    searchQuery = '';
    searchInput.value = '';
    scrollMap[currentScrollKey()] = 0;
    void saveUiState();
    void render({ restoreSavedScroll: true });
  };

  document.getElementById('btn-quick-dlc')!.onclick = async () => {
    await updateState((s) => {
      s.settings.claimDlcs = !s.settings.claimDlcs;
    });
  };

  document.getElementById('btn-quick-arp')!.onclick = async () => {
    if (currentFilter !== 'alienware') {
      scrollMap[currentScrollKey()] = Math.round(mainScroll.scrollTop);
      currentFilter = 'alienware';
      void saveUiState();
      await render({ restoreSavedScroll: true });
      return;
    }
    await updateState((s) => {
      s.settings.alienwareAutoClaim = !s.settings.alienwareAutoClaim;
    });
  };

  const gamesAwaAutoEl = document.getElementById('opt-games-awa-autoclaim') as HTMLInputElement;
  gamesAwaAutoEl.onchange = async () => {
    await updateState((s) => {
      s.settings.alienwareAutoClaim = gamesAwaAutoEl.checked;
    });
  };

  const gamesAwaMaxEl = document.getElementById('opt-games-awa-max-arp') as HTMLSelectElement;
  gamesAwaMaxEl.onchange = async () => {
    await updateState((s) => {
      s.settings.alienwareMaxArp = Number(gamesAwaMaxEl.value) || 0;
    });
  };

  document.getElementById('btn-check-now')!.onclick = () => {
    const permReq =
      cachedMissingOrigins.length > 0 && chrome.permissions?.request
        ? chrome.permissions.request({ origins: [...cachedMissingOrigins] }).catch(() => false)
        : Promise.resolve(true);

    void permReq.then(async () => {
      await chrome.runtime.sendMessage({ target: 'background', action: 'runCheck' });
      await render();
    });
  };

  document.getElementById('btn-claim-all')!.onclick = () => {
    const permReq =
      cachedMissingOrigins.length > 0 && chrome.permissions?.request
        ? chrome.permissions.request({ origins: [...cachedMissingOrigins] }).catch(() => false)
        : Promise.resolve(true);

    void permReq.then(async () => {
      await chrome.runtime.sendMessage({
        target: 'background',
        action: 'runCheck',
        forceClaim: true,
      });
      await render();
    });
  };

  const langSelect = document.getElementById('opt-language') as HTMLSelectElement;
  langSelect.onchange = async () => {
    const nextLang = (langSelect.value || 'auto') as LanguageSetting;
    await updateState((s) => {
      s.settings.language = nextLang;
    });
  };

  const autoClaimEl = document.getElementById('opt-autoclaim') as HTMLInputElement;
  autoClaimEl.onchange = async () => {
    await updateState((s) => {
      s.settings.autoClaim = autoClaimEl.checked;
    });
  };

  const claimDlcsEl = document.getElementById('opt-claim-dlcs') as HTMLInputElement;
  claimDlcsEl.onchange = async () => {
    await updateState((s) => {
      s.settings.claimDlcs = claimDlcsEl.checked;
    });
  };

  const claimPlaytestsEl = document.getElementById('opt-claim-playtests') as HTMLInputElement;
  claimPlaytestsEl.onchange = async () => {
    await updateState((s) => {
      s.settings.claimPlaytests = claimPlaytestsEl.checked;
    });
  };

  const blockedKwEl = document.getElementById('opt-blocked-keywords') as HTMLInputElement;
  const commitBlockedKeywords = async () => {
    const parsed = parseBlockedKeywords(blockedKwEl.value);
    blockedKwEl.value = parsed.join(', ');
    await updateState((s) => {
      s.settings.blockedKeywords = parsed;
    });
  };
  blockedKwEl.onchange = () => {
    void commitBlockedKeywords();
  };

  const onlySteamEl = document.getElementById('opt-only-steam') as HTMLInputElement;
  onlySteamEl.onchange = async () => {
    await updateState((s) => {
      s.settings.onlySteamThirdParty = onlySteamEl.checked;
    });
  };

  const autoRedeemEl = document.getElementById('opt-autoredeem-keys') as HTMLInputElement;
  autoRedeemEl.onchange = async () => {
    await updateState((s) => {
      s.settings.autoRedeemKeys = autoRedeemEl.checked;
    });
  };

  const notifEl = document.getElementById('opt-notifications') as HTMLInputElement;
  notifEl.onchange = async () => {
    await updateState((s) => {
      s.settings.notifications = notifEl.checked;
    });
  };

  const freqEl = document.getElementById('opt-frequency') as HTMLSelectElement;
  const dailyHourEl = document.getElementById('opt-daily-hour') as HTMLSelectElement;
  for (let h = 0; h < 24; h++) {
    const opt = document.createElement('option');
    opt.value = String(h);
    opt.textContent = `${String(h).padStart(2, '0')}:00`;
    dailyHourEl.append(opt);
  }
  freqEl.onchange = async () => {
    const freq = freqEl.value as ClaimFrequency;
    dailyHourEl.classList.toggle('hidden', freq !== '24h');
    await updateState((s) => {
      s.settings.frequency = freq;
    });
  };
  dailyHourEl.onchange = async () => {
    await updateState((s) => {
      s.settings.dailyHour = Number(dailyHourEl.value);
    });
  };

  const awaAutoClaimEl = document.getElementById('opt-alienware-autoclaim') as HTMLInputElement;
  awaAutoClaimEl.onchange = async () => {
    await updateState((s) => {
      s.settings.alienwareAutoClaim = awaAutoClaimEl.checked;
    });
  };

  const awaMaxArpEl = document.getElementById('opt-alienware-max-arp') as HTMLSelectElement;
  awaMaxArpEl.onchange = async () => {
    await updateState((s) => {
      s.settings.alienwareMaxArp = Number(awaMaxArpEl.value) || 0;
    });
  };

  const awaQuestsEl = document.getElementById('opt-alienware-quests') as HTMLInputElement;
  awaQuestsEl.onchange = async () => {
    await updateState((s) => {
      s.settings.alienwareQuests = awaQuestsEl.checked;
    });
  };

  const wheelEl = document.getElementById('opt-indiegala-wheel') as HTMLInputElement;
  wheelEl.onchange = async () => {
    await updateState((s) => {
      s.settings.indiegalaWheel = wheelEl.checked;
    });
  };

  const reviewEl = document.getElementById('opt-steam-review') as HTMLSelectElement;
  reviewEl.onchange = async () => {
    await updateState((s) => {
      s.settings.steamMinReview = reviewEl.value === 'any' ? null : Number(reviewEl.value);
    });
  };

  const epicSalesEl = document.getElementById('opt-epic-sales') as HTMLInputElement;
  epicSalesEl.onchange = async () => {
    await updateState((s) => {
      s.settings.epicSales100 = epicSalesEl.checked;
    });
  };

  const epicAndroidEl = document.getElementById('opt-epic-android') as HTMLInputElement;
  epicAndroidEl.onchange = async () => {
    await updateState((s) => {
      s.settings.epicAndroid = epicAndroidEl.checked;
    });
  };

  const epicIosEl = document.getElementById('opt-epic-ios') as HTMLInputElement;
  epicIosEl.onchange = async () => {
    await updateState((s) => {
      s.settings.epicIos = epicIosEl.checked;
    });
  };

  const backupStatus = document.getElementById('backup-status')!;
  document.getElementById('btn-export-backup')!.onclick = async () => {
    const json = await exportStateBackup();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const day = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = `monkey-grab-backup-${day}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    backupStatus.dataset.customNotice = '1';
    backupStatus.textContent = t(activeLocale, 'backupExportOk');
  };

  const fileImport = document.getElementById('file-import-backup') as HTMLInputElement;
  document.getElementById('btn-import-backup')!.onclick = () => {
    fileImport.click();
  };
  fileImport.onchange = async () => {
    const file = fileImport.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      await importStateBackup(text);
      backupStatus.dataset.customNotice = '1';
      backupStatus.textContent = t(activeLocale, 'backupImportOk');
      await render();
    } catch {
      backupStatus.dataset.customNotice = '1';
      backupStatus.textContent = t(activeLocale, 'backupImportErr');
    } finally {
      fileImport.value = '';
    }
  };

  document.getElementById('btn-clear-history')!.onclick = async () => {
    await chrome.runtime.sendMessage({ target: 'background', action: 'clearActivity' });
    await render();
  };

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local') return;
    if (!(STATE_STORAGE_KEY in changes)) return;
    void render();
  });
}

void (async () => {
  await loadUiState();
  const deepLinked = applyUrlDeepLinkParams();
  if (deepLinked) {
    await saveUiState();
  }
  syncActiveTabDom();
  setupListeners();
  await render({ restoreSavedScroll: !highlightedItemId });
  if (highlightedItemId) {
    const targetCard = document.querySelector<HTMLElement>('.is-highlighted');
    targetCard?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
})();
