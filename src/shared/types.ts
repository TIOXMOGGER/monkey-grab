import type { LanguageSetting } from './i18n';

export type StoreId =
  | 'epic'
  | 'steam'
  | 'gog'
  | 'indiegala'
  | 'prime'
  | 'alienware'
  | 'amdgaming';

export type ClaimFrequency = 'startup' | '1h' | '6h' | '12h' | '24h';

export type GameStatus = 'available' | 'claimed' | 'upcoming' | 'unavailable';

export type ItemKind = 'game' | 'dlc' | 'playtest';

export type GameGenre =
  | 'acao'
  | 'aventura'
  | 'tiro'
  | 'rpg'
  | 'estrategia'
  | 'simulacao'
  | 'corrida_esporte'
  | 'terror'
  | 'puzzle_casual';

export type RedeemPlatform =
  | 'steam'
  | 'epic'
  | 'gog'
  | 'amazon'
  | 'microsoft'
  | 'drmfree'
  | 'other';

export interface FreeGame {
  id: string;
  title: string;
  store: StoreId;
  url: string;
  imageUrl: string;
  status: GameStatus;
  itemKind?: ItemKind;
  genres?: GameGenre[];
  redeemPlatform?: RedeemPlatform;
  platformLabel?: string;
  arpCost?: number;
  pointsNote?: string;
  keysLeft?: number;
  requiredTier?: number;
  subtitle?: string;
  isNew?: boolean;
  startDate?: string;
  endDate?: string;
  meta?: string;
}

export type KeyPlatformKind = 'steam' | 'gog' | 'generic';

export type ExtensionTabId = 'games' | 'keys' | 'stores' | 'automation' | 'history';

export type NotificationTarget =
  | {
      kind: 'external_url';
      url: string;
      store?: StoreId;
      tabId?: number;
    }
  | {
      kind: 'extension_view';
      tab: ExtensionTabId;
      store?: StoreId | 'all';
      highlightId?: string;
    };

export interface SavedKey {
  id: string;
  store: StoreId;
  title: string;
  code: string;
  kind: KeyPlatformKind;
  platformLabel?: string;
  redeemed: boolean;
  note?: string;
  url: string;
  createdAt: number;
}

export type LoginStatus = 'logged_in' | 'logged_out' | 'unknown';

export interface StoreHealth {
  login: LoginStatus;
  lastError?: string;
  needsAction?: boolean;
  actionMessage?: string;
  accountInfo?: string;
  updatedAt: number;
}

export interface ActivityEntry {
  id: string;
  timestamp: number;
  store: StoreId | 'system';
  level: 'info' | 'success' | 'warn' | 'error';
  message: string;
}

export interface ExtensionSettings {
  autoClaim: boolean;
  claimDlcs: boolean;
  claimPlaytests: boolean;
  onlySteamThirdParty: boolean;
  alienwareAutoClaim: boolean;
  alienwareMaxArp: number;
  autoRedeemKeys: boolean;
  notifications: boolean;
  frequency: ClaimFrequency;
  dailyHour: number | null;
  steamMinReview: number | null;
  epicSales100: boolean;
  epicAndroid: boolean;
  epicIos: boolean;
  indiegalaWheel: boolean;
  alienwareQuests: boolean;
  language: LanguageSetting;
  blockedKeywords: string[];
  allowedGenres: GameGenre[];
  stores: {
    epic: boolean;
    steam: boolean;
    gog: boolean;
    indiegala: boolean;
    prime: boolean;
    alienware: boolean;
    amdgaming: boolean;
  };
}

export interface ExtensionState {
  schemaVersion?: number;
  settings: ExtensionSettings;
  games: FreeGame[];
  knownGameIds: string[];
  savedKeys: SavedKey[];
  claimedIds: string[];
  unavailableIds: string[];
  ignoredIds: string[];
  claimAttempts: Record<string, number>;
  totalClaimed: number;
  lastCheckAt: number | null;
  lastWheelSpinAt: number | null;
  lastAwaQuestAt: number | null;
  isChecking: boolean;
  health: Record<StoreId, StoreHealth>;
  activity: ActivityEntry[];
}

export type RuntimeMessage =
  | { target: 'background'; action: 'runCheck'; forceClaim?: boolean }
  | { target: 'background'; action: 'claimSingleGame'; gameId: string }
  | { target: 'background'; action: 'redeemSavedKey'; keyId: string; targetPlatform?: 'steam' | 'gog' }
  | { target: 'background'; action: 'removeSavedKey'; keyId: string }
  | { target: 'background'; action: 'clearActivity' }
  | { target: 'background'; action: 'triggerNotificationClick'; notificationId: string }
  | { target: 'background'; action: 'bringTabToFront' }
  | { target: 'background'; action: 'releaseSenderTab' }
  | { target: 'background'; action: 'closeSenderTab' }
  | {
      target: 'background';
      action: 'reportClaimResult';
      store: StoreId;
      gameId?: string;
      status:
        | 'claimed'
        | 'owned'
        | 'unavailable'
        | 'skipped_arp'
        | 'signed_out'
        | 'captcha'
        | 'error';
      message?: string;
      code?: string;
      title?: string;
      url?: string;
      arpCost?: number;
      accountInfo?: string;
    }
  | {
      target: 'background';
      action: 'reportKeyRedeemResult';
      keyId: string;
      platform: 'steam' | 'gog';
      redeemed: boolean;
      note?: string;
    }
  | {
      target: 'background';
      action: 'reportLoginState';
      store: StoreId;
      login: LoginStatus;
      accountInfo?: string;
    }
  | {
      target: 'background';
      action: 'indiegalaWheelResult';
      status: 'spun' | 'already_spun' | 'signed_out';
      label?: string;
      detail?: string;
    }
  | {
      target: 'background';
      action: 'indiegalaGiftKeys';
      giftUrl: string;
      keys: Array<{ title: string; key: string | null; isSteam: boolean }>;
    }
  | { target: 'background'; action: 'steamAddFreeLicense'; subId: number }
  | { target: 'background'; action: 'steamPassAgeCheck' }
  | { target: 'background'; action: 'steamRegisterKey' }
  | { target: 'background'; action: 'steamRunMainBridge' }
  | { target: 'content'; action: 'ping' }
  | { target: 'content'; action: 'readFirstPartyText'; apiUrl?: string }
  | { target: 'content'; action: 'epicClaimGame'; gameId: string }
  | { target: 'content'; action: 'steamClaimGame'; gameId: string }
  | { target: 'content'; action: 'steamActivateKey'; keyId: string; code: string; title: string }
  | { target: 'content'; action: 'gogCheckAndClaim'; autoClaim: boolean }
  | { target: 'content'; action: 'gogRedeemKey'; keyId: string; code: string; title: string }
  | { target: 'content'; action: 'indiegalaClaimGame'; gameId: string }
  | { target: 'content'; action: 'indiegalaSpinWheel' }
  | { target: 'content'; action: 'indiegalaRevealGiftKey'; password?: string | null }
  | { target: 'content'; action: 'primeListOffers' }
  | { target: 'content'; action: 'primeClaimOffer'; gameId: string }
  | {
      target: 'content';
      action: 'alienwareClaimGame';
      gameId: string;
      manualClaim?: boolean;
      maxArp?: number;
    }
  | { target: 'content'; action: 'alienwareDailyQuests' }
  | { target: 'content'; action: 'amdClaimPromotion'; gameId: string; giveawayUUID?: string };
