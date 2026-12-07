import type { AggregatorSdk } from "./types";
import { setSoundSuppressed } from "@game/lib/sound";
import { t } from "@game/lib/i18n";
import { showToast } from "@game/lib/ui";
import { reportAdOutcome } from "@game/lib/adTracking";

// Playgama Bridge SDK (https://wiki.playgama.com/playgama/bridge-sdk/api). Скрипт
// https://bridge.playgama.com/v2/stable/playgama-bridge.js - першим у <head> (game/vite.config.ts,
// --mode playgama), поруч з index.html - playgama-bridge-config.json (теж з vite.config.ts).
//
// Обовʼязкові кроки Bridge і де вони зроблені:
//  1. config у ZIP - vite.config.ts;
//  2. initialize() до завантаження гри - main.tsx чекає init() перед рендером;
//  3. мова - platform.language (getLocale);
//  4. прогрес - лише storage (усі ключі одним get на старті, PRELOAD_KEYS);
//  5. звук/пауза - isAudioEnabled + AUDIO_STATE_CHANGED / PAUSE_STATE_CHANGED -> setSoundSuppressed;
//  6. game_ready - у loadingStop (перше поле/меню вже на екрані);
//  7. interstitial - showMidgameAd (частоту тримає Bridge, App.tsx власного інтервалу тут не додає);
//  8. rewarded - лише якщо isRewardedSupported, нагорода лише на стані "rewarded".

type AdState = "loading" | "opened" | "closed" | "rewarded" | "failed";

type Bridge = {
    initialize: () => Promise<void>;
    setGameLoadingProgress?: (percent: number) => void;
    EVENT_NAME: Record<string, string>;
    platform: {
        id: string;
        language: string;
        payload: string | null;
        isAudioEnabled: boolean;
        sendMessage: (message: string, options?: Record<string, string>) => void;
        on: (event: string, callback: (value: boolean) => void) => void;
    };
    storage: {
        get: (keys: string[]) => Promise<unknown[]>;
        set: (keys: string[], values: unknown[]) => Promise<void>;
    };
    advertisement: {
        isInterstitialSupported: boolean;
        isRewardedSupported: boolean;
        interstitialState: AdState;
        showInterstitial: (placement?: string) => void;
        showRewarded: (placement?: string) => void;
        on: (event: string, callback: (state: AdState) => void) => void;
        off?: (event: string, callback: (state: AdState) => void) => void;
    };
    player?: {
        isAuthorized: boolean;
        id: string | null;
        name: string | null;
    };
};

declare global {
    interface Window {
        bridge?: Bridge;
    }
}

// Ключі хмарного прогресу, які App.tsx читає на старті (daily/wallet/campaign/profile/series) -
// Bridge вимагає читати їх одним storage.get, тож тягнемо всі разом і віддаємо з кешу.
const PRELOAD_KEYS = ["daily", "wallet", "campaign", "profile", "series"];

// Placement-и - ті самі id, що в playgama-bridge-config.json (vite.config.ts).
const INTERSTITIAL_PLACEMENT = "new_game";
const REWARDED_PLACEMENT = "reward";

let readyPromise: Promise<Bridge | null> | null = null;
let cache: Record<string, unknown> = {};

// null - Bridge недоступний (скрипт не завантажився / initialize впав): гра працює без нього.
const ready = (): Promise<Bridge | null> => {
    if (!readyPromise) {
        readyPromise = (async () => {
            const bridge = typeof window !== "undefined" ? window.bridge : undefined;
            if (!bridge) return null;
            try {
                await bridge.initialize();
            } catch (err) {
                console.warn("[Playgama] initialize failed", err);
                return null;
            }
            try {
                const values = await bridge.storage.get(PRELOAD_KEYS);
                cache = Object.fromEntries(PRELOAD_KEYS.map((key, i) => [key, parse(values?.[i])]));
            } catch (err) {
                console.warn("[Playgama] storage.get", err);
            }
            return bridge;
        })();
    }
    return readyPromise;
};

// Зберігаємо JSON-рядком (сховище деяких платформ - лише рядки); старі/чужі значення - як є.
const parse = (raw: unknown): unknown => {
    if (raw === null || raw === undefined || raw === "") return null;
    if (typeof raw !== "string") return raw;
    try {
        return JSON.parse(raw);
    } catch {
        return null;
    }
};

const call = (fn: (bridge: Bridge) => void) => {
    void ready().then((bridge) => {
        if (!bridge) return;
        try {
            fn(bridge);
        } catch (err) {
            console.warn("[Playgama]", err);
        }
    });
};

// Звук глушиться, якщо платформа вимкнула аудіо АБО поставила гру на паузу (реклама, інша вкладка).
let audioDisabled = false;
let paused = false;
const syncSound = () => setSoundSuppressed(audioDisabled || paused);

// Реклама за винагороду недоступна на цій платформі - UI ховає кнопки "за рекламу".
let rewardedUnavailable = false;
const rewardedUnavailableListeners = new Set<() => void>();
const markRewardedUnavailable = () => {
    if (rewardedUnavailable) return;
    rewardedUnavailable = true;
    rewardedUnavailableListeners.forEach((listener) => listener());
};

// Якщо за цей час реклама навіть не почала вантажитись/відкриватись - не тримаємо гру.
const AD_START_TIMEOUT_MS = 5000;

// Показ реклами й очікування її кінця. true - для rewarded нагороду зараховано (стан "rewarded").
const runAd = (bridge: Bridge, kind: "interstitial" | "rewarded"): Promise<boolean> =>
    new Promise((resolve) => {
        const event = bridge.EVENT_NAME[kind === "interstitial" ? "INTERSTITIAL_STATE_CHANGED" : "REWARDED_STATE_CHANGED"];
        let rewarded = false;
        let settled = false;
        const finish = (result: boolean) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            bridge.advertisement.off?.(event, onState);
            resolve(result);
        };
        let started = false;
        const onState = (state: AdState) => {
            if (state === "loading" || state === "opened") started = true;
            if (state === "rewarded") rewarded = true;
            if (state === "closed" || state === "failed") finish(rewarded);
        };
        const timer = setTimeout(() => {
            if (!started) finish(false);
        }, AD_START_TIMEOUT_MS);
        bridge.advertisement.on(event, onState);
        try {
            if (kind === "interstitial") bridge.advertisement.showInterstitial(INTERSTITIAL_PLACEMENT);
            else bridge.advertisement.showRewarded(REWARDED_PLACEMENT);
        } catch (err) {
            console.warn(`[Playgama] show ${kind}`, err);
            finish(false);
        }
    });

// Прапорець "підписки вже зроблено" - init() викликається двічі (main.tsx і App.tsx).
const init = { done: false };

export const playgamaSdk: AggregatorSdk = {
    // Ідемпотентно: main.tsx чекає її до рендеру, App.tsx викликає ще раз.
    init: async () => {
        const bridge = await ready();
        if (!bridge || init.done) return;
        init.done = true;
        audioDisabled = !bridge.platform.isAudioEnabled;
        paused = bridge.advertisement.interstitialState === "opened";
        syncSound();
        bridge.platform.on(bridge.EVENT_NAME.AUDIO_STATE_CHANGED, (isEnabled) => {
            audioDisabled = !isEnabled;
            syncSound();
        });
        bridge.platform.on(bridge.EVENT_NAME.PAUSE_STATE_CHANGED, (isPaused) => {
            paused = Boolean(isPaused);
            syncSound();
        });
        if (!bridge.advertisement.isRewardedSupported) markRewardedUnavailable();
    },
    loadingStart: () => call((bridge) => bridge.setGameLoadingProgress?.(0)),
    // Перший екран гри намальовано й ним можна користуватись.
    loadingStop: () =>
        call((bridge) => {
            bridge.setGameLoadingProgress?.(100);
            bridge.platform.sendMessage("game_ready");
        }),
    // Платформа playgama level_* не приймає (у Bridge це no-op), а "пауза" на кожну зупинку
    // лише плутала б аналітику - gameplay-стан Bridge не передаємо.
    gameplayStart: () => {},
    gameplayStop: () => {},
    showMidgameAd: async () => {
        const bridge = await ready();
        if (!bridge?.advertisement.isInterstitialSupported) return;
        await runAd(bridge, "interstitial");
    },
    showRewardedAd: async () => {
        const bridge = await ready();
        const rewarded = bridge?.advertisement.isRewardedSupported ? await runAd(bridge, "rewarded") : false;
        reportAdOutcome(rewarded ? "rewarded" : "unavailable");
        if (!rewarded) showToast(t("adUnavailable"));
        return rewarded;
    },
    hasRewardedAds: true,
    onRewardedAdsUnavailable: (callback) => {
        if (rewardedUnavailable) callback();
        rewardedUnavailableListeners.add(callback);
        return () => rewardedUnavailableListeners.delete(callback);
    },

    // --- Гра з другом: payload у посиланні на сторінку гри на Playgama (playgama.com/game/<name>?payload=...).
    // Зовнішні посилання на Playgama заборонені, тож без фолбеку на сайт.
    getInviteParams: async () => {
        const payload = (await ready())?.platform.payload;
        const match = typeof payload === "string" ? payload.match(/^room-([A-Za-z0-9]+)$/) : null;
        return match ? { roomId: match[1] } : null;
    },
    createInviteLink: async (params) => {
        const roomId = String(params.roomId ?? "");
        if (!roomId || typeof document === "undefined" || !document.referrer) return null;
        try {
            // Гра в iframe сторінки гри на Playgama - її адреса й є посиланням для друга.
            const page = new URL(document.referrer);
            if (!/(^|\.)playgama\.com$/.test(page.hostname)) return null;
            page.search = "";
            page.hash = "";
            page.searchParams.set("payload", `room-${roomId}`);
            return page.toString();
        } catch {
            return null;
        }
    },

    // --- Прогрес - storage (на Playgama - хмарні збереження, де вони є).
    loadData: async <T>(key: string): Promise<T | null> => {
        const bridge = await ready();
        if (!bridge) return null;
        if (key in cache) return (cache[key] as T | null) ?? null;
        try {
            const [raw] = await bridge.storage.get([key]);
            return (parse(raw) as T | null) ?? null;
        } catch {
            return null;
        }
    },
    saveData: async (key, value) => {
        const bridge = await ready();
        if (!bridge) return;
        cache[key] = value;
        try {
            await bridge.storage.set([key], [JSON.stringify(value)]);
        } catch (err) {
            console.warn("[Playgama] storage.set", err);
        }
    },

    getUser: async () => {
        const player = (await ready())?.player;
        if (!player?.isAuthorized || !player.id) return null;
        return { id: `pg:${player.id}`, name: player.name || "Player" };
    },
    getLocale: async () => (await ready())?.platform.language ?? null,
};
