"use client";
import { useSyncExternalStore } from "react";
import type { Difficulty } from "@game/lib/difficulty";
import { setDifficultyOverride } from "@game/lib/difficulty";
import type { Modifier } from "@game/lib/modifiers";
import { setModifierOverride } from "@game/lib/modifiers";
import { DailyMode, DailyTemplate, nextRunId, setDailyRun, getDailyRun } from "@game/lib/daily";
import { trackEvent } from "@game/lib/firebase";
import { DECKS, LEGACY_POSTCARDS, Postcard, PostcardDeck, deckOf, findPostcard } from "@game/lib/postcards";

// «Пляжна серія»: 9 суперників поспіль, кожна перемога відкриває одну клітинку прихованої
// листівки 3×3. 3 серця на листівку: поразка забирає серце, нічия - ні (суперника переграють).
// Серця скінчились - рятівне вікно: продовжити за рекламу чи монети (листівка не скидається).
// В альбомі можна обрати будь-яку незібрану листівку - прогрес попередньої відкладається.
// Кожен суперник - з іншим модифікатором (а частина партій - на полі 5×5), складність зростає
// від листівки до листівки. Партія грається тим самим механізмом "run", що й кампанія.

export const SERIES_STEPS = 9;
export const SERIES_HEARTS = 3;
// Ціна продовження (3 серця) за монети - якщо реклами немає чи гравець її не хоче.
export const SERIES_CONTINUE_PRICE = 100;
// Нагорода за зібрану листівку (крім монет за кожну партію).
export const SERIES_CARD_COINS = 100;
// Бонус за всю колоду (альбом зібрано). Лише для колод, де всі листівки вже намальовано:
// «Подорожі світом» додати сюди, коли в ній будуть усі 30.
export const ALBUM_BONUS = 1000;
export const ALBUM_DECKS: PostcardDeck[] = ["xmas", "beach"];

export type SeriesState = {
    // Номер листівки (0, 1, 2...) - скільки листівок уже зібрано.
    card: number;
    // Малюнок кожної листівки за номером (id з lib/postcards.ts). Старий прогрес без нього -
    // листівки пляжної колоди по колу (як було до святкової колоди).
    cards?: string[];
    // Скільки клітинок поточної листівки відкрито (= скільки суперників переможено).
    opened: number;
    hearts: number;
    // Колоди, за повний альбом яких бонус уже видано.
    albums?: PostcardDeck[];
    // На поточній листівці вже втрачено серце (для «без втрат»).
    lost?: boolean;
    // Попередню листівку зібрано без жодного втраченого серця - гравець іде легко, «майстрів» більше.
    flawless?: boolean;
    // Відкладені листівки: id -> скільки клітинок відкрито (гравець перейшов з альбому на іншу).
    progress?: Record<string, number>;
    // Поточну листівку гравець обрав сам (в альбомі) - авто-вибір листівки сезону її не міняє.
    picked?: boolean;
};

type Step = { mode: DailyMode; modifier: Modifier | null };

// Кожна нова партія - новий модифікатор (і поле, якому він пасує).
const STEPS: Step[] = [
    { mode: "traditional", modifier: null },
    { mode: "traditional", modifier: "vanish" },
    { mode: "five", modifier: "gravity" },
    { mode: "traditional", modifier: "timer" },
    { mode: "five", modifier: "stones" },
    { mode: "traditional", modifier: "misere" },
    { mode: "five", modifier: "mole" },
    { mode: "five", modifier: "timer" },
    { mode: "five", modifier: null },
];

// Скільки перших суперників листівки - "Легкі", решта - "Середні". Перша листівка майже вся легка
// (так грає більшість), далі середніх більшає.
const easyCount = (card: number): number => Math.max(2, 7 - 2 * card);

// Скільки останніх суперників - "Майстри": з 5-ї листівки один, з 8-ї два; хто зібрав попередню
// листівку без втрат - ще один (з 3-ї листівки). Останні 3 кроки - поле 5×5 (на 3×3 майстер
// непереможний), а нічия з майстром теж відкриває клітинку (goal "survive").
const masterCount = (card: number, flawless: boolean): number => {
    const base = card >= 7 ? 2 : card >= 4 ? 1 : 0;
    return card >= 2 && flawless ? base + 1 : base;
};

export const seriesStep = (card: number, index: number, flawless: boolean = !!state.flawless): DailyTemplate => {
    const step = STEPS[Math.min(index, STEPS.length - 1)];
    const master = index >= SERIES_STEPS - masterCount(card, flawless);
    const difficulty: Difficulty = master ? "master" : index < easyCount(card) ? "easy" : "medium";
    return {
        id: `series-${index + 1}`,
        mode: step.mode,
        difficulty,
        goal: master ? "survive" : "win",
        par: 99,
        modifier: step.modifier ?? undefined,
    };
};

// Прогрес до появи SeriesState.cards: листівки йшли по колу першої (SVG) колоди.
const legacyPostcard = (card: number): Postcard => LEGACY_POSTCARDS[card % LEGACY_POSTCARDS.length];

export const postcardOf = (card: number, s: SeriesState = state): Postcard => {
    const id = s.cards?.[card];
    return (id && findPostcard(id)) || legacyPostcard(card);
};

// Порядок відкриття клітинок - свій для кожної листівки (стабільний, від id: відкладена листівка
// показує ті самі відкриті клітинки, хоч би яким номером її потім збирали).
export const revealOrder = (id: string): number[] => {
    const order = [0, 1, 2, 3, 4, 5, 6, 7, 8];
    let seed = 0;
    for (let i = 0; i < id.length; i++) seed = (Math.imul(seed, 31) + id.charCodeAt(i)) >>> 0;
    seed = Math.imul(seed + 1, 2654435761) >>> 0;
    for (let i = order.length - 1; i > 0; i--) {
        seed = (seed * 1103515245 + 12345) >>> 0;
        const j = seed % (i + 1);
        [order[i], order[j]] = [order[j], order[i]];
    }
    return order;
};

// --- збереження: localStorage, на порталі й агрегаторах - сховище SDK (configureSeriesStorage) ---

export type SeriesStorage = { load: () => Promise<unknown>; save: (state: SeriesState) => Promise<void> };

const STORAGE_KEY = "ttt-series";
const localBackend: SeriesStorage = {
    load: async () => {
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            return raw ? JSON.parse(raw) : null;
        } catch {
            return null;
        }
    },
    save: async (value) => {
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
        } catch {
            // Сховище недоступне - прогрес живе до перезавантаження.
        }
    },
};

const START: SeriesState = { card: 0, opened: 0, hearts: SERIES_HEARTS };

const sanitize = (raw: unknown): SeriesState => {
    const r = raw && typeof raw === "object" ? (raw as Partial<SeriesState>) : {};
    const int = (v: unknown, min: number, max: number, fallback: number) =>
        typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.floor(v))) : fallback;
    return {
        card: int(r.card, 0, 10_000, 0),
        opened: int(r.opened, 0, SERIES_STEPS - 1, 0),
        hearts: int(r.hearts, 0, SERIES_HEARTS, SERIES_HEARTS),
        cards: Array.isArray(r.cards) ? r.cards.map((id) => (typeof id === "string" ? id : "")) : undefined,
        lost: r.lost === true || undefined,
        flawless: r.flawless === true || undefined,
        albums: Array.isArray(r.albums) ? r.albums.filter((deck): deck is PostcardDeck => deck === "beach" || deck === "xmas" || deck === "travel") : undefined,
        progress:
            r.progress && typeof r.progress === "object"
                ? Object.fromEntries(Object.entries(r.progress).filter(([id, n]) => findPostcard(id) && typeof n === "number" && n > 0).map(([id, n]) => [id, int(n, 1, SERIES_STEPS - 1, 1)]))
                : undefined,
        picked: r.picked === true || undefined,
    };
};

let backend: SeriesStorage = localBackend;
let state: SeriesState = START;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

const reload = async () => {
    state = sanitize(await backend.load());
    notify();
    pickCurrentPostcard();
};

// --- яка колода зараз (святкова - поки йде івентова тема з оформленням "winter") ---

let season: PostcardDeck = "beach";

// Id зібраних листівок (повторно зібрана - один раз).
export const collectedIds = (s: SeriesState = state): Set<string> => new Set(Array.from({ length: s.card }, (_, i) => postcardOf(i, s).id));

// Малюнок для листівки, яку гравець ще не почав відкривати: перша ще не зібрана листівка колоди сезону.
// Святкову колоду зібрано всю - далі пляжні, потім «Подорожі світом» (теж незібрані). Зібрано все - колода сезону по колу.
// Почату листівку (відкрита хоч одна клітинка) не міняємо - її дозбирують, навіть коли івент скінчився.
const pickCurrentPostcard = () => {
    if (state.opened > 0 || state.picked) return;
    const got = collectedIds();
    const fresh = (deck: PostcardDeck) => DECKS[deck].find((card) => !got.has(card.id));
    // Порядок колод: сезону, далі класичні (пляжна, «Подорожі світом»).
    const order = [...new Set<PostcardDeck>([season, "beach", "travel"])];
    const target =
        order.map(fresh).find(Boolean) ??
        DECKS[season][Array.from({ length: state.card }, (_, i) => postcardOf(i)).filter((card) => deckOf(card.id) === season).length % DECKS[season].length];
    if (state.cards?.[state.card] === target.id) return;
    commit(switchedTo(target.id));
};

// Стан, де поточна листівка - id: відкриті клітинки поточної відкладаються в progress, а відкладений
// прогрес обраної повертається. Серця не міняються (інакше перемикання давало б нові серця).
const switchedTo = (id: string, picked?: boolean): SeriesState => {
    const current = postcardOf(state.card).id;
    const progress = { ...state.progress };
    if (state.opened > 0) progress[current] = state.opened;
    const opened = progress[id] ?? 0;
    delete progress[id];
    const cards = Array.from({ length: state.card + 1 }, (_, i) => postcardOf(i).id);
    cards[state.card] = id;
    return { ...state, cards, opened, progress: Object.keys(progress).length ? progress : undefined, picked };
};

// Скільки клітинок листівки відкрито: зібрана - усі, поточна - opened, відкладена - з progress.
export const openedOf = (id: string, s: SeriesState = state): number => {
    if (collectedIds(s).has(id)) return SERIES_STEPS;
    if (postcardOf(s.card, s).id === id) return s.opened;
    return s.progress?.[id] ?? 0;
};

// Гравець обрав листівку в альбомі: далі збирається вона (зібрану - не можна, її лише дивляться).
export const selectPostcard = (id: string): void => {
    if (collectedIds().has(id) || !findPostcard(id)) return;
    if (postcardOf(state.card).id === id) {
        if (!state.picked) commit({ ...state, picked: true });
        return;
    }
    commit(switchedTo(id, true));
};

export const setSeriesSeason = (deck: PostcardDeck): void => {
    if (deck === season) return;
    season = deck;
    pickCurrentPostcard();
    seasonListeners.forEach((listener) => listener());
};

const seasonListeners = new Set<() => void>();
export const getSeriesSeason = (): PostcardDeck => season;
// Сезон серії (для назви: «Святкова серія» на зимовий івент).
export const useSeriesSeason = (): PostcardDeck =>
    useSyncExternalStore(
        (listener) => {
            seasonListeners.add(listener);
            return () => {
                seasonListeners.delete(listener);
            };
        },
        getSeriesSeason,
        () => "beach"
    );

// Ключ назви серії за сезоном.
export const seriesTitleKey = (deck: PostcardDeck = season): "seriesTitle" | "seriesTitleXmas" => (deck === "xmas" ? "seriesTitleXmas" : "seriesTitle");

if (typeof window !== "undefined") void reload();

export const configureSeriesStorage = (storage: SeriesStorage): Promise<void> => {
    backend = storage;
    return reload();
};
export const reloadSeries = (): Promise<void> => reload();

const commit = (next: SeriesState) => {
    state = next;
    notify();
    void backend.save(state);
};

export const getSeries = (): SeriesState => state;
export const useSeries = (): SeriesState =>
    useSyncExternalStore(
        (listener) => {
            listeners.add(listener);
            return () => {
                listeners.delete(listener);
            };
        },
        getSeries,
        () => START
    );

// --- зміни прогресу (викликає картка результату серії) ---

export type SeriesOutcome =
    | { kind: "win"; cell: number; complete: false }
    // album - цією листівкою зібрано всю колоду (бонус ALBUM_BONUS видає картка результату).
    | { kind: "win"; cell: number; complete: true; card: number; album: PostcardDeck | null }
    | { kind: "draw" }
    | { kind: "lose"; hearts: number };

export const recordSeriesGame = (result: "win" | "draw" | "lose"): SeriesOutcome => {
    // Нічия з «майстром» зараховується як перемога.
    if (result === "draw" && seriesStep(state.card, state.opened).goal === "survive") result = "win";
    if (result === "draw") return { kind: "draw" };
    if (result === "lose") {
        const hearts = Math.max(0, state.hearts - 1);
        commit({ ...state, hearts, lost: true });
        return { kind: "lose", hearts };
    }
    const cell = revealOrder(postcardOf(state.card).id)[state.opened];
    const opened = state.opened + 1;
    if (opened >= SERIES_STEPS) {
        const card = state.card;
        const cards = Array.from({ length: card + 1 }, (_, i) => postcardOf(i).id);
        const next: SeriesState = { ...state, card: card + 1, opened: 0, hearts: SERIES_HEARTS, cards, lost: undefined, flawless: !state.lost || undefined, picked: undefined };
        const deck = deckOf(cards[card]);
        const got = collectedIds(next);
        const album =
            deck && ALBUM_DECKS.includes(deck) && !next.albums?.includes(deck) && DECKS[deck].every((item) => got.has(item.id)) ? deck : null;
        commit(album ? { ...next, albums: [...(next.albums ?? []), album] } : next);
        pickCurrentPostcard();
        return { kind: "win", cell, complete: true, card, album };
    }
    commit({ ...state, opened });
    return { kind: "win", cell, complete: false };
};

// Продовжити з повними серцями (за рекламу чи монети).
export const refillHearts = (): void => commit({ ...state, hearts: SERIES_HEARTS });

// Почати поточну листівку заново (відкриті клітинки ховаються).
export const restartCard = (): void => commit({ ...state, opened: 0, hearts: SERIES_HEARTS });

// Листівки, між якими гортають стрілки біля поля: незібрані - колода сезону, далі пляжна й
// «Подорожі світом» (той самий порядок, що й авто-вибір). Поточна - завжди в списку.
export const postcardChoices = (s: SeriesState = state): string[] => {
    const got = collectedIds(s);
    const order = [...new Set<PostcardDeck>([season, "beach", "travel"])];
    const ids = order.flatMap((deck) => DECKS[deck].filter((card) => !got.has(card.id)).map((card) => card.id));
    const current = postcardOf(s.card, s).id;
    return ids.includes(current) ? ids : [current, ...ids];
};

// Перейти на сусідню незібрану листівку (прогрес поточної відкладається).
export const stepPostcard = (delta: number): void => {
    const ids = postcardChoices();
    if (ids.length < 2) return;
    const i = ids.indexOf(postcardOf(state.card).id);
    selectPostcard(ids[(i + delta + ids.length) % ids.length]);
};

// --- запуск партії серії ---

// Хто вміє перейти на поле (TicTacToe: goToGame) - реєструє його тут, щоб партію серії можна було
// почати з будь-якого місця (головна, картка результату, кнопка "Заново" над полем).
let starter: ((mode: DailyMode) => void) | null = null;
export const setSeriesStarter = (fn: ((mode: DailyMode) => void) | null): void => {
    starter = fn;
};

export const isSeriesRun = (): boolean => getDailyRun()?.kind === "series";

export const startSeriesGame = (onStart: ((mode: DailyMode) => void) | null = starter): void => {
    if (!onStart) return;
    const s = getSeries();
    const template = seriesStep(s.card, s.opened);
    setDifficultyOverride(template.difficulty);
    setModifierOverride(template.modifier ?? null);
    setDailyRun({ kind: "series", id: nextRunId(), template, day: 0, level: s.opened, finished: false });
    trackEvent("series_game_started", { card: s.card, step: s.opened + 1, mode: template.mode, modifier: template.modifier ?? "none" });
    onStart(template.mode);
};
