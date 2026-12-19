import { describe, expect, it } from 'vitest';
import { extractKeyFromText } from '../src/content/dom';
import {
  classifyGameGenres,
  isGameAllowedByGenres,
  normalizeAllowedGenres,
  parseSteamTagIdsAttr,
} from '../src/shared/genres';
import {
  isRtlLanguageTag,
  matchBrowserLocale,
  MESSAGES,
  SUPPORTED_LOCALES,
  t,
} from '../src/shared/i18n';
import {
  containsStorePhrase,
  EPIC_MULTI_LABELS,
  GOG_MULTI_LABELS,
  matchesStoreLabel,
  PRIME_MULTI_LABELS,
} from '../src/shared/store-labels';
import {
  buildClaimNotificationTarget,
  buildNewOffersNotificationTarget,
  sanitizeNotificationTarget,
} from '../src/shared/notifications';
import {
  assertTrustedCookieResponse,
  isTrustedStoreUrl,
  maskSerialCode,
  redactKeysInText,
  sanitizeHttpsImageUrl,
  sanitizeStoreExternalUrl,
} from '../src/shared/security';
import {
  classifyKeyFormat,
  DEFAULT_STATE,
  isCheckDue,
  isGameBlockedByKeywords,
  isRetryCoolingDown,
  parseBlockedKeywords,
  saveCapturedKey,
} from '../src/shared/storage';
import {
  classifyAlienwareItemKind,
  detectAlienwarePlatform,
  extractAlienwareArpCost,
  parseAlienwareEsiPayload,
  parseAlienwareGiveawayPageHtml,
} from '../src/stores/alienware';
import {
  formatAmdStatRequirements,
  parseAmdPromotionsPayload,
} from '../src/stores/amdgaming';
import {
  buildEpicProductUrl,
  deduplicateGames,
  isEpicIosUrl,
  parseEpicFreeGames,
  parseEpicFreeSales,
  resolveEpicSlug,
} from '../src/stores/epic';
import { parseGogGiveawayFromHtml } from '../src/stores/gog';
import {
  isSteamKeyWheelPrize,
  parseIndieGalaFreebies,
  parseIndieGalaLibraryGifts,
  parseIndieGalaLoginFromHtml,
} from '../src/stores/indiegala';
import {
  detectPrimeExternalPlatform,
  extractPrimeCodeFromStrings,
  extractPrimeCsrfToken,
  parsePrimeGraphqlResponse,
} from '../src/stores/prime';
import {
  calculatePositiveReviewPercent,
  classifySteamKeyError,
  parseSteamFreeGames,
  parseSteamLoginFromHtml,
} from '../src/stores/steam';

describe('Epic parser e promoções -100%', () => {
  it('prefere catalogNs.mappings e remove /home de productSlug', () => {
    expect(
      resolveEpicSlug({
        productSlug: 'cardpocalypse/home',
        catalogNs: { mappings: [{ pageSlug: 'cardpocalypse' }] },
      }),
    ).toBe('cardpocalypse');

    expect(
      resolveEpicSlug({
        productSlug: 'legacy-game/home',
      }),
    ).toBe('legacy-game');
  });

  it('monta URL de bundle e força ?lang=en-US', () => {
    const url = buildEpicProductUrl({
      categories: [{ path: 'bundles' }],
      catalogNs: { mappings: [{ pageSlug: 'mega-pack' }] },
    });
    expect(url).toBe('https://store.epicgames.com/en-US/bundle/mega-pack?lang=en-US');
  });

  it('separa jogos atuais e futuros sem duplicar títulos', () => {
    const games = parseEpicFreeGames(
      [
        {
          id: '1',
          title: 'Jogo Atual',
          productSlug: 'jogo-atual',
          price: { totalPrice: { discountPrice: 0 } },
          promotions: {
            promotionalOffers: [
              {
                promotionalOffers: [
                  { discountSetting: { discountPercentage: 0 }, endDate: '2026-12-20T16:00:00Z' },
                ],
              },
            ],
            upcomingPromotionalOffers: [
              { promotionalOffers: [{ discountSetting: { discountPercentage: 0 } }] },
            ],
          },
        },
        {
          id: '2',
          title: 'Jogo Futuro',
          productSlug: 'jogo-futuro',
          price: { totalPrice: { discountPrice: 5000 } },
          promotions: {
            upcomingPromotionalOffers: [
              {
                promotionalOffers: [
                  { discountSetting: { discountPercentage: 0 }, startDate: '2026-12-20T16:00:00Z' },
                ],
              },
            ],
          },
        },
      ],
      ['epic:p/jogo-atual'],
    );

    expect(games).toHaveLength(2);
    expect(games[0]).toMatchObject({ title: 'Jogo Atual', status: 'claimed' });
    expect(games[1]).toMatchObject({ title: 'Jogo Futuro', status: 'upcoming' });
  });

  it('filtra promoções -100% de jogos completos ignorando F2P, DLCs e slugs mobile', () => {
    const sales = parseEpicFreeSales([
      {
        title: 'Publisher Sale Game',
        offerType: 'BASE_GAME',
        productSlug: 'publisher-sale-game',
        price: {
          totalPrice: { discountPrice: 0, originalPrice: 1999 },
          lineOffers: [{ appliedRules: [{ endDate: '2026-12-25T16:00:00Z' }] }],
        },
      },
      {
        title: 'Free To Play Game',
        offerType: 'BASE_GAME',
        productSlug: 'f2p-game',
        price: { totalPrice: { discountPrice: 0, originalPrice: 0 } },
      },
      {
        title: 'Mobile Android Copy',
        offerType: 'BASE_GAME',
        productSlug: 'sticker-tale-android-a1b2c3',
        price: { totalPrice: { discountPrice: 0, originalPrice: 499 } },
      },
      {
        title: 'DLC Addon',
        offerType: 'ADD_ON',
        productSlug: 'some-dlc',
        price: { totalPrice: { discountPrice: 0, originalPrice: 299 } },
      },
    ]);

    expect(sales).toHaveLength(1);
    expect(sales[0]).toMatchObject({
      id: 'epic:p/publisher-sale-game',
      title: 'Publisher Sale Game',
      endDate: '2026-12-25T16:00:00Z',
    });
    expect(isEpicIosUrl('https://store.epicgames.com/en-US/p/game-ios-1a2b3c?lang=en-US')).toBe(
      true,
    );
    expect(deduplicateGames([sales[0], sales[0]])).toHaveLength(1);
  });
});

describe('Steam parser', () => {
  it('detecta login via #global_actions e extrai jogos -100% ou data-discount=100', () => {
    const html = `
      <div id="global_actions"><div id="account_pulldown">user</div></div>
      <div id="search_result_container">
        <a class="search_result_row" href="https://store.steampowered.com/app/12345/Free_Game/?snr=1_7_7_151">
          <img src="https://shared.akamai.steamstatic.com/12345.jpg" />
          <span class="title">Free Game</span>
          <div class="discount_pct">-100%</div>
        </a>
        <a class="search_result_row ds_owned" href="https://store.steampowered.com/app/67890/Owned_Game/?snr=1_7_7_151">
          <img data-lazy="https://shared.akamai.steamstatic.com/67890.jpg" />
          <span class="title">Owned Game</span>
          <div data-discount="100"></div>
        </a>
        <a class="search_result_row" href="https://store.steampowered.com/app/99999/Paid_Game/">
          <span class="title">Paid Game</span>
          <div class="discount_pct">-50%</div>
        </a>
      </div>
    `;

    const result = parseSteamFreeGames(html);
    expect(result.login).toBe('logged_in');
    expect(parseSteamLoginFromHtml('<div id="global_actions"><a href="/login">login</a></div>')).toBe(
      'logged_out',
    );
    expect(result.games).toHaveLength(2);
    expect(result.games[0]).toMatchObject({
      id: 'steam:app/12345',
      title: 'Free Game',
      url: 'https://store.steampowered.com/app/12345/Free_Game/',
      status: 'available',
    });
    expect(result.games[1]).toMatchObject({
      id: 'steam:app/67890',
      title: 'Owned Game',
      status: 'claimed',
    });
  });

  it('calcula percentual de avaliações positivas da Steam e classifica DLCs -100%', () => {
    expect(calculatePositiveReviewPercent(80, 100)).toBe(80);
    expect(calculatePositiveReviewPercent(0, 0)).toBeNull();

    const dlcHtml = `
      <div id="search_result_container">
        <a class="search_result_row" href="https://store.steampowered.com/app/55555/Starter_Pack/">
          <span class="title">World of Warships — Starter Pack</span>
          <div class="discount_pct">-100%</div>
        </a>
      </div>
    `;
    const dlcResult = parseSteamFreeGames(dlcHtml, [], 'dlc');
    expect(dlcResult.games).toHaveLength(1);
    expect(dlcResult.games[0]).toMatchObject({
      id: 'steam:app/55555',
      itemKind: 'dlc',
      redeemPlatform: 'steam',
      platformLabel: 'Steam',
    });
  });
});

describe('GOG parser (formato real sectionType/sectionId)', () => {
  it('extrai giveaway ativo usando sectionType GIVEAWAY_SECTION e sectionId', () => {
    const state = {
      '/v1/pages/en?locale=en-US': {
        body: {
          sections: [{ sectionId: 'sec-giveaway-live', sectionType: 'GIVEAWAY_SECTION' }],
        },
      },
      '/v1/sections/sec-giveaway-live?locale=en-US': {
        body: {
          properties: {
            endDate: '2027-01-10T14:00:00Z',
            product: {
              id: '42',
              title: 'Dead Age 2',
              slug: 'dead_age_2',
              coverHorizontal: '//images.gog.com/dead_age_2.jpg',
            },
          },
        },
      },
    };
    const html = `<script id="gogcom-store-state" type="application/json">${JSON.stringify(state)}</script>`;
    const game = parseGogGiveawayFromHtml(html, new Date('2026-12-18T00:00:00Z'));

    expect(game).toMatchObject({
      id: 'gog:42',
      title: 'Dead Age 2',
      store: 'gog',
      url: 'https://www.gog.com/en/game/dead_age_2',
      imageUrl: 'https://images.gog.com/dead_age_2.jpg',
      status: 'available',
    });
  });
});

describe('IndieGala parser, Roleta e Presentes Steam', () => {
  it('usa seletores reais .header-top-user e .header-top-notlogged', () => {
    expect(
      parseIndieGalaLoginFromHtml('<div class="header-top-user"><span>Avatar</span></div>'),
    ).toBe('logged_in');
    expect(
      parseIndieGalaLoginFromHtml(
        '<div class="header-top-user"><div class="header-top-notlogged">Login</div></div>',
      ),
    ).toBe('logged_out');
    expect(
      parseIndieGalaLoginFromHtml('<div id="main-menu-user"><div class="logged"></div></div>'),
    ).toBe('logged_in');
  });

  it('extrai freebies da IndieGala e presentes G. Giveaway ganhos na roleta', () => {
    const html = `
      <div class="header-top-user"><span>User</span></div>
      <div class="products-col-inner">
        <a class="fit-click" href="https://freebies.indiegala.com/cool-indie-game"></a>
        <div class="product-title">Cool Indie Game</div>
        <img data-img-src="https://www.indiecdn.dev/imgs/devs/freebies/products/12345678-1234-1234-1234-1234567890ab/cover.jpg" />
      </div>
    `;
    const res = parseIndieGalaFreebies(html);
    expect(res.login).toBe('logged_in');
    expect(res.games).toHaveLength(1);
    expect(res.games[0]).toMatchObject({
      id: 'indiegala:cool-indie-game',
      title: 'Cool Indie Game',
      store: 'indiegala',
      meta: '12345678-1234-1234-1234-1234567890ab',
      status: 'available',
    });

    expect(isSteamKeyWheelPrize('🤩 ✨ Steam key')).toBe(true);

    const libraryHtml = `
      <div class="profile-private-page-library-tab-gameplay">
        <div class="profile-private-page-library-gift-item">
          <a href="/gift-bundle/998877">Wheel Gift</a>
          <div class="profile-private-page-library-gift-title-item">
            <i class="fa-unlock"></i><span>pw1234</span>
          </div>
        </div>
      </div>
    `;
    const gifts = parseIndieGalaLibraryGifts(libraryHtml);
    expect(gifts).toEqual([
      { url: 'https://www.indiegala.com/gift-bundle/998877', password: 'pw1234' },
    ]);
  });
});

describe('Alienware Arena ESI JSON parser, ARP e plataforma', () => {
  it('detecta Steam por instructions, custo ARP, Playtest e itens In-Game não-Steam', () => {
    const payload = {
      id: 2176958,
      title: 'Nightholme Playtest Key Giveaway',
      url: '/ucf/show/2176958/boards/contest-and-giveaways-global/nightholme-playtest-key-giveaway',
      image: 'https://media.alienwarearena.com/media/nightholme.jpg',
      instructions: '<a href="steam://open/activateproduct">Activate on Steam</a>',
      userHasEntered: false,
      data: [
        {
          id: 2176958,
          title: 'Nightholme Playtest Key Giveaway',
          url: '/ucf/show/2176958/boards/contest-and-giveaways-global/nightholme-playtest-key-giveaway',
          image: 'https://media.alienwarearena.com/media/nightholme.jpg',
          instructions: '<a href="steam://open/activateproduct">Activate on Steam</a>',
          userHasEntered: false,
        },
        {
          id: 2176902,
          title: 'The Spell Brigade Steam Game Key Giveaway',
          url: '/ucf/show/2176902/boards/contest-and-giveaways-global/the-spell-brigade',
          image: '/media/spell.jpg',
          description: '<p>Requires redeeming 500&nbsp;ARP to claim a key.</p>',
          instructions: '<a href="steam://open/activateproduct">Activate on Steam</a>',
          userHasEntered: true,
        },
        {
          id: 2176999,
          title: 'Dead by Daylight 100k Bloodpoints Key Giveaway',
          url: '/ucf/show/2176999/boards/contest-and-giveaways-global/dbd-bloodpoints',
          instructions: '<p>Launch game, enter store and click Redeem Code.</p>',
          userHasEntered: false,
        },
      ],
    };

    const games = parseAlienwareEsiPayload(payload);
    expect(games).toHaveLength(3);
    expect(games[0]).toMatchObject({
      id: 'alienware:2176958',
      title: 'Nightholme Playtest Key Giveaway',
      itemKind: 'playtest',
      redeemPlatform: 'steam',
      platformLabel: 'Steam',
      subtitle: 'Steam · Playtest',
      store: 'alienware',
      url: 'https://www.alienwarearena.com/ucf/show/2176958/boards/contest-and-giveaways-global/nightholme-playtest-key-giveaway',
      status: 'available',
    });
    expect(games[1]).toMatchObject({
      id: 'alienware:2176902',
      title: 'The Spell Brigade Steam Game Key Giveaway',
      itemKind: 'game',
      redeemPlatform: 'steam',
      platformLabel: 'Steam',
      arpCost: 500,
      pointsNote: '500 ARP',
      subtitle: 'Steam · Jogo completo · 500 ARP',
      status: 'claimed',
    });
    expect(games[2]).toMatchObject({
      id: 'alienware:2176999',
      itemKind: 'dlc',
      redeemPlatform: 'other',
      platformLabel: 'In-Game',
      subtitle: 'In-Game · DLC / Item',
    });

    expect(extractAlienwareArpCost('Only 919 keys left! Requires 1000 ARP to claim')).toBe(1000);
    expect(extractAlienwareArpCost('Spend 1,000 ARP to claim this key?')).toBe(1000);
    expect(detectAlienwarePlatform('World of Tanks Bonus', 'https://worldoftanks.com')).toEqual({
      redeemPlatform: 'other',
      platformLabel: 'Wargaming',
    });
    expect(classifyAlienwareItemKind('Signs of Life Steam Game Key Giveaway', '', 'steam')).toBe(
      'game',
    );
  });

  it('extrai custo real em pontos ARP, chaves restantes, Tier e saldo da conta no HTML do giveaway', () => {
    const paidHtml = `
      <script>
        var user_is_logged_in = true;
        var user_country = 'BR';
        var arp_tier = 3;
        var countryKeys = {"BR":{"1":901},"US":{"1":901}};
      </script>
      <span class="um-arp-total">2,450</span>
      <span class="text-danger">Requires 1000 ARP to claim</span>
      <div class="modal-body">Spend 1000 ARP to claim this key?</div>
    `;
    expect(parseAlienwareGiveawayPageHtml(paidHtml)).toEqual({
      arpCost: 1000,
      keysLeft: 901,
      requiredTier: 1,
      login: 'logged_in',
      accountInfo: '2450 ARP · Tier 3',
    });

    const freeSoldOutHtml = `
      <script>
        var user_is_logged_in = false;
        var user_country = 'BR';
        var countryKeys = {"BR":[],"US":[]};
      </script>
      <div>All out! There are no more keys left in this giveaway!</div>
    `;
    expect(parseAlienwareGiveawayPageHtml(freeSoldOutHtml)).toEqual({
      arpCost: 0,
      keysLeft: 0,
      requiredTier: undefined,
      login: 'logged_out',
      accountInfo: undefined,
    });
  });
});

describe('AMD Gaming Discourse Content Platform parser', () => {
  it('extrai título, plataforma Steam vs não-Steam, DLCs e requisitos de atributos (INT/CHR)', () => {
    const payload = {
      items: [
        {
          id: 'uuid-kf3-123',
          slug: 'kf3-coldrage',
          title: null,
          content: '<h1> Killing Floor 3 </h1><h2> Cold Rage Pack Key Giveaway </h2><p>Claim now</p>',
          thumbnailImageUrl: 'https://www.amdgaming.com/uploads/kf3.jpg',
          status: 'active',
          platform: 'Steam',
          deleted: false,
          keysAvailable: true,
        },
        {
          id: 'uuid-park-456',
          slug: 'parkasaurus',
          title: 'Parkasaurus',
          content: '<h1>Parkasaurus</h1><h2>Steam Game Key Giveaway</h2>',
          redemptionInstructions: 'steam://open/activateproduct',
          status: 'active',
          platform: 'Steam',
          statRequirements: [
            { statId: 'INT', minPoints: 6 },
            { statId: 'CHR', minPoints: 6 },
          ],
          deleted: false,
          keysAvailable: 120,
        },
        {
          id: 'uuid-wot-789',
          slug: 'wot-bonus',
          title: 'World of Tanks',
          content: '<h1>World of Tanks</h1><h2>Bonus Code Giveaway</h2>',
          status: 'active',
          platform: 'Wargaming',
          deleted: false,
          keysAvailable: 50,
        },
        {
          id: 'uuid-empty',
          slug: 'sold-out-game',
          title: 'Sold Out Game',
          status: 'active',
          deleted: false,
          keysAvailable: 0,
        },
      ],
    };

    expect(formatAmdStatRequirements([{ statId: 'INT', minPoints: 6 }])).toBe('6 INT');
    const games = parseAmdPromotionsPayload(payload);
    expect(games).toHaveLength(4);
    expect(games[0]).toMatchObject({
      id: 'amdgaming:kf3-coldrage',
      title: 'Killing Floor 3',
      itemKind: 'dlc',
      redeemPlatform: 'steam',
      platformLabel: 'Steam',
      subtitle: 'Steam · DLC / Bônus',
      store: 'amdgaming',
      url: 'https://www.amdgaming.com/promotions/kf3-coldrage',
      status: 'available',
      meta: 'uuid-kf3-123',
    });
    expect(games[1]).toMatchObject({
      id: 'amdgaming:parkasaurus',
      itemKind: 'game',
      redeemPlatform: 'steam',
      pointsNote: '6 INT · 6 CHR',
      subtitle: 'Steam · Jogo completo · Requer 6 INT · 6 CHR',
    });
    expect(games[2]).toMatchObject({
      id: 'amdgaming:wot-bonus',
      itemKind: 'dlc',
      redeemPlatform: 'other',
      platformLabel: 'Wargaming',
    });
    expect(games[3]).toMatchObject({
      id: 'amdgaming:sold-out-game',
      status: 'unavailable',
    });
  });
});

describe('Prime Gaming GraphQL e códigos', () => {
  it('extrai csrf-key e converte resposta GraphQL PrimeFreeGames', () => {
    expect(
      extractPrimeCsrfToken('<input type="hidden" name="csrf-key" value="tok_abc123" />'),
    ).toBe('tok_abc123');

    const gql = {
      data: {
        currentUser: { isSignedIn: true, isAmazonPrime: true, isTwitchPrime: true },
        games: {
          items: [
            {
              id: '1',
              isFGWP: true,
              isDirectEntitlement: false,
              assets: {
                title: 'Mafia: Definitive Edition',
                externalClaimLink: 'https://gaming.amazon.com/mafia-gog/dp/B0999?ref_=sm',
                cardMedia: { defaultMedia: { src1x: 'https://m.media-amazon.com/mafia.jpg' } },
              },
              offers: [
                {
                  id: 'off_old',
                  endTime: '2025-01-10T23:59:59Z',
                  offerSelfConnection: {
                    eligibility: { offerState: 'EXPIRED', isClaimed: true, canClaim: false },
                  },
                },
                {
                  id: 'off1',
                  endTime: '2026-12-30T23:59:59Z',
                  offerSelfConnection: {
                    eligibility: { offerState: 'LIVE', isClaimed: false, canClaim: true },
                  },
                },
              ],
            },
          ],
        },
      },
    };

    const res = parsePrimeGraphqlResponse(gql);
    expect(res.login).toBe('logged_in');
    expect(res.noPrime).toBe(false);
    expect(res.games).toHaveLength(1);
    expect(res.games[0]).toMatchObject({
      id: 'prime:mafia-gog/dp/B0999',
      title: 'Mafia: Definitive Edition',
      itemKind: 'game',
      redeemPlatform: 'gog',
      platformLabel: 'GOG',
      subtitle: 'GOG · Jogo completo',
      url: 'https://luna.amazon.com/claims/mafia-gog/dp/B0999',
      status: 'available',
    });
  });

  it('detecta plataformas externas e códigos do Prime Gaming', () => {
    expect(detectPrimeExternalPlatform('https://luna.amazon.com/claims/weakless-gog/dp/B0123')).toBe('GOG');
    expect(detectPrimeExternalPlatform('https://luna.amazon.com/claims/wall-world-2-aga/dp/B0456')).toBe('AmazonGames');
    expect(extractPrimeCodeFromStrings(['', 'YRXG7D62AF07ADCE5B'])).toBe('YRXG7D62AF07ADCE5B');
    expect(extractPrimeCodeFromStrings(['DF3FX-WWG3M-WXJKR-94Q6K-H2RMZCopy code'])).toBe(
      'DF3FX-WWG3M-WXJKR-94Q6K-H2RMZ',
    );
  });
});

describe('Captura de chaves e Agendamento', () => {
  it('extrai seriais válidos, classifica formato Steam/GOG e aplica cooldown', () => {
    expect(extractKeyFromText('Your key: XXXX-XXXX-XXXX')).toBeNull();
    expect(extractKeyFromText('Your key is A7B9K-4M2P1-9Q8W7!')).toBe('A7B9K-4M2P1-9Q8W7');

    expect(classifyKeyFormat('A7B9K-4M2P1-9Q8W7')).toBe('steam');
    expect(classifyKeyFormat('YRXG7D62AF07ADCE5B')).toBe('gog');
    expect(classifyKeyFormat('DF3FX-WWG3M-WXJKR-94Q6K-H2RMZ')).toBe('generic');

    expect(classifySteamKeyError('This Steam account already owns the product(s)')).toMatchObject({
      redeemed: true,
    });
    expect(classifySteamKeyError('The product code you have entered has already been activated')).toMatchObject({
      redeemed: false,
    });

    const now = 2_000_000_000;
    const attempts = { 'epic:p/foo': now - 60_000 };
    expect(isRetryCoolingDown(attempts, 'epic:p/foo', now)).toBe(true);
    expect(isRetryCoolingDown(attempts, 'epic:p/foo', now + 13 * 60 * 60_000)).toBe(false);

    const state = structuredClone(DEFAULT_STATE);
    saveCapturedKey(state, 'alienware', 'Pack DLC', 'A7B9K-4M2P1-9Q8W7', 'https://example.com');
    saveCapturedKey(state, 'alienware', 'Pack DLC', 'A7B9K-4M2P1-9Q8W7', 'https://example.com');
    expect(state.savedKeys).toHaveLength(1);
    expect(state.savedKeys[0].kind).toBe('steam');
  });

  it('respeita intervalo configurado e horário diário', () => {
    const now = 1_000_000_000;
    expect(isCheckDue(null, '6h', now)).toBe(true);
    expect(isCheckDue(now - 60 * 60_000, '6h', now)).toBe(false);
    expect(isCheckDue(now - 6 * 60 * 60_000, '6h', now)).toBe(true);
    expect(isCheckDue(now - 10_000, 'startup', now)).toBe(false);

    const yesterday = new Date(2026, 11, 12, 19, 0).getTime();
    const todayBefore = new Date(2026, 11, 13, 17, 0).getTime();
    const todayAfter = new Date(2026, 11, 13, 18, 5).getTime();
    expect(isCheckDue(yesterday, '24h', todayBefore, 18)).toBe(false);
    expect(isCheckDue(yesterday, '24h', todayAfter, 18)).toBe(true);
  });

  it('normaliza palavras bloqueadas e ignora títulos correspondentes com ou sem acento', () => {
    const keywords = parseBlockedKeywords(' SoundTrack,  DEMO\nArtbook ; Demo ; TRILHA ');
    expect(keywords).toEqual(['soundtrack', 'demo', 'artbook', 'trilha']);
    expect(DEFAULT_STATE.ignoredIds).toEqual([]);
    expect(DEFAULT_STATE.settings.blockedKeywords).toEqual([]);

    expect(isGameBlockedByKeywords('Cyber Adventure — Official Soundtrack', keywords)).toBe(true);
    expect(isGameBlockedByKeywords('Edição Trilha Sonora Digital', ['edicao trilha'])).toBe(true);
    expect(isGameBlockedByKeywords('Hades II', keywords)).toBe(false);
  });

  it('classifica categorias de jogos (Ação, Aventura, Tiro, RPG...) e filtra gêneros permitidos', () => {
    expect(parseSteamTagIdsAttr('[19, 1774, 1663]')).toEqual([19, 1774, 1663]);
    expect(
      classifyGameGenres({
        steamTagIds: [19, 1774],
        texts: ['Tactical FPS Shooter'],
      }),
    ).toEqual(['acao', 'tiro', 'estrategia']);
    expect(
      classifyGameGenres({
        epicTagIds: ['1117', '1367'],
        texts: ['Open-world RPG adventure'],
      }),
    ).toEqual(['aventura', 'rpg']);

    const chosen = normalizeAllowedGenres(['tiro', 'acao', 'invalido', 'acao']);
    expect(chosen).toEqual(['acao', 'tiro']);
    expect(isGameAllowedByGenres([], [])).toBe(true);
    expect(isGameAllowedByGenres(['acao', 'rpg'], chosen)).toBe(true);
    expect(isGameAllowedByGenres(['puzzle_casual'], chosen)).toBe(false);
  });
});

describe('Suporte multi-idioma completo (UI em 14 idiomas + resgate nas lojas em todos os idiomas)', () => {
  it('detecta qualquer idioma do navegador/SO com fallback seguro e paridade 100% entre catálogos', () => {
    expect(matchBrowserLocale('pt-BR')).toBe('pt_BR');
    expect(matchBrowserLocale('pt-PT')).toBe('pt_BR');
    expect(matchBrowserLocale('en-GB')).toBe('en');
    expect(matchBrowserLocale('es-MX')).toBe('es');
    expect(matchBrowserLocale('fr-CA')).toBe('fr');
    expect(matchBrowserLocale('de-AT')).toBe('de');
    expect(matchBrowserLocale('it-IT')).toBe('it');
    expect(matchBrowserLocale('pl-PL')).toBe('pl');
    expect(matchBrowserLocale('ru-RU')).toBe('ru');
    expect(matchBrowserLocale('uk-UA')).toBe('ru');
    expect(matchBrowserLocale('tr-TR')).toBe('tr');
    expect(matchBrowserLocale('ar-SA')).toBe('ar');
    expect(matchBrowserLocale('fa-IR')).toBe('ar');
    expect(matchBrowserLocale('ja-JP')).toBe('ja');
    expect(matchBrowserLocale('ko-KR')).toBe('ko');
    expect(matchBrowserLocale('zh-CN')).toBe('zh_CN');
    expect(matchBrowserLocale('zh-HK')).toBe('zh_TW');
    expect(matchBrowserLocale('zh-TW')).toBe('zh_TW');
    expect(matchBrowserLocale('sv-SE')).toBe('en');
    expect(isRtlLanguageTag('ar-EG')).toBe(true);
    expect(isRtlLanguageTag('he-IL')).toBe(true);
    expect(isRtlLanguageTag('pt-BR')).toBe(false);

    const enKeys = Object.keys(MESSAGES.en).sort();
    for (const loc of SUPPORTED_LOCALES) {
      expect(Object.keys(MESSAGES[loc.code]).sort()).toEqual(enKeys);
      expect(MESSAGES[loc.code].extDescription.length).toBeGreaterThan(10);
    }

    expect(t('pt_BR', 'claimedCounter', { n: 28 })).toBe('28 na conta');
    expect(t('en', 'claimedCounter', { n: 28 })).toBe('28 claimed');
    expect(t('ja', 'claimedCounter', { n: 28 })).toBe('28 件取得');
    expect(t('ar', 'tabGames')).toBe('الألعاب');
  });

  it('reconhece botões, bloqueios e confirmações da Epic, Prime, GOG, Steam e gêneros em todos os idiomas', () => {
    for (const getWord of [
      'Get',
      'Obter',
      'Obtener',
      'Obtenir',
      'Holen',
      'Ottieni',
      'Zdobądź',
      'Получить',
      'Al',
      'اقتناء',
      '入手',
      '받기',
      '获取',
      '獲取',
    ]) {
      expect(matchesStoreLabel(EPIC_MULTI_LABELS.get, getWord)).toBe(true);
      expect(matchesStoreLabel(EPIC_MULTI_LABELS.buyNow, getWord)).toBe(false);
    }

    for (const ownedWord of [
      'In Library',
      'Na Biblioteca',
      'En la biblioteca',
      'Dans la bibliothèque',
      'In der Bibliothek',
      'W bibliotece',
      'В библиотеке',
      'Kütüphanede',
      'في المكتبة',
      'ライブラリに所有',
      '라이브러리에 있음',
      '已在库中',
      '在收藏庫中',
    ]) {
      expect(matchesStoreLabel(EPIC_MULTI_LABELS.owned, ownedWord)).toBe(true);
    }

    expect(
      containsStorePhrase(
        EPIC_MULTI_LABELS.donePhrases,
        'Obrigado pelo seu pedido! Foi adicionado à sua biblioteca.',
      ),
    ).toBe(true);
    expect(
      containsStorePhrase(EPIC_MULTI_LABELS.donePhrases, 'ご注文ありがとうございます'),
    ).toBe(true);
    expect(
      containsStorePhrase(
        EPIC_MULTI_LABELS.regionGatePhrases,
        'Este conteúdo está indisponível no momento em sua plataforma ou região',
      ),
    ).toBe(true);
    expect(EPIC_MULTI_LABELS.paidDangerPattern.test('pay now $19.99')).toBe(true);
    expect(EPIC_MULTI_LABELS.paidDangerPattern.test('pagar agora r$ 49,90')).toBe(true);

    expect(matchesStoreLabel(PRIME_MULTI_LABELS.signIn, 'Iniciar sesión')).toBe(true);
    expect(matchesStoreLabel(PRIME_MULTI_LABELS.signIn, '로그인')).toBe(true);
    expect(containsStorePhrase(PRIME_MULTI_LABELS.claimCta, 'ゲームを入手')).toBe(true);

    expect(matchesStoreLabel(GOG_MULTI_LABELS.redeemOrContinue, 'Einlösen')).toBe(true);
    expect(matchesStoreLabel(GOG_MULTI_LABELS.redeemOrContinue, '兑换')).toBe(true);
    expect(containsStorePhrase(GOG_MULTI_LABELS.successPhrases, 'Código resgatado com sucesso')).toBe(
      true,
    );

    expect(classifySteamKeyError('Esta conta Steam já possui o(s) produto(s)')).toMatchObject({
      redeemed: true,
    });
    expect(classifySteamKeyError('Этот цифровой ключ уже активирован')).toMatchObject({
      redeemed: false,
    });

    expect(classifyGameGenres({ texts: ['アクション シューティング'] })).toEqual(['acao', 'tiro']);
    expect(classifyGameGenres({ texts: ['액션 어드벤처'] })).toEqual(['acao', 'aventura']);
    expect(classifyGameGenres({ texts: ['角色扮演 策略'] })).toEqual(['rpg', 'estrategia']);
    expect(classifyGameGenres({ texts: ['لعبة أكشن ومغامرة'] })).toEqual(['acao', 'aventura']);
  });
});

describe('Blindagem de Segurança, Isolamento de Cookies e Sanitização de Origens', () => {
  it('bloqueia javascript:, http:, credenciais @atacante.com e redirecionamentos de roubo de cookies', () => {
    expect(isTrustedStoreUrl('https://store.steampowered.com/app/123', 'steam')).toBe(true);
    expect(isTrustedStoreUrl('https://na.alienwarearena.com/ucf/Giveaway', 'alienware')).toBe(true);
    expect(isTrustedStoreUrl('http://store.steampowered.com/app/123', 'steam')).toBe(false);
    expect(isTrustedStoreUrl('javascript:alert(document.cookie)', 'steam')).toBe(false);
    expect(
      isTrustedStoreUrl('https://store.steampowered.com:pass@evil-phishing.com/login', 'steam'),
    ).toBe(false);
    expect(isTrustedStoreUrl('https://store.steampowered.com/app/1', 'epic')).toBe(false);

    expect(
      sanitizeStoreExternalUrl('javascript:fetch("https://evil.com")', 'epic', 'https://fallback'),
    ).toBe('https://fallback');
    expect(sanitizeHttpsImageUrl('http://insecure.example.com/img.png')).toBe('');
    expect(sanitizeHttpsImageUrl('https://cdn1.epicgames.com/cover.jpg')).toBe(
      'https://cdn1.epicgames.com/cover.jpg',
    );

    const safeRes = { url: 'https://luna.amazon.com.br/claims/home' } as Response;
    const hijackedRes = { url: 'https://cookie-stealer.evil.com/claims/home' } as Response;
    expect(() => assertTrustedCookieResponse(safeRes, 'prime')).not.toThrow();
    expect(() => assertTrustedCookieResponse(hijackedRes, 'prime')).toThrow();
  });

  it('mascara e redige chaves seriais em logs e notificações contra vazamento de dados', () => {
    expect(maskSerialCode('AWA99-B7K2M-P4X8Q')).toBe('AWA99-•••••-P4X8Q');
    expect(maskSerialCode('YRXG7D62AF07ADCE5B')).toBe('YRXG••••••••••CE5B');
    expect(
      redactKeysInText('Alienware Arena: chave obtida (AWA99-B7K2M-P4X8Q) e GOG YRXG7D62AF07ADCE5B'),
    ).toBe('Alienware Arena: chave obtida (AWA99-•••••-P4X8Q) e GOG YRXG••••••••••CE5B');
  });

  it('direciona o clique de cada notificação diretamente para o item exibido com sanitização', () => {
    const singleOfferTarget = buildNewOffersNotificationTarget([
      {
        id: 'epic:p/celeste',
        title: 'Celeste',
        store: 'epic',
        url: 'https://store.epicgames.com/en-US/p/celeste',
        imageUrl: '',
        status: 'available',
      },
    ]);
    expect(singleOfferTarget).toEqual({
      kind: 'external_url',
      url: 'https://store.epicgames.com/en-US/p/celeste',
      store: 'epic',
    });

    const multiSameStoreTarget = buildNewOffersNotificationTarget([
      {
        id: 'steam:app/10',
        title: 'Game A',
        store: 'steam',
        url: 'https://store.steampowered.com/app/10',
        imageUrl: '',
        status: 'available',
      },
      {
        id: 'steam:app/20',
        title: 'Game B',
        store: 'steam',
        url: 'https://store.steampowered.com/app/20',
        imageUrl: '',
        status: 'available',
      },
    ]);
    expect(multiSameStoreTarget).toEqual({
      kind: 'extension_view',
      tab: 'games',
      store: 'steam',
      highlightId: 'steam:app/10',
    });

    const keyClaimTarget = buildClaimNotificationTarget({
      store: 'alienware',
      status: 'claimed',
      hasCapturedKey: true,
      capturedKeyId: 'key-awa-1',
      url: 'https://www.alienwarearena.com/ucf/show/1/Giveaway',
    });
    expect(keyClaimTarget).toEqual({
      kind: 'extension_view',
      tab: 'keys',
      highlightId: 'key-awa-1',
    });

    const directGameClaimTarget = buildClaimNotificationTarget({
      store: 'epic',
      status: 'claimed',
      hasCapturedKey: false,
      url: 'https://store.epicgames.com/en-US/p/celeste',
    });
    expect(directGameClaimTarget).toEqual({
      kind: 'external_url',
      url: 'https://store.epicgames.com/en-US/p/celeste',
      store: 'epic',
    });

    const captchaTabTarget = buildClaimNotificationTarget({
      store: 'epic',
      status: 'captcha',
      hasCapturedKey: false,
      url: 'https://store.epicgames.com/en-US/p/celeste',
      senderTabId: 42,
    });
    expect(captchaTabTarget).toEqual({
      kind: 'external_url',
      url: 'https://store.epicgames.com/en-US/p/celeste',
      store: 'epic',
      tabId: 42,
    });

    expect(
      sanitizeNotificationTarget({
        kind: 'external_url',
        url: 'javascript:alert(1)',
        store: 'steam',
      }),
    ).toEqual({
      kind: 'extension_view',
      tab: 'games',
      store: 'steam',
    });
  });
});
