import { normalizeAllowedGenres } from './genres';
import { normalizeLanguageSetting } from './i18n';
import {
  decryptSecretAtRest,
  encryptSecretAtRest,
  redactKeysInText,
  sanitizeHttpsImageUrl,
  sanitizeStoreExternalUrl,
} from './security';
import type {
  ActivityEntry,
  ClaimFrequency,
  ExtensionSettings,
  ExtensionState,
  KeyPlatformKind,
  LoginStatus,
  SavedKey,
  StoreHealth,
  StoreId,
} from './types';

export const CLAIM_RETRY_COOLDOWN_MS = 12 * 60 * 60_000;
const CURRENT_SCHEMA_VERSION = 3;

export const DEFAULT_SETTINGS: ExtensionSettings = {
  autoClaim: true,
  claimDlcs: false,
  claimPlaytests: true,
  onlySteamThirdParty: false,
  alienwareAutoClaim: true,
  alienwareMaxArp: 0,
  autoRedeemKeys: true,
  notifications: true,
  frequency: '6h',
  dailyHour: 18,
  steamMinReview: null,
  epicSales100: true,
  epicAndroid: false,
  epicIos: false,
  indiegalaWheel: true,
  alienwareQuests: true,
  language: 'auto',
  blockedKeywords: [],
  allowedGenres: [],
  stores: {
    epic: true,
    steam: true,
    gog: true,
    indiegala: true,
    prime: true,
    alienware: true,
    amdgaming: true,
  },
};

function defaultHealth(): Record<StoreId, StoreHealth> {
  return {
    epic: { login: 'unknown', updatedAt: 0 },
    steam: { login: 'unknown', updatedAt: 0 },
    gog: { login: 'unknown', updatedAt: 0 },
    indiegala: { login: 'unknown', updatedAt: 0 },
    prime: { login: 'unknown', updatedAt: 0 },
    alienware: { login: 'unknown', updatedAt: 0 },
    amdgaming: { login: 'unknown', updatedAt: 0 },
  };
}

export const DEFAULT_STATE: ExtensionState = {
  schemaVersion: CURRENT_SCHEMA_VERSION,
  settings: DEFAULT_SETTINGS,
  games: [],
  knownGameIds: [],
  savedKeys: [],
  claimedIds: [],
  unavailableIds: [],
  ignoredIds: [],
  claimAttempts: {},
  totalClaimed: 0,
  lastCheckAt: null,
  lastWheelSpinAt: null,
  lastAwaQuestAt: null,
  isChecking: false,
  health: defaultHealth(),
  activity: [],
};

const STORAGE_KEY = 'fgc_state_v1';
const VALID_STORES = new Set<string>([
  'epic',
  'steam',
  'gog',
  'indiegala',
  'prime',
  'alienware',
  'amdgaming',
]);

export function parseBlockedKeywords(raw: string | readonly string[] | undefined | null): string[] {
  const parts = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
      ? raw.split(/[,;\n]+/)
      : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of parts) {
    if (typeof p !== 'string') continue;
    const clean = p.trim().toLowerCase();
    if (clean.length >= 2 && clean.length <= 48 && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out.slice(0, 40);
}

function stripDiacritics(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

export function isGameBlockedByKeywords(
  title: string,
  keywords: readonly string[] | undefined | null,
): boolean {
  if (!title || !keywords || keywords.length === 0) return false;
  const hay = stripDiacritics(title);
  return keywords.some((kw) => {
    const clean = stripDiacritics(kw.trim());
    return clean.length >= 2 && hay.includes(clean);
  });
}

export function classifyKeyFormat(code: string): KeyPlatformKind {
  const clean = code.trim().toUpperCase();
  if (/^[A-Z0-9]{5}-[A-Z0-9]{5}-[A-Z0-9]{5}$/.test(clean)) {
    return 'steam';
  }
  if (/^(?=[A-Z0-9]*[A-Z])(?=[A-Z0-9]*[0-9])[A-Z0-9]{16,22}$/.test(clean)) {
    return 'gog';
  }
  return 'generic';
}

function normalizeSavedKeys(raw: unknown): SavedKey[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (k): k is Partial<SavedKey> => Boolean(k && typeof k === 'object' && typeof k.code === 'string'),
    )
    .map((k) => {
      const code = (k.code ?? '').trim();
      const store = VALID_STORES.has(k.store as string) ? (k.store as StoreId) : 'alienware';
      return {
        id:
          typeof k.id === 'string' && k.id
            ? k.id
            : `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        store,
        title: typeof k.title === 'string' && k.title ? k.title : store.toUpperCase(),
        code,
        kind:
          k.kind === 'steam' || k.kind === 'gog' || k.kind === 'generic'
            ? k.kind
            : classifyKeyFormat(code),
        platformLabel: typeof k.platformLabel === 'string' ? k.platformLabel : undefined,
        redeemed: Boolean(k.redeemed),
        note: typeof k.note === 'string' ? k.note : undefined,
        url: typeof k.url === 'string' ? sanitizeStoreExternalUrl(k.url, store, '') : '',
        createdAt: typeof k.createdAt === 'number' ? k.createdAt : Date.now(),
      };
    });
}

function normalizeStateObject(saved: Partial<ExtensionState> | undefined): ExtensionState {
  if (!saved) {
    return structuredClone(DEFAULT_STATE);
  }

  const isUpgradeFromV1 = (saved.schemaVersion ?? 1) < 2;

  const rawAttempts = saved.claimAttempts ?? {};
  const claimAttempts: Record<string, number> = {};
  if (typeof rawAttempts === 'object' && rawAttempts !== null) {
    for (const [k, v] of Object.entries(rawAttempts)) {
      if (typeof v === 'number' && Number.isFinite(v)) {
        claimAttempts[k] = v;
      }
    }
  }

  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    settings: {
      ...DEFAULT_SETTINGS,
      ...saved.settings,
      claimDlcs:
        typeof saved.settings?.claimDlcs === 'boolean'
          ? saved.settings.claimDlcs
          : DEFAULT_SETTINGS.claimDlcs,
      claimPlaytests:
        typeof saved.settings?.claimPlaytests === 'boolean'
          ? saved.settings.claimPlaytests
          : DEFAULT_SETTINGS.claimPlaytests,
      onlySteamThirdParty:
        typeof saved.settings?.onlySteamThirdParty === 'boolean'
          ? saved.settings.onlySteamThirdParty
          : DEFAULT_SETTINGS.onlySteamThirdParty,
      alienwareAutoClaim:
        typeof saved.settings?.alienwareAutoClaim === 'boolean'
          ? saved.settings.alienwareAutoClaim
          : DEFAULT_SETTINGS.alienwareAutoClaim,
      alienwareMaxArp:
        typeof saved.settings?.alienwareMaxArp === 'number' &&
        Number.isFinite(saved.settings.alienwareMaxArp)
          ? saved.settings.alienwareMaxArp
          : DEFAULT_SETTINGS.alienwareMaxArp,
      autoRedeemKeys:
        typeof saved.settings?.autoRedeemKeys === 'boolean'
          ? saved.settings.autoRedeemKeys
          : DEFAULT_SETTINGS.autoRedeemKeys,
      notifications:
        typeof saved.settings?.notifications === 'boolean'
          ? saved.settings.notifications
          : DEFAULT_SETTINGS.notifications,
      dailyHour:
        saved.settings?.dailyHour === null || typeof saved.settings?.dailyHour === 'number'
          ? saved.settings.dailyHour
          : DEFAULT_SETTINGS.dailyHour,
      steamMinReview:
        typeof saved.settings?.steamMinReview === 'number' ? saved.settings.steamMinReview : null,
      epicSales100:
        typeof saved.settings?.epicSales100 === 'boolean'
          ? saved.settings.epicSales100
          : DEFAULT_SETTINGS.epicSales100,
      epicAndroid: Boolean(saved.settings?.epicAndroid),
      epicIos: Boolean(saved.settings?.epicIos),
      indiegalaWheel: isUpgradeFromV1
        ? true
        : typeof saved.settings?.indiegalaWheel === 'boolean'
          ? saved.settings.indiegalaWheel
          : DEFAULT_SETTINGS.indiegalaWheel,
      alienwareQuests:
        typeof saved.settings?.alienwareQuests === 'boolean'
          ? saved.settings.alienwareQuests
          : DEFAULT_SETTINGS.alienwareQuests,
      language: normalizeLanguageSetting(saved.settings?.language),
      blockedKeywords: parseBlockedKeywords(saved.settings?.blockedKeywords),
      allowedGenres: normalizeAllowedGenres(saved.settings?.allowedGenres),
      stores: {
        ...DEFAULT_SETTINGS.stores,
        ...saved.settings?.stores,
      },
    },
    games: Array.isArray(saved.games)
      ? saved.games
          .filter((g) => VALID_STORES.has(g.store as string))
          .map((g) => ({
            ...g,
            genres: Array.isArray(g.genres) ? normalizeAllowedGenres(g.genres) : undefined,
            url: sanitizeStoreExternalUrl(g.url, g.store, ''),
            imageUrl: sanitizeHttpsImageUrl(g.imageUrl),
          }))
      : [],
    knownGameIds: Array.isArray(saved.knownGameIds) ? saved.knownGameIds : [],
    savedKeys: normalizeSavedKeys(saved.savedKeys),
    claimedIds: Array.isArray(saved.claimedIds) ? saved.claimedIds : [],
    unavailableIds: Array.isArray(saved.unavailableIds) ? saved.unavailableIds : [],
    ignoredIds: Array.isArray(saved.ignoredIds)
      ? saved.ignoredIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
      : [],
    claimAttempts,
    totalClaimed: typeof saved.totalClaimed === 'number' ? saved.totalClaimed : 0,
    lastCheckAt: typeof saved.lastCheckAt === 'number' ? saved.lastCheckAt : null,
    lastWheelSpinAt: typeof saved.lastWheelSpinAt === 'number' ? saved.lastWheelSpinAt : null,
    lastAwaQuestAt: typeof saved.lastAwaQuestAt === 'number' ? saved.lastAwaQuestAt : null,
    isChecking: Boolean(saved.isChecking),
    health: {
      ...defaultHealth(),
      ...Object.fromEntries(
        Object.entries(saved.health ?? {}).filter(([k]) => VALID_STORES.has(k)),
      ),
    },
    activity: Array.isArray(saved.activity)
      ? saved.activity.filter((a) => a.store === 'system' || VALID_STORES.has(a.store as string))
      : [],
  };
}

export async function loadState(): Promise<ExtensionState> {
  const raw = await chrome.storage.local.get(STORAGE_KEY);
  const normalized = normalizeStateObject(raw[STORAGE_KEY] as Partial<ExtensionState> | undefined);
  if (normalized.savedKeys.length > 0) {
    normalized.savedKeys = await Promise.all(
      normalized.savedKeys.map(async (k) => {
        const plain = await decryptSecretAtRest(k.code);
        return { ...k, code: plain || k.code };
      }),
    );
  }
  return normalized;
}

let writeQueue: Promise<void> = Promise.resolve();

export function updateState(
  updater: (state: ExtensionState) => ExtensionState | void,
): Promise<ExtensionState> {
  const next = writeQueue.then(async () => {
    const current = await loadState();
    const result = updater(current) ?? current;
    const diskCopy: ExtensionState =
      result.savedKeys.length > 0
        ? {
            ...result,
            savedKeys: await Promise.all(
              result.savedKeys.map(async (k) => ({
                ...k,
                code: await encryptSecretAtRest(k.code),
              })),
            ),
          }
        : result;
    await chrome.storage.local.set({ [STORAGE_KEY]: diskCopy });
    return result;
  });
  writeQueue = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

export async function exportStateBackup(): Promise<string> {
  const state = await loadState();
  const payload = {
    version: 2,
    exportedAt: new Date().toISOString(),
    state: {
      ...state,
      isChecking: false,
    },
  };
  return JSON.stringify(payload, null, 2);
}

export async function importStateBackup(rawJson: string): Promise<ExtensionState> {
  const parsed = JSON.parse(rawJson) as { state?: Partial<ExtensionState> } | Partial<ExtensionState>;
  const candidate =
    parsed && typeof parsed === 'object' && 'state' in parsed && parsed.state
      ? parsed.state
      : (parsed as Partial<ExtensionState>);
  const normalized = normalizeStateObject(candidate);
  normalized.isChecking = false;
  return updateState(() => normalized);
}

export function appendActivity(
  state: ExtensionState,
  store: StoreId | 'system',
  level: ActivityEntry['level'],
  message: string,
): void {
  const entry: ActivityEntry = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: Date.now(),
    store,
    level,
    message: redactKeysInText(message),
  };
  state.activity = [entry, ...state.activity].slice(0, 80);
}

export function saveCapturedKey(
  state: ExtensionState,
  store: StoreId,
  title: string,
  code: string,
  url: string,
  preferredKind?: KeyPlatformKind,
  platformLabel?: string,
): SavedKey | null {
  const normalized = code.trim();
  if (!normalized) return null;
  const existing = state.savedKeys.find((k) => k.code.toUpperCase() === normalized.toUpperCase());
  if (existing) return existing;

  const created: SavedKey = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    store,
    title: title.trim() || store.toUpperCase(),
    code: normalized,
    kind: preferredKind ?? classifyKeyFormat(normalized),
    platformLabel,
    redeemed: false,
    url,
    createdAt: Date.now(),
  };
  state.savedKeys = [created, ...state.savedKeys].slice(0, 120);
  return created;
}

export function isRetryCoolingDown(
  attempts: Readonly<Record<string, number>>,
  gameId: string,
  now = Date.now(),
  cooldownMs = CLAIM_RETRY_COOLDOWN_MS,
): boolean {
  const last = attempts[gameId];
  if (!last) return false;
  return now - last < cooldownMs;
}

export function updateStoreLogin(
  state: ExtensionState,
  store: StoreId,
  login: LoginStatus,
): void {
  if (login === 'unknown') return;
  state.health[store] = {
    ...state.health[store],
    login,
    updatedAt: Date.now(),
    ...(login === 'logged_in' ? { needsAction: false, actionMessage: undefined } : {}),
  };
}

export function frequencyToMinutes(freq: ClaimFrequency): number {
  switch (freq) {
    case 'startup':
      return 0;
    case '1h':
      return 60;
    case '6h':
      return 360;
    case '12h':
      return 720;
    case '24h':
      return 1440;
  }
}

export function isCheckDue(
  lastCheckAt: number | null,
  freq: ClaimFrequency,
  now = Date.now(),
  dailyHour: number | null = null,
): boolean {
  if (lastCheckAt === null) return true;
  if (freq === '24h' && dailyHour !== null) {
    const lastDate = new Date(lastCheckAt);
    const nowDate = new Date(now);
    if (lastDate.toDateString() === nowDate.toDateString()) return false;
    return nowDate.getHours() >= dailyHour;
  }
  const minutes = frequencyToMinutes(freq);
  if (minutes === 0) return false;
  return now - lastCheckAt >= minutes * 60_000;
}
