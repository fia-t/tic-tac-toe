import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { TicTacToe } from "@game/components/tic-tac-toe";
import { PlayRoomClient } from "@game/components/PlayRoomClient";
import { GlobalStyle, Container } from "@game/components/gameStyles";
import { addGameEventListener } from "@game/lib/firebase";
import { PortalGameBridge } from "@game/portal/PortalGameBridge";
import { PORTAL_ORIGIN } from "@game/portal/config";
import { sdk, sdkTarget } from "./sdk";
import { AdBannerContext, type BannerApi } from "@game/components/AdBanner";
import { lifecycle } from "./sdk/lifecycle";
import { getDifficulty } from "@game/lib/difficulty";
import { configureDailyStorage, reloadDaily, DailyState } from "@game/lib/daily";
import { configureWalletStorage, reloadWallet, WalletState } from "@game/lib/wallet";
import { configureCampaignStorage, reloadCampaign, CampaignState } from "@game/lib/campaign";
import { configureProfileStorage, getProfile, reloadProfile, setLevelReporter, ProfileState } from "@game/lib/profile";
import { configureSeriesStorage, isSeriesRun, reloadSeries, SeriesState } from "@game/lib/series";
import { getScreen, useOpenPanel } from "@game/lib/ui";
import { GameLoader } from "@game/components/GameLoader";
import { setPortalTokenProvider } from "@game/lib/matchmaking";
import { refreshPortalUser, setPortalUserProvider } from "@game/lib/players";
import { setFullscreenProvider } from "@game/lib/fullscreen";
import { getSavedLocale, setLocale, toLocale } from "@game/lib/i18n";
import { watchRewardedAd } from "@game/lib/adTracking";
import { BeachScene } from "@game/components/BeachScene";
import { LegalNotice } from "@game/components/LegalLinks";

// Midgame-реклама - за часом, а не за кількістю партій (партія триває ~1 хв, і до 5-ї мало хто
// доходив): коли гравець сам починає нову гру (не посеред результату), якщо від початку сесії чи
// минулої реклами минуло 3 хв і відтоді зіграно хоч одну партію з ботом. Новачку в його першій
// сесії - без реклами: він ще вирішує, чи лишатись. Ліміти частоти перевіряє ще й портал.
// Playgama: частоту тримає сам Bridge (вимога - без власних інтервалів поверх нього), тож там 0.
const MIDGAME_INTERVAL_MS = sdkTarget === "playgama" ? 0 : 3 * 60_000;

// Invite-лінк "Гри з другом" веде на сайт (/play/<roomId>), а не на origin, з якого
// віддано цей білд - у самому білді маршруту /play немає. На порталі замість нього
// використовується game.inviteLink() SDK (createInviteLink нижче).
// На CrazyGames і Playgama зовнішні посилання заборонені - там лінк лише з SDK, без фолбеку на сайт.
const SITE_URL =
    sdkTarget !== "crazygames" && sdkTarget !== "playgama" && process.env.NEXT_PUBLIC_SITE_URL ? process.env.NEXT_PUBLIC_SITE_URL.replace(/\/$/, "") : undefined;

// Ключ, під яким roomId їде в invite-параметрах порталу (game.inviteLink/getInviteParams).
const INVITE_ROOM_KEY = "roomId";

// JSON -> base64url, як кодує game.inviteLink() (https://docs-dev.quartsoft.com/sdk/game-module).
const encodeInvite = (params: Record<string, string>): string => {
    const bytes = new TextEncoder().encode(JSON.stringify(params));
    let binary = "";
    bytes.forEach((b) => (binary += String.fromCharCode(b)));
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

// Портал на game.inviteLink() для гостя відкриває вікно входу, і гра з другом блокується.
// Тож гостю запрошення збираємо самі: посилання на гру з game.shareLink() (входу не вимагає)
// + ?invite=<base64url JSON> - той самий формат, тож getInviteParams() у друга його прочитає.
// Не вийшло - null, і PlayRoomClient бере фолбек `${SITE_URL}/play/<roomId>`.
const createInviteLink = sdk.createInviteLink
    ? async (roomId: string) => {
          const params = { [INVITE_ROOM_KEY]: roomId };
          // Обхід для гостя потрібен лише порталу: inviteLink() CrazyGames працює й без входу.
          if (sdkTarget !== "portal" || !sdk.getUser || (await sdk.getUser())) return sdk.createInviteLink!(params);
          const share = await sdk.shareLink?.();
          if (!share) return null;
          try {
              const url = new URL(share);
              url.searchParams.set("invite", encodeInvite(params));
              return url.toString();
          } catch {
              return null;
          }
      }
    : undefined;

// Міст postMessage з порталом play.quartsoft.com (реклама порталу, події партій) - лише в білді порталу.
// На CrazyGames/Poki батьківська сторінка інша, і кожне повідомлення давало б помилку в консолі.
const Bridge = sdkTarget === "portal" ? PortalGameBridge : ({ children }: { origin: string; children: ReactNode }) => <>{children}</>;

// Банери - лише там, де SDK їх має (портал з модулем banner).
const bannerApi: BannerApi | null =
    sdk.showBanner && sdk.clearBanner && (sdk.hasBanners ?? true) ? { show: sdk.showBanner, clear: sdk.clearBanner } : null;

// На порталі "Гра з другом" відкривається без реклами: rewarded там - лише за явним вибором гравця ("+" у шапці).
// На CrazyGames і Playgama теж: rewarded має бути добровільною, а гра - працювати з AdBlock (там adError ->
// false заблокував би гру з другом назавжди).
const beforeFriendOpen =
    sdkTarget === "portal" || sdkTarget === "crazygames" || sdkTarget === "playgama" ? undefined : () => watchRewardedAd("friend_game", sdk.showRewardedAd);

export default function App() {
    // Room-екран тут - локальний стан, а не next/navigation роутинг (якого в
    // portable-компонентах свідомо нема, див. коментар у tic-tac-toe.tsx).
    const [roomId, setRoomId] = useState<string | null>(null);
    // Поки не з'ясовано мову порталу і чи гру відкрили за invite-посиланням, нічого
    // не рендеримо - інакше меню блимнуло б іншою мовою чи перед переходом у кімнату
    // (і випадкове імʼя гравця обралось би не з того мовного пулу).
    const [startupChecked, setStartupChecked] = useState(!sdk.getInviteParams && !sdk.getLocale);
    // Партії з ботом після минулої midgame-реклами, усі партії цієї сесії й час минулої реклами
    // (на старті - початок сесії).
    const gamesSinceAd = useRef(0);
    const sessionGames = useRef(0);
    const lastAdAt = useRef(Date.now());
    const panel = useOpenPanel();
    // Кнопки "за рекламу" - поки SDK її не відмовив до кінця сесії (CrazyGames, базовий запуск).
    const [rewardedAds, setRewardedAds] = useState(Boolean(sdk.hasRewardedAds));
    useEffect(() => sdk.onRewardedAdsUnavailable?.(() => setRewardedAds(false)), []);

    // Відкрите вікно поверх гри (налаштування, магазин, нагороди...) - пауза: порталу gameplayStop,
    // після закриття - знову gameplayStart (якщо партія ще триває).
    useEffect(() => {
        lifecycle.setPaused("panel", panel !== null);
    }, [panel]);

    useEffect(() => {
        void sdk.init();
        if (sdk.getUserToken) setPortalTokenProvider(sdk.getUserToken);
        // Портал сам розгортає iframe гри - кнопка повного екрана йде через його SDK.
        if (sdk.requestFullscreen && sdk.exitFullscreen && sdk.onFullscreenChange) {
            setFullscreenProvider({ request: sdk.requestFullscreen, exit: sdk.exitFullscreen, subscribe: sdk.onFullscreenChange });
        }
        if (sdk.getUser) setPortalUserProvider(sdk.getUser);
        if (sdk.reportPlayerLevel) {
            const report = sdk.reportPlayerLevel;
            setLevelReporter((level) => report(level));
        }
        // Виклик дня на порталі - у хмарних збереженнях гравця (серія не губиться між пристроями).
        if (sdk.loadData && sdk.saveData) {
            const load = sdk.loadData, saveData = sdk.saveData;
            void configureDailyStorage({ load: () => load<DailyState>("daily"), save: (state) => saveData("daily", state) });
            void configureWalletStorage({ load: () => load<WalletState>("wallet"), save: (state) => saveData("wallet", state) });
            void configureCampaignStorage({ load: () => load<CampaignState>("campaign"), save: (state) => saveData("campaign", state) });
            void configureProfileStorage({ load: () => load<ProfileState>("profile"), save: (state) => saveData("profile", state) });
            void configureSeriesStorage({ load: () => load<SeriesState>("series"), save: (state) => saveData("series", state) });
        }
        const unsubscribeAuth = sdk.onAuthChange?.(() => {
            void reloadDaily();
            void reloadWallet();
            void reloadCampaign();
            void reloadProfile();
            void reloadSeries();
            void refreshPortalUser();
        });

        // Мова з порталу (якщо гра її знає) - замість мови браузера, але не замість обраної
        // гравцем у налаштуваннях.
        const applyPortalLocale = (raw: string | null | undefined) => {
            const locale = toLocale(raw);
            if (locale && !getSavedLocale()) void setLocale(locale);
        };
        const unsubscribeLocale = sdk.onLocaleChange?.(applyPortalLocale);
        if (sdk.getInviteParams || sdk.getLocale) {
            void Promise.all([sdk.getLocale?.(), sdk.getInviteParams?.()]).then(([locale, params]) => {
                applyPortalLocale(locale);
                const invitedRoom = params?.[INVITE_ROOM_KEY];
                if (typeof invitedRoom === "string" && invitedRoom) setRoomId(invitedRoom.toUpperCase());
                setStartupChecked(true);
            });
        }

        // «Пляжна серія»: усередині серії реклами між партіями немає (не рвемо серію) - вона
        // показується після кінця серії (листівку зібрано / серця скінчились), перед наступною грою.
        let seriesAdDue = false;
        // Початок партії: якщо настала черга - спершу реклама (геймплей стоїть), потім гра.
        // Playgama: частоту тримає Bridge, а кваліфікація рахує показів на гру (ціль 0,5) - там реклама
        // і новачку, і в серії, але раз на дві зіграні партії -
        // перед кожною було занадто часто.
        const playgama = sdkTarget === "playgama";
        const gamesPerAd = playgama ? 2 : 1;
        const midgameDue = () =>
            seriesAdDue ||
            ((playgama || !isSeriesRun()) &&
            gamesSinceAd.current >= gamesPerAd &&
            Date.now() - lastAdAt.current >= MIDGAME_INTERVAL_MS &&
            // Новачок: до цієї сесії не зіграв жодної партії (лічильник профілю включає й партії сесії).
            (playgama || getProfile().stats.games - sessionGames.current > 0));
        const startGameplay = () => {
            if (!midgameDue()) {
                lifecycle.setGameplay(true);
                return;
            }
            gamesSinceAd.current = 0;
            seriesAdDue = false;
            lastAdAt.current = Date.now();
            void sdk.showMidgameAd().finally(() => {
                if (getScreen() === "game") lifecycle.setGameplay(true);
            });
        };

        const unsubscribeEvents = addGameEventListener((name, params) => {
            const mode = params?.mode ?? params?.gameMode;
            switch (name) {
                case "select_mode":
                case "select_difficulty":
                case "daily_started":
                case "select_modifier":
                case "campaign_level_started":
                case "series_game_started":
                case "game_restart":
                    // У меню вибір рівня/модифікатора - не гра; час гри рахується лише на полі.
                    if (getScreen() !== "game") break;
                    startGameplay();
                    sdk.setGameContext?.({ screen: "game", mode, difficulty: getDifficulty(), stats: getProfile().stats });
                    break;
                case "open_game":
                    startGameplay();
                    break;
                // Туторіал - картки поверх поля, що не блокують ходи: це гра, а не пауза
                // (інакше перша партія новачка не рахувалась порталом як геймплей).
                case "open_menu":
                    lifecycle.setGameplay(false);
                    sdk.setGameContext?.({ screen: "menu", stats: getProfile().stats });
                    break;
                case "series_finished":
                    seriesAdDue = true;
                    break;
                case "game_finished":
                case "online_game_finished": {
                    lifecycle.setGameplay(false);
                    const result = params?.result === "win" ? "win" : params?.result === "draw" ? "draw" : "lose";
                    sdk.setGameContext?.({ screen: "result", mode, result, difficulty: getDifficulty(), stats: getProfile().stats });
                    sessionGames.current += 1;
                    if (name === "game_finished") gamesSinceAd.current += 1;
                    break;
                }
            }
        });

        return () => {
            unsubscribeAuth?.();
            unsubscribeLocale?.();
            unsubscribeEvents();
        };
    }, []);

    // Дошка 3×3 одразу доступна для ходу - тож після завантаження одразу йде партія.
    const handleReady = useCallback(() => {
        lifecycle.loadingStop();
        // Гра відкривається одразу на полі. Подія open_game могла прийти ще до підписки вище
        // (ефекти дітей ідуть раніше за батьківські), тож геймплей вмикаємо й тут.
        const onBoard = getScreen() === "game";
        if (onBoard) lifecycle.setGameplay(true);
        sdk.setGameContext?.({ screen: onBoard ? "game" : "menu", mode: onBoard ? "traditional" : undefined, difficulty: getDifficulty(), stats: getProfile().stats });
    }, []);

    const handleRoomStatus = useCallback(
        (status: "waiting" | "playing" | "finished") => {
            lifecycle.setGameplay(status === "playing");
            sdk.setGameContext?.({ screen: "online", roomId, status });
        },
        [roomId]
    );

    useEffect(() => {
        if (!roomId) return;
        // У кімнату можна потрапити й одразу за invite-лінком, оминувши меню з темами.
        lifecycle.loadingStop();
        // До підключення суперника (status "waiting") - не геймплей.
        lifecycle.setGameplay(false);
        return () => sdk.clearGameContext?.();
    }, [roomId]);

    // Поки з'ясовуємо мову порталу й invite - тематичний лоадер (а не порожній екран).
    if (!startupChecked)
        return (
            <>
                <GlobalStyle />
                <Container>
                    <GameLoader />
                </Container>
            </>
        );

    // PlayRoomClient уже огортає власний вміст у Container (як і на сайті) - тут
    // дублювати його не треба, інакше вийде Container-у-Container.
    if (roomId) {
        return (
            <>
                <GlobalStyle />
                <BeachScene />
                <LegalNotice />
                <Bridge origin={PORTAL_ORIGIN}>
                    <PlayRoomClient
                        roomId={roomId}
                        onExit={() => setRoomId(null)}
                        siteUrl={SITE_URL}
                        createInviteLink={createInviteLink}
                        onStatusChange={handleRoomStatus}
                    />
                </Bridge>
            </>
        );
    }

    return (
        <>
            <GlobalStyle />
            <BeachScene />
            <LegalNotice />
            {/* Шестерня налаштувань - у шапці самої гри (TopBar). */}
            <Bridge origin={PORTAL_ORIGIN}>
                <Container>
                    <AdBannerContext.Provider value={bannerApi}>
                        <TicTacToe
                            onRoomReady={setRoomId}
                            onBeforeFriendOpen={beforeFriendOpen}
                            onReady={handleReady}
                            getShareLink={sdk.shareLink}
                            onRewardedAd={rewardedAds ? sdk.showRewardedAd : undefined}
                        />
                    </AdBannerContext.Provider>
                </Container>
            </Bridge>
        </>
    );
}
