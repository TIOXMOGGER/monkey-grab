import type { GameGenre } from './types';

export interface GenreDefinition {
  id: GameGenre;
  label: string;
  shortLabel: string;
}

export const GAME_GENRES: readonly GenreDefinition[] = [
  { id: 'acao', label: 'Ação', shortLabel: 'Ação' },
  { id: 'aventura', label: 'Aventura', shortLabel: 'Aventura' },
  { id: 'tiro', label: 'Tiro / FPS', shortLabel: 'Tiro' },
  { id: 'rpg', label: 'RPG', shortLabel: 'RPG' },
  { id: 'estrategia', label: 'Estratégia', shortLabel: 'Estratégia' },
  { id: 'simulacao', label: 'Simulação', shortLabel: 'Simulação' },
  { id: 'corrida_esporte', label: 'Corrida e Esporte', shortLabel: 'Esporte / Corrida' },
  { id: 'terror', label: 'Terror', shortLabel: 'Terror' },
  { id: 'puzzle_casual', label: 'Puzzle e Casual', shortLabel: 'Puzzle / Casual' },
] as const;

export const VALID_GAME_GENRES = new Set<string>(GAME_GENRES.map((g) => g.id));

export const GENRE_LABELS: Record<GameGenre, string> = {
  acao: 'Ação',
  aventura: 'Aventura',
  tiro: 'Tiro / FPS',
  rpg: 'RPG',
  estrategia: 'Estratégia',
  simulacao: 'Simulação',
  corrida_esporte: 'Corrida e Esporte',
  terror: 'Terror',
  puzzle_casual: 'Puzzle e Casual',
};

const STEAM_TAG_TO_GENRE: Record<number, GameGenre[]> = {
  19: ['acao'],
  1646: ['acao'],
  4158: ['acao'],
  42804: ['acao'],
  1716: ['acao'],
  3959: ['acao'],
  4106: ['acao', 'aventura'],
  21: ['aventura'],
  3834: ['aventura'],
  1695: ['aventura'],
  1742: ['aventura'],
  11014: ['aventura'],
  1774: ['tiro'],
  1663: ['tiro'],
  3814: ['tiro'],
  4637: ['tiro'],
  4255: ['tiro'],
  5547: ['tiro'],
  122: ['rpg'],
  4231: ['acao', 'rpg'],
  4434: ['rpg'],
  17305: ['estrategia', 'rpg'],
  21725: ['estrategia', 'rpg'],
  4474: ['rpg'],
  9: ['estrategia'],
  1676: ['estrategia'],
  1645: ['estrategia'],
  1741: ['estrategia'],
  1708: ['estrategia'],
  4364: ['estrategia'],
  1670: ['estrategia'],
  599: ['simulacao'],
  1643: ['simulacao'],
  12472: ['simulacao'],
  10235: ['simulacao'],
  87918: ['simulacao'],
  1662: ['simulacao'],
  699: ['corrida_esporte'],
  701: ['corrida_esporte'],
  1667: ['terror'],
  3978: ['terror'],
  1721: ['terror'],
  1664: ['puzzle_casual'],
  597: ['puzzle_casual'],
  1625: ['puzzle_casual'],
  1666: ['estrategia', 'puzzle_casual'],
};

const EPIC_TAG_TO_GENRE: Record<string, GameGenre[]> = {
  '1216': ['acao'],
  '1336': ['acao', 'aventura'],
  '1117': ['aventura'],
  '1381': ['aventura'],
  '1210': ['tiro'],
  '1294': ['tiro'],
  '1367': ['rpg'],
  '1115': ['estrategia'],
  '1121': ['estrategia'],
  '1287': ['estrategia'],
  '1393': ['simulacao'],
  '1080': ['simulacao'],
  '1212': ['corrida_esporte'],
  '1283': ['corrida_esporte'],
  '1218': ['terror'],
  '1298': ['puzzle_casual'],
  '1296': ['puzzle_casual'],
  '1151': ['puzzle_casual'],
};

const GENRE_PATTERNS: ReadonlyArray<{ genre: GameGenre; re: RegExp }> = [
  {
    genre: 'tiro',
    re: /(?:(?:\b(?:shooter|fps|first[- ]person shooter|third[- ]person shooter|shoot\s*'em\s*up|shmup|bullet\s*hell|sniper|gunfight|warfare|battlefield|counter[- ]strike|doom|quake|halo|call of duty|killing floor|payday|borderlands|valorant|overwatch|apex|tiro|disparos|tir\b|schütze|sparatutto|strzelanka|шутер|nişancı)\b)|(?:シューティング|슈팅|射击|射擊|تصويب))/i,
  },
  {
    genre: 'rpg',
    re: /(?:(?:\b(?:rpg|role[- ]playing|jrpg|arpg|crpg|mmorpg|dungeon\s*crawler|souls[- ]like|soulslike|roguelike\s*rpg|juego de rol|jeu de r[oô]le|rollenspiel|gioco di ruolo|gra fabularna|ролевая|rol yapma|baldur|witcher|elder scrolls|fallout|diablo|final fantasy|dragon age|pathfinder|divinity|pillars of eternity)\b)|(?:ロールプレイング|롤플레잉|角色扮演|تقمص الأدوار))/i,
  },
  {
    genre: 'estrategia',
    re: /(?:(?:\b(?:strategy|estrat[eé]gia|estrategia|strat[eé]gie|strategie|strategia|стратегия|strateji|tactical|tactics|turn[- ]based|rts|real[- ]time strategy|tower\s*defense|4x|grand\s*strategy|deckbuilder|card\s*battler|civilization|total war|age of empires|xcom|stellaris|crusader kings|warhammer|bloons)\b)|(?:ストラテジー|戦略|전략|策略|战略|استراتيجية))/i,
  },
  {
    genre: 'simulacao',
    re: /(?:(?:\b(?:simulation|simulator|simula[cç][aã]o|simulaci[oó]n|simulazione|symulacja|симулятор|simülasyon|simulador|tycoon|management|city\s*builder|farming|colony\s*sim|life\s*sim|parkasaurus|cities:\s*skylines|sims|planet\s*coaster|planet\s*zoo|two\s*point|farming\s*simulator|truck\s*simulator|flight\s*simulator)\b)|(?:シミュレーション|시뮬레이션|模拟|模擬|محاكاة))/i,
  },
  {
    genre: 'corrida_esporte',
    re: /(?:(?:\b(?:racing|corrida|carreras|course|rennspiel|corse|wyścigi|гонки|yarış|motorsport|drift|rally|kart|sports?|esportes?|deportes?|sport|спорт|spor|football|soccer|basketball|skate|golf|tennis|fifa|nba|f1\s*20|forza|need for speed|gran turismo|dirt\s*\d|grid|burnout|hot wheels|rocket league)\b)|(?:レーシング|スポーツ|레이싱|스포츠|竞速|体育|競速|體育|سباق|رياضة))/i,
  },
  {
    genre: 'terror',
    re: /(?:(?:\b(?:horror|terror|horreur|orrore|хоррор|ужасы|korku|survival\s*horror|psychological\s*horror|zombie|undead|lovecraft|eldritch|haunted|ghost\s*hunt|dead\s*by\s*daylight|resident\s*evil|silent\s*hill|outlast|amnesia|alan\s*wake|dead\s*space|phasmophobia|dredge|dead\s*age)\b)|(?:ホラー|공포|호러|恐怖|رعب))/i,
  },
  {
    genre: 'puzzle_casual',
    re: /(?:(?:\b(?:puzzle|quebra[- ]cabe[cç]a|rompecabezas|casse[- ]t[eê]te|rätsel|головоломка|bulmaca|casual|match[- ]3|hidden\s*object|point[- ]and[- ]click|platformer|plataforma|plateforme|plattform|платформер|visual\s*novel|cozy|relaxing|arcade\s*puzzle|tetris|portal|witness|baba\s*is\s*you|overcooked|fall\s*guys)\b)|(?:パズル|カジュアル|퍼즐|캐주얼|解谜|休闲|解謎|休閒|ألغاز))/i,
  },
  {
    genre: 'aventura',
    re: /(?:(?:\b(?:adventure|aventura|aventure|abenteuer|avventura|przygoda|приключения|macera|exploration|open[- ]world|story[- ]rich|narrative|metroidvania|quest|odyssey|expedition|tomb\s*raider|uncharted|assassin'?s\s*creed|mafia|bioshock|dishonored|subnautica|outer\s*wilds|celeste)\b)|(?:アドベンチャー|어드벤처|冒险|冒險|مغامرة))/i,
  },
  {
    genre: 'acao',
    re: /(?:(?:\b(?:action|a[cç][aã]o|acci[oó]n|aktion|azione|akcja|экшен|боевик|aksiyon|hack[- ]and[- ]slash|beat\s*'em\s*up|brawler|fighting|combat|stealth|cyberpunk|roguelike|roguelite|ghostrunner|dead\s*cells|hades|spell\s*brigade|devil\s*may\s*cry|batman|spider[- ]man|gta|grand\s*theft\s*auto|hitman|control|just\s*cause)\b)|(?:アクション|액션|动作|動作|أكشن|إثارة))/i,
  },
];

export interface ClassifyGenresInput {
  texts?: ReadonlyArray<string | undefined | null>;
  steamTagIds?: readonly number[];
  epicTagIds?: ReadonlyArray<string | number>;
}

export function classifyGameGenres(input: ClassifyGenresInput): GameGenre[] {
  const found = new Set<GameGenre>();

  if (input.steamTagIds) {
    for (const tagId of input.steamTagIds) {
      const mapped = STEAM_TAG_TO_GENRE[tagId];
      if (mapped) {
        for (const g of mapped) found.add(g);
      }
    }
  }

  if (input.epicTagIds) {
    for (const rawId of input.epicTagIds) {
      const mapped = EPIC_TAG_TO_GENRE[String(rawId)];
      if (mapped) {
        for (const g of mapped) found.add(g);
      }
    }
  }

  const combinedText = (input.texts ?? [])
    .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
    .join(' ');

  if (combinedText) {
    for (const { genre, re } of GENRE_PATTERNS) {
      if (re.test(combinedText)) {
        found.add(genre);
      }
    }
  }

  // Ordena na mesma ordem canônica de GAME_GENRES e limita a 3 selos principais por jogo
  return GAME_GENRES.map((g) => g.id)
    .filter((id) => found.has(id))
    .slice(0, 3);
}

export function parseSteamTagIdsAttr(raw: string | undefined | null): number[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((n): n is number => typeof n === 'number' && Number.isInteger(n));
  } catch {
    return [];
  }
}

export function normalizeAllowedGenres(raw: unknown): GameGenre[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<GameGenre>();
  for (const item of raw) {
    if (typeof item === 'string' && VALID_GAME_GENRES.has(item)) {
      seen.add(item as GameGenre);
    }
  }
  return GAME_GENRES.map((g) => g.id).filter((id) => seen.has(id));
}

/**
 * Quando `allowedGenres` está vazio, todas as categorias são aceitas.
 * Quando o usuário seleciona 1 ou mais categorias (ex.: Ação, Aventura, Tiro),
 * apenas ofertas que pertençam a pelo menos uma categoria escolhida são aceitas no resgate automático.
 */
export function isGameAllowedByGenres(
  gameGenres: readonly GameGenre[] | undefined | null,
  allowedGenres: readonly GameGenre[] | undefined | null,
): boolean {
  if (!allowedGenres || allowedGenres.length === 0) return true;
  if (!gameGenres || gameGenres.length === 0) return false;
  const allowedSet = new Set<GameGenre>(allowedGenres);
  return gameGenres.some((g) => allowedSet.has(g));
}
