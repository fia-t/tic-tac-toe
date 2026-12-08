// Листівки «Пляжної серії» (lib/series.ts): квадратний малюнок, що відкривається по клітинці 3×3
// за кожну перемогу. Назви - ключі postcard_<id> у i18n.
// Колоди: класична тема - пляжна, потім «Подорожі світом»; святкова - поки йде івентова тема з оформленням "winter".
// Нові листівки додавати лише в кінець колоди: яку листівку гравець збирає, рахується по колу колоди.
// Id листівки зберігається в прогресі гравця (SeriesState.cards) - не перейменовувати.

// svg - вбудований малюнок; image - картинка в public/images/postcards (WebP 640×640).
export type Postcard = { id: string; svg?: string; image?: string };
export type PostcardDeck = "beach" | "xmas" | "travel";

const wrap = (body: string) =>
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 300" preserveAspectRatio="xMidYMid slice">${body}</svg>`;

// Хвилі - повторюваний фрагмент для кількох листівок.
const waves = (y: number, color: string, opacity = 1) =>
    `<path d="M0 ${y} q18 -10 37.5 0 t37.5 0 t37.5 0 t37.5 0 t37.5 0 t37.5 0 t37.5 0 t37.5 0 V300 H0z" fill="${color}" opacity="${opacity}"/>`;

const palm = (x: number, y: number, s: number, trunk = "#8a5a2b", leaf = "#2f8f4e") => `
<g transform="translate(${x} ${y}) scale(${s})">
  <path d="M0 0 C6 -40 4 -80 16 -120" stroke="${trunk}" stroke-width="10" fill="none" stroke-linecap="round"/>
  <path d="M0 0 C6 -40 4 -80 16 -120" stroke="#6e4520" stroke-width="10" fill="none" stroke-dasharray="3 9" stroke-linecap="round"/>
  <g fill="${leaf}">
    <path d="M16 -120 C-14 -140 -44 -128 -58 -104 C-30 -122 -6 -118 16 -120z"/>
    <path d="M16 -120 C46 -146 78 -136 92 -112 C62 -128 40 -122 16 -120z"/>
    <path d="M16 -120 C2 -156 -26 -166 -46 -160 C-16 -150 2 -138 16 -120z"/>
    <path d="M16 -120 C34 -160 64 -168 82 -158 C52 -152 32 -138 16 -120z"/>
    <path d="M16 -120 C10 -100 -10 -80 -26 -74 C-6 -96 6 -108 16 -120z"/>
  </g>
  <circle cx="10" cy="-114" r="6" fill="#6e4520"/><circle cx="21" cy="-112" r="6" fill="#7b4f24"/>
</g>`;

// Перші листівки серії - власні SVG. Нові пляжні листівки вже з картинок (BEACH_POSTCARDS нижче),
// а ці лишаються, щоб зібрані й початі гравцями листівки показувались як були.
export const LEGACY_POSTCARDS: Postcard[] = [
    {
        id: "sunset",
        svg: wrap(`
<defs>
  <linearGradient id="pc1sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3b2a6b"/><stop offset=".45" stop-color="#e0607e"/><stop offset=".75" stop-color="#ffb35c"/></linearGradient>
  <linearGradient id="pc1sea" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2d6fa3"/><stop offset="1" stop-color="#173f6e"/></linearGradient>
</defs>
<rect width="300" height="300" fill="url(#pc1sky)"/>
<circle cx="150" cy="178" r="52" fill="#ffd66b"/>
<circle cx="150" cy="178" r="64" fill="#ffd66b" opacity=".25"/>
<g fill="#fff" opacity=".85"><ellipse cx="60" cy="70" rx="34" ry="9"/><ellipse cx="230" cy="52" rx="28" ry="7"/><ellipse cx="250" cy="96" rx="20" ry="5"/></g>
<rect y="180" width="300" height="120" fill="url(#pc1sea)"/>
<g fill="#ffd66b" opacity=".8"><rect x="112" y="190" width="76" height="4" rx="2"/><rect x="124" y="202" width="52" height="4" rx="2"/><rect x="134" y="214" width="32" height="3" rx="1.5"/></g>
<g transform="translate(206 186)"><path d="M0 14 h46 l-8 10 h-30z" fill="#3a2440"/><path d="M22 14 V-22 L44 10z" fill="#fff3e0"/><path d="M20 14 V-14 L4 10z" fill="#ffd9a8"/></g>
<path d="M0 250 C70 236 130 262 300 244 V300 H0z" fill="#f2c98a"/>
<path d="M0 266 C90 256 170 280 300 262 V300 H0z" fill="#e7b46c"/>
${palm(46, 262, 1.15, "#4a2c1a", "#24343f")}
<g fill="#2a2140"><path d="M96 92 q8 -6 16 0 q8 -6 16 0" stroke="#2a2140" stroke-width="3" fill="none"/><path d="M196 120 q6 -5 12 0 q6 -5 12 0" stroke="#2a2140" stroke-width="3" fill="none"/></g>`),
    },
    {
        id: "lighthouse",
        svg: wrap(`
<defs><linearGradient id="pc2sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8fd3f4"/><stop offset="1" stop-color="#d9f3ff"/></linearGradient></defs>
<rect width="300" height="300" fill="url(#pc2sky)"/>
<g fill="#fff"><ellipse cx="70" cy="56" rx="38" ry="14"/><ellipse cx="96" cy="48" rx="24" ry="14"/><ellipse cx="232" cy="86" rx="30" ry="10"/></g>
${waves(196, "#4fb0d9")}
${waves(222, "#2f8fc0")}
${waves(252, "#1f6f9e")}
<path d="M150 214 C164 186 204 176 238 186 C262 194 276 210 284 226 H150z" fill="#7d6a5a"/>
<path d="M170 214 C184 196 214 190 236 198 C252 204 262 214 266 226 H170z" fill="#94806d"/>
<g transform="translate(212 196)">
  <path d="M-20 0 L-12 -120 H12 L20 0z" fill="#fff"/>
  <path d="M-18.7 -20 L-17.3 -42 H17.3 L18.7 -20z M-16 -62 L-14.7 -84 H14.7 L16 -62z M-13.3 -104 L-12.6 -116 H12.6 L13.3 -104z" fill="#e2493b"/>
  <rect x="-15" y="-140" width="30" height="20" rx="3" fill="#ffe08a"/>
  <path d="M-15 -140 L0 -156 L15 -140z" fill="#c23a2e"/>
  <rect x="-18" y="-122" width="36" height="4" fill="#4a3a30"/>
  <path d="M15 -132 L110 -152 L110 -112z" fill="#fff6b0" opacity=".55"/>
  <rect x="-5" y="-16" width="10" height="16" rx="5" fill="#4a3a30"/>
</g>
<g transform="translate(70 150)">
  <path d="M0 20 h56 l-10 12 h-36z" fill="#c2553f"/>
  <path d="M28 20 V-20 L52 14z" fill="#fff"/>
  <path d="M26 20 V-10 L6 16z" fill="#ffd77a"/>
</g>
<g stroke="#3d4b5c" stroke-width="3" fill="none" stroke-linecap="round"><path d="M40 110 q8 -7 16 0 q8 -7 16 0"/><path d="M126 86 q6 -5 12 0 q6 -5 12 0"/><path d="M150 130 q5 -4 10 0 q5 -4 10 0"/></g>`),
    },
    {
        id: "turtle",
        svg: wrap(`
<defs>
  <linearGradient id="pc3sea" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5fd0e6"/><stop offset="1" stop-color="#16627f"/></linearGradient>
  <radialGradient id="pc3ray" cx=".5" cy="0" r="1"><stop offset="0" stop-color="#fff" stop-opacity=".45"/><stop offset=".6" stop-color="#fff" stop-opacity="0"/></radialGradient>
</defs>
<rect width="300" height="300" fill="url(#pc3sea)"/>
<rect width="300" height="300" fill="url(#pc3ray)"/>
<path d="M0 268 C60 252 120 276 180 262 C230 252 270 262 300 256 V300 H0z" fill="#e8cf96"/>
<g fill="none" stroke-linecap="round" stroke-width="9">
  <path d="M34 300 C24 262 46 236 32 200" stroke="#2f9a5a"/><path d="M56 300 C64 270 48 250 60 222" stroke="#3fb46b"/>
  <path d="M262 300 C272 262 252 238 268 206" stroke="#2f9a5a"/><path d="M240 300 C232 276 246 258 236 234" stroke="#3fb46b"/>
</g>
<g transform="translate(150 150) rotate(-12)">
  <ellipse cx="-58" cy="-26" rx="34" ry="12" fill="#5c9a4a" transform="rotate(-28 -58 -26)"/>
  <ellipse cx="58" cy="-24" rx="34" ry="12" fill="#5c9a4a" transform="rotate(28 58 -24)"/>
  <ellipse cx="-40" cy="38" rx="20" ry="9" fill="#5c9a4a" transform="rotate(30 -40 38)"/>
  <ellipse cx="40" cy="38" rx="20" ry="9" fill="#5c9a4a" transform="rotate(-30 40 38)"/>
  <ellipse cx="0" cy="-62" rx="20" ry="18" fill="#6fae58"/>
  <circle cx="-8" cy="-66" r="3.5" fill="#1d2b22"/><circle cx="8" cy="-66" r="3.5" fill="#1d2b22"/>
  <path d="M-6 -54 q6 5 12 0" stroke="#1d2b22" stroke-width="2.5" fill="none" stroke-linecap="round"/>
  <ellipse cx="0" cy="0" rx="50" ry="56" fill="#7b5a2e"/>
  <ellipse cx="0" cy="0" rx="44" ry="50" fill="#a87a3e"/>
  <g fill="#c99a52" stroke="#7b5a2e" stroke-width="3">
    <path d="M0 -24 L16 -12 L12 8 H-12 L-16 -12z"/>
    <path d="M0 -24 L-16 -12 L-34 -22 L-22 -42 L0 -46z"/><path d="M0 -24 L16 -12 L34 -22 L22 -42 L0 -46z"/>
    <path d="M-16 -12 L-12 8 L-30 24 L-42 4 L-34 -22z"/><path d="M16 -12 L12 8 L30 24 L42 4 L34 -22z"/>
    <path d="M-12 8 H12 L18 32 L0 46 L-18 32z"/>
  </g>
</g>
<g fill="#ffffff" opacity=".7"><circle cx="214" cy="72" r="7"/><circle cx="226" cy="50" r="5"/><circle cx="220" cy="30" r="3.5"/><circle cx="72" cy="120" r="5"/><circle cx="80" cy="100" r="3"/></g>
<g fill="#ff8a5b"><path d="M228 222 l6 -12 6 12 -6 -4z"/><path d="M196 256 l14 -6 -2 8 8 6 -14 0z" fill="#ffb347"/></g>
<g transform="translate(96 236)" fill="#ff6f61"><path d="M0 0 l5 -14 5 14 14 0 -11 9 4 14 -12 -8 -12 8 4 -14 -11 -9z"/></g>`),
    },
    {
        id: "castle",
        svg: wrap(`
<defs><linearGradient id="pc4sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7fd0f2"/><stop offset="1" stop-color="#c9efff"/></linearGradient></defs>
<rect width="300" height="300" fill="url(#pc4sky)"/>
<circle cx="250" cy="52" r="26" fill="#ffe066"/>
<g stroke="#ffe066" stroke-width="5" stroke-linecap="round"><path d="M250 12 v-8 M290 52 h8 M278 24 l6 -6 M222 24 l-6 -6 M278 80 l6 6"/></g>
${waves(120, "#41a9d6")}
<path d="M0 150 C80 138 200 156 300 142 V300 H0z" fill="#f4d28e"/>
<path d="M0 204 C100 192 200 214 300 200 V300 H0z" fill="#ebc276"/>
<g fill="#e3b464" stroke="#b9853c" stroke-width="3" stroke-linejoin="round">
  <path d="M84 240 V170 h16 v-12 h12 v12 h16 v-12 h12 v12 h16 v-12 h12 v12 h16 V240z"/>
  <path d="M60 240 V128 h12 v-10 h10 v10 h12 V240z"/>
  <path d="M196 240 V128 h12 v-10 h10 v10 h12 V240z"/>
  <path d="M126 170 V96 h10 v-10 h8 v10 h10 V170z"/>
</g>
<g fill="#9a6a2c"><path d="M132 240 v-26 a13 13 0 0 1 26 0 v26z"/><rect x="72" y="150" width="10" height="14" rx="5"/><rect x="208" y="150" width="10" height="14" rx="5"/><rect x="136" y="116" width="8" height="12" rx="4"/></g>
<path d="M140 86 V54" stroke="#6e4520" stroke-width="3"/><path d="M140 54 l26 8 -26 8z" fill="#e2493b"/>
<g transform="translate(236 222)"><path d="M0 0 h40 l-6 40 h-28z" fill="#ff6f61"/><rect x="-3" y="-6" width="46" height="8" rx="4" fill="#e2493b"/><path d="M4 -4 C6 -30 34 -30 36 -4" stroke="#444" stroke-width="3" fill="none"/></g>
<g transform="translate(30 250)"><path d="M0 0 c10 -16 30 -16 40 0z" fill="#ffd1dc"/><path d="M6 -2 l14 -12 M20 0 v-14 M34 -2 l-14 -12" stroke="#f59ab0" stroke-width="2.5"/></g>
<g transform="translate(180 270) rotate(18)" fill="#ff9f43"><path d="M0 0 l4 -11 4 11 12 0 -9 7 3 11 -10 -7 -10 7 3 -11 -9 -7z"/></g>`),
    },
    {
        id: "crab",
        svg: wrap(`
<rect width="300" height="300" fill="#f6dca2"/>
<path d="M0 0 H300 V86 C240 104 160 70 90 92 C50 104 20 96 0 90z" fill="#3fb0db"/>
<path d="M0 86 C40 98 70 84 110 92 C170 104 240 80 300 94 V104 C240 92 170 114 110 102 C70 94 40 108 0 96z" fill="#ffffff" opacity=".85"/>
<g fill="#e9c784"><circle cx="40" cy="160" r="3"/><circle cx="252" cy="140" r="3"/><circle cx="210" cy="250" r="3"/><circle cx="70" cy="252" r="2.5"/><circle cx="130" cy="276" r="2.5"/><circle cx="270" cy="210" r="2.5"/></g>
<g transform="translate(150 186)">
  <g stroke="#c8392c" stroke-width="7" stroke-linecap="round" fill="none">
    <path d="M-40 10 l-30 10 -10 22"/><path d="M-36 22 l-26 18 -4 22"/><path d="M-30 32 l-18 24 0 18"/>
    <path d="M40 10 l30 10 10 22"/><path d="M36 22 l26 18 4 22"/><path d="M30 32 l18 24 0 18"/>
    <path d="M-36 -12 l-26 -26"/><path d="M36 -12 l26 -26"/>
  </g>
  <path d="M-62 -38 C-92 -48 -96 -84 -70 -92 C-74 -76 -66 -66 -56 -62 C-52 -74 -44 -80 -34 -78 C-38 -60 -44 -44 -62 -38z" fill="#e2493b"/>
  <path d="M62 -38 C92 -48 96 -84 70 -92 C74 -76 66 -66 56 -62 C52 -74 44 -80 34 -78 C38 -60 44 -44 62 -38z" fill="#e2493b"/>
  <ellipse cx="0" cy="8" rx="56" ry="38" fill="#e2493b"/>
  <ellipse cx="0" cy="0" rx="46" ry="24" fill="#f06a5a"/>
  <path d="M-14 -28 v-22 M14 -28 v-22" stroke="#c8392c" stroke-width="5" stroke-linecap="round"/>
  <circle cx="-14" cy="-54" r="10" fill="#fff"/><circle cx="14" cy="-54" r="10" fill="#fff"/>
  <circle cx="-12" cy="-53" r="5" fill="#222"/><circle cx="16" cy="-53" r="5" fill="#222"/>
  <path d="M-12 16 q12 10 24 0" stroke="#7a1f17" stroke-width="4" fill="none" stroke-linecap="round"/>
  <circle cx="-28" cy="8" r="6" fill="#ff9a8a" opacity=".7"/><circle cx="28" cy="8" r="6" fill="#ff9a8a" opacity=".7"/>
</g>
<g transform="translate(52 214) rotate(-14)" fill="#ff9f43" stroke="#e07b1a" stroke-width="2"><path d="M0 -24 l7 16 18 2 -14 12 4 18 -15 -9 -15 9 4 -18 -14 -12 18 -2z"/></g>
<g transform="translate(244 236)"><path d="M0 0 c4 -22 34 -22 38 0 c-8 8 -30 8 -38 0z" fill="#fde2e4"/><path d="M6 -2 c2 -10 6 -14 13 -16 M19 -18 v16 M32 -2 c-2 -10 -6 -14 -13 -16" stroke="#e8a0b4" stroke-width="2" fill="none"/></g>
<g stroke="#e0b874" stroke-width="3" fill="none" stroke-linecap="round" opacity=".8"><path d="M232 134 l8 6 8 -6 8 6"/><path d="M60 120 l8 6 8 -6 8 6"/></g>`),
    },
    {
        id: "hammock",
        svg: wrap(`
<defs><linearGradient id="pc6sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffcf8a"/><stop offset=".6" stop-color="#ffe9c4"/></linearGradient></defs>
<rect width="300" height="300" fill="url(#pc6sky)"/>
<circle cx="150" cy="124" r="40" fill="#fff4c2"/>
${waves(150, "#5bc0de")}
${waves(176, "#3aa1c9", 0.9)}
<path d="M0 206 C80 194 220 214 300 200 V300 H0z" fill="#f3d394"/>
<path d="M0 240 C100 228 210 252 300 236 V300 H0z" fill="#eac17a"/>
${palm(36, 250, 1.1)}
${palm(250, 250, 1.1)}
<path d="M58 140 C110 210 190 210 246 140" stroke="#8a5a2b" stroke-width="3" fill="none"/>
<path d="M58 140 C100 220 200 220 246 140 C200 196 100 196 58 140z" fill="#ff7a59"/>
<path d="M72 156 C110 200 190 200 232 156" stroke="#ffd166" stroke-width="7" fill="none"/>
<path d="M66 148 C108 198 196 198 238 148" stroke="#4ecdc4" stroke-width="5" fill="none" opacity=".9"/>
<g transform="translate(198 250)"><circle r="16" fill="#6e4520"/><circle cx="-5" cy="-5" r="3" fill="#3d2410"/><circle cx="4" cy="-6" r="3" fill="#3d2410"/><path d="M6 -14 l14 -16" stroke="#ff4d6d" stroke-width="3" stroke-linecap="round"/></g>
<g transform="translate(104 258)"><rect x="-26" y="-4" width="52" height="10" rx="5" fill="#4ecdc4" transform="rotate(-8)"/><rect x="-26" y="-4" width="52" height="10" rx="5" fill="#ffd166" transform="rotate(-8) translate(0 2)" opacity=".0"/></g>
<g stroke="#9a6a2c" stroke-width="3" fill="none" stroke-linecap="round"><path d="M124 60 q8 -7 16 0 q8 -7 16 0"/><path d="M180 80 q6 -5 12 0 q6 -5 12 0"/></g>`),
    },
];

// Пляжна колода (арт за промптом зі стилем гри).
const image = (id: string): Postcard => ({ id, image: `images/postcards/${id}.webp` });
export const BEACH_POSTCARDS: Postcard[] = [
    "beach_sunset",
    "beach_lighthouse",
    "beach_turtle",
    "beach_castle",
    "beach_crab",
    "beach_hammock",
    "beach_dolphins",
    "beach_surfer",
    "beach_icecream",
    "beach_umbrella",
    "beach_treasure",
    "beach_island",
    "beach_pelican",
    "beach_kite",
    "beach_hut",
    "beach_monkey",
    "beach_whale",
    "beach_tidepools",
    "beach_lifeguard",
    "beach_balloon",
    "beach_flamingos",
    "beach_pirate",
    "beach_village",
    "beach_cocktails",
    "beach_seal",
    "beach_campfire",
    "beach_snorkeler",
    "beach_yacht",
    "beach_bottle",
    "beach_rainbow",
].map(image);

// Святкова колода (арт згенеровано за промптом зі стилем гри, див. історію задачі).
export const XMAS_POSTCARDS: Postcard[] = [
    "xmas_cabin",
    "xmas_tree",
    "xmas_snowman",
    "xmas_sleigh",
    "xmas_gingerbread",
    "xmas_skating",
    "xmas_kitten",
    "xmas_cocoa",
    "xmas_fireworks",
    "xmas_fox",
    "xmas_train",
    "xmas_workshop",
    "xmas_mailbox",
    "xmas_sledding",
    "xmas_market",
    "xmas_owls",
    "xmas_reindeer",
    "xmas_penguins",
    "xmas_fireplace",
    "xmas_window",
    "xmas_bunny",
    "xmas_carousel",
    "xmas_globe",
    "xmas_baking",
    "xmas_lighthouse",
    "xmas_hedgehog",
    "xmas_balloons",
    "xmas_aurora",
    "xmas_toys",
    "xmas_beach",
].map(image);

// «Подорожі світом» - друга колода класичної теми: після пляжної.
export const TRAVEL_POSTCARDS: Postcard[] = [
    "travel_paris",
    "travel_venice",
    "travel_kyoto",
    "travel_rio",
    "travel_santorini",
    "travel_marrakech",
    "travel_sydney",
    "travel_amsterdam",
    "travel_cusco",
    "travel_istanbul",
    "travel_london",
    "travel_newyork",
    "travel_rome",
    "travel_barcelona",
    "travel_prague",
    "travel_cairo",
    "travel_beijing",
    "travel_seoul",
    "travel_bangkok",
    "travel_bali",
    "travel_agra",
    "travel_iceland",
    "travel_norway",
    "travel_switzerland",
    "travel_canada",
    "travel_mexico",
    "travel_kenya",
    "travel_hawaii",
    "travel_alaska",
    "travel_dubai",
].map(image);

export const DECKS: Record<PostcardDeck, Postcard[]> = { beach: BEACH_POSTCARDS, xmas: XMAS_POSTCARDS, travel: TRAVEL_POSTCARDS };

export const deckOf = (id: string): PostcardDeck | null =>
    (Object.keys(DECKS) as PostcardDeck[]).find((deck) => DECKS[deck].some((card) => card.id === id)) ?? null;
export const findPostcard = (id: string): Postcard | undefined =>
    [...DECKS.beach, ...DECKS.xmas, ...DECKS.travel, ...LEGACY_POSTCARDS].find((card) => card.id === id);
