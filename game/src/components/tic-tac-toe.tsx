"use client";
import React, { useEffect, useRef, useState, useMemo } from "react";

import { Board } from "./board";
import { ResultPopup, useRoundSummary } from "@game/components/ResultPopup";
import { GameLoader } from "@game/components/GameLoader";
import { HalloweenBackdrop } from "@game/components/HalloweenBackdrop";
import { HalloweenBats } from "@game/components/HalloweenDecor";
import { trackEvent } from "@game/lib/firebase";
import {
    Grid3,
    createEmptyGrid,
    getGridWinner,
    isGridFull,
    findWinningCell,
    pickHeuristicCell,
    countMarker,
    encodeGrid,
    winningIndexSet,
} from "@game/components/gameLogic";
import { DifficultTicTacToe } from "@game/components/DifficultTicTacToe";
import { FiveByFiveTicTacToe } from "@game/components/FiveByFiveTicTacToe";
import { CLASSIC_THEME, Theme, eventSkinsOf, eventStatus, getActiveThemes, preloadThemeImages, readCachedThemes } from "@game/lib/themes";
import { getEquippedSkinId, getWallet, setEventSkins, useWallet } from "@game/lib/wallet";
import { DailyGift, isGiftReady } from "@game/components/DailyGift";
import { ShopBarTitle, ShopPage } from "@game/components/SkinShop";
import { CampaignPage, CampaignResults } from "@game/components/CampaignMap";
import { HomeGreeting, HomeScreen, readTab, saveTab, type PanelTab } from "@game/components/HomeScreen";
import { AwardsBarTitle, AwardsPage, ProfileBarTitle, ProfilePage, ProfilePanels } from "@game/components/ProfilePanels";
import { TopBar } from "@game/components/TopBar";
import { AppColumn, MenuColumn, MenuScroll, ShellVars, scrollMenuTop } from "@game/components/pageStyles";
import { BottomNav, NavItem } from "@game/components/BottomNav";
import { GameHomeContext, GameScreen, RewardedAdContext, useEmbedCompact } from "@game/components/GameScreen";
import { MatchInvite } from "@game/components/MatchInvite";
import { EMBED_TUTORIAL_KEY, SERIES_TUTORIAL_KEY, SERIES_TUTORIAL_STEPS, Tutorial, embedTutorialSteps, isTutorialDone, type TutorialStep } from "@game/components/Tutorial";
import { setPresence, startPresence } from "@game/lib/presence";
import { setPlayerFallbackName, startPlayerTracking, usePortalUserName } from "@game/lib/players";
import { endDailyRun } from "@game/lib/daily";
import { getProfile, setAutoName, useProfile } from "@game/lib/profile";
import { closePanel, setScreenState, useOpenPanel, scrollGameTo } from "@game/lib/ui";
import { findNameKey, getActiveNames, nameIn, pickRandomEntry, playerName } from "@game/lib/names";
import { logGameResult } from "@game/lib/gameLog";
import { initLocale, useT } from "@game/lib/i18n";
import { getEmbed, isHalloweenEmbed, isEmbed } from "@game/lib/embed";
import { Difficulty, getDifficulty, hasStoredDifficulty, setDifficulty, shouldBlunder, useDifficulty } from "@game/lib/difficulty";
import { DailyChallenge } from "@game/components/DailyChallenge";
import { EMPTY_HISTORY, ModHistory, TurnResult, fadingCells, playTurn, randomLegalCell } from "@game/components/modEngine";
import { MODIFIERS_BY_MODE, TIMER_SECONDS, effectiveModifier, setModifier, useModifierChoice } from "@game/lib/modifiers";
import { BEACH_FX } from "@game/lib/celebrate";
import { showToast } from "@game/lib/ui";
import { useMoveTimer } from "@game/components/MoveTimer";
import { useDailyRun } from "@game/lib/daily";
import { pickMasterMove3, randomFreeCell } from "@game/components/aiLevels";
import { playSound } from "@game/lib/sound";
import { CoinToss, useBotCoinToss } from "@game/components/CoinToss";
import { setThemeFx } from "@game/lib/themeFx";
import { SeriesResults } from "@game/components/SeriesPlay";
import { setSeriesSeason, setSeriesStarter, startSeriesGame } from "@game/lib/series";

const makeComputerMove = (board: Grid3, playerMarker: string, aiMarker: string, difficulty: Difficulty): [number, number] => {
    // Легкий: інколи просто випадковий хід. Майстер: мінімакс (непереможний).
    if (shouldBlunder(difficulty)) {
        const randomCell = randomFreeCell(board);
        if (randomCell) return randomCell;
    }
    if (difficulty === "master") return pickMasterMove3(board, aiMarker, playerMarker) ?? [-1, -1];

    // 1. Виграти, якщо є можливість
    const winningCell = findWinningCell(board, aiMarker);
    if (winningCell) return winningCell;

    // 2. Заблокувати перемогу гравця
    const blockingCell = findWinningCell(board, playerMarker);
    if (blockingCell) return blockingCell;

    // 3. Позиційний вибір: центр > кут > край
    const heuristicCell = pickHeuristicCell(board);
    if (heuristicCell) return heuristicCell;

    return [-1, -1]; // вільних клітинок немає
};

const checkWinner = (board: Grid3, playerMarker: string, aiMarker: string): string | null => {
    const marker = getGridWinner(board);
    if (marker === playerMarker) return "X";
    if (marker === aiMarker) return "O";
    return null;
};

// Розділи меню - окремі екрани (як у прототипі); "game" - саме поле.
type Screen = "home" | "game" | Exclude<NavItem, "home">;

const PAGES: Screen[] = ["campaign", "shop", "awards", "profile"];

type TicTacToeProps = {
    // Куди перейти після створення/приєднання до онлайн-кімнати "Гра з другом" - на сайті
    // це router.push(`/play/${roomId}`), у standalone-білді для агрегаторів - локальний стан.
    // Немає next/navigation усередині цього дерева компонентів саме тому, що це рішення
    // приймає викликач (TicTacToeEntry на сайті, App.tsx у Vite-білді), а не сам компонент.
    onRoomReady: (roomId: string) => void;
    // Якщо передано - викликається перед відкриттям "Гра з другом"; модалка відкривається
    // лише коли проміс резолвиться true. Використовується для rewarded-ad гейта на
    // агрегаторах - на сайті не передається, і поведінка лишається безкоштовною як раніше.
    onBeforeFriendOpen?: () => Promise<boolean>;
    // Викликається, коли теми й картинки підвантажені і дошка стає клікабельною
    // (сигнал loadingStop для SDK агрегатора/порталу).
    onReady?: () => void;
    // Посилання для шерингу результату виклику дня (портал: game.shareLink() SDK).
    getShareLink?: () => Promise<string | null>;
    // Rewarded-реклама агрегатора - примірка скіна на 24 год, бустери після безкоштовної спроби,
    // подвоєння монет.
    onRewardedAd?: () => Promise<boolean>;
};

type Snapshot = { board: Grid3; hist: ModHistory };

export const TicTacToe = ({ onRoomReady, onBeforeFriendOpen, onReady, getShareLink, onRewardedAd }: TicTacToeProps) => {
    const t = useT();
    const [board, setBoard] = useState<Grid3>(createEmptyGrid());
    const [winner, setWinner] = useState<string | null>(null);
    const [isNoWinner, setIsNoWinner] = useState<boolean>(false);
    const [isAiTurn, setIsAiTurn] = useState<boolean>(false);
    const [showResultPopup, setShowResultPopup] = useState<boolean>(false);
    const [gameMode, setGameMode] = useState<"traditional" | "difficult" | "five">("traditional");
    const [themeReady, setThemeReady] = useState(false);
    const [availableThemes, setAvailableThemes] = useState<Theme[]>([]);
    // Гра з новини (iframe, app/embed): скін із посилання, лише партія з ботом, без меню.
    const embed = getEmbed();
    // Тема партії = обраний у магазині скін (вбудована "Класика" або тема з адмінки); у грі
    // з новини - скін із посилання.
    const equippedSkinId = getEquippedSkinId(useWallet());
    const skinId = embed?.skinId ?? equippedSkinId;
    const theme: Theme = availableThemes.find((item) => item.id === skinId) ?? CLASSIC_THEME;
    // Оформлення (сніг, бурульки, колір виграшу) - від обраного скіна або від івенту, що йде зараз
    // (тоді на всіх темах, навіть на "Класиці"). У грі з новини - лише за скіном із посилання.
    const eventFx = embed ? undefined : availableThemes.find((item) => item.active && item.fx && eventStatus(item) === "live")?.fx;
    useEffect(() => setThemeFx(theme.fx ?? eventFx), [theme.fx, eventFx]);
    // Пул імен завантажено - ім'я гравця з пулу можна показати мовою гри.
    const [, setNamesLoaded] = useState(false);
    const [score, setScore] = useState({ ai: 0, human: 0 });
    // Бустери 3×3: позиції перед ходами гравця (для "Скасувати хід") і клітинка-підказка.
    const [undoStack, setUndoStack] = useState<Snapshot[]>([]);
    const [hintCell, setHintCell] = useState<number | null>(null);
    // Номер партії 3×3 - нова партія знову дає безкоштовні бустери.
    const [round, setRound] = useState(0);
    // Поточна партія для відкладених ходів бота: після рестарту старий хід не застосовується.
    const roundRef = useRef(round);
    roundRef.current = round;
    // Гра відкривається одразу на полі "Класика 3×3" (і для новачка, і для тих, хто вже грав):
    // перша партія - без меню й зайвих кліків. Меню - кнопка "Назад" у смузі над полем.
    // "game" - саме поле, решта - головна й розділи нижнього меню.
    const [screen, setScreen] = useState<Screen>("game");
    // Вогник серії в шапці - прокрутити головну до картки виклику дня.
    const [focusDaily, setFocusDaily] = useState(0);
    const topRef = useRef<HTMLDivElement>(null);
    // Область прокрутки сторінок меню (між шапкою й нижнім меню).
    const menuScrollRef = useRef<HTMLDivElement>(null);
    const profile = useProfile();
    // Новачок (ще жодної партії) - туторіал і підказка першого ходу, без монетки.
    const isNewPlayer = profile.stats.games === 0;
    // Перша партія новачка - на рівні "Легкий" (якщо він ще сам не обирав рівень),
    // щоб перша гра частіше закінчувалась перемогою.
    useEffect(() => {
        if (getProfile().stats.games !== 0) return;
        if (!hasStoredDifficulty()) setDifficulty("easy");
    }, []);
    // Ім'я, яке гравець задав сам, - головне; інакше ім'я акаунта порталу (якщо знаємо), інакше наше випадкове.
    const portalName = usePortalUserName();
    const shownName = profile.name && !profile.nameKey ? profile.name : (portalName ?? playerName(profile));

    // Облік часу гри на порталі: геймплей - лише на полі, меню й розділи - пауза (App слухає ці події).
    const onGameScreen = screen === "game";
    // Туторіал новачка - на першій партії, поки його не закрили (далі не показується).
    const [tutorialOpen, setTutorialOpen] = useState(false);
    useEffect(() => {
        if (!embed && onGameScreen && themeReady && isNewPlayer && !isTutorialDone()) setTutorialOpen(true);
    }, [embed, onGameScreen, themeReady, isNewPlayer]);
    // Подарунок дня - після завантаження гри, у меню (новачок, що стартує одразу на полі, побачить його,
    // коли вперше вийде в меню). Раз за сесію; гаманець до цього моменту вже прочитано зі сховища.
    const [giftOpen, setGiftOpen] = useState(false);
    const giftShown = useRef(false);
    useEffect(() => {
        if (embed || onGameScreen || !themeReady || giftShown.current) return;
        const timer = setTimeout(() => {
            giftShown.current = true;
            if (isGiftReady(getWallet())) setGiftOpen(true);
        }, 700);
        return () => clearTimeout(timer);
    }, [embed, onGameScreen, themeReady]);
    // Гра з новини: короткий туторіал при першому відкритті (свій ключ - незалежно від сайту).
    // Кроки збираються після рендеру поля: крок "повний екран" - лише якщо кнопка є.
    const [embedSteps, setEmbedSteps] = useState<TutorialStep[] | null>(null);
    // Новина на телефоні: у низькому iframe навчання закрило б усю гру - лише на весь екран.
    const embedCompact = useEmbedCompact(embed !== null);
    useEffect(() => {
        if (!embed || !themeReady || isTutorialDone(EMBED_TUTORIAL_KEY)) return;
        const timer = setTimeout(() => setEmbedSteps(embedTutorialSteps()), 700);
        return () => clearTimeout(timer);
    }, [embed, themeReady]);

    // Присутність: хто зараз у грі й чи в партії (лічильник "онлайн" і запрошення в меню).
    // У грі з новини суперників не шукають - без присутності, лише картка гравця (джерело "embed").
    useEffect(() => {
        if (!embed) void startPresence();
        startPlayerTracking();
        // eslint-disable-next-line react-hooks/exhaustive-deps -- режим вбудовування не змінюється
    }, []);
    // Ім'я для картки гравця в адмінці, якщо свого немає, - наше випадкове.
    useEffect(() => setPlayerFallbackName(shownName), [shownName]);
    useEffect(() => {
        setPresence({ screen: onGameScreen ? "game" : "menu", name: shownName ?? "" });
    }, [onGameScreen, shownName]);

    useEffect(() => {
        setScreenState(onGameScreen ? "game" : "home");
        trackEvent(onGameScreen ? "open_game" : "open_menu");
    }, [onGameScreen]);

    // Новий екран - з початку сторінки.
    useEffect(() => {
        scrollGameTo(topRef.current);
        scrollMenuTop(menuScrollRef.current);
    }, [screen]);

    // Звідки прийшли в партію (розділ меню, а на головній - її вкладка): у шапці під час гри
    // кнопка "Назад до ..." з його назвою, як у прототипі.
    const [origin, setOrigin] = useState<{ screen: Exclude<Screen, "game">; homeTab: PanelTab } | null>(null);
    const prevScreen = useRef<Screen>(screen);
    useEffect(() => {
        const prev = prevScreen.current;
        prevScreen.current = screen;
        if (screen === "game" && prev !== "game") setOrigin({ screen: prev, homeTab: readTab() });
    }, [screen]);
    const HOME_TAB_LABEL = { bot: "homeTabBot", online: "homeTabOnline", daily: "homeTabDaily" } as const;
    const crumb =
        screen === "game" && origin
            ? {
                  label: origin.screen === "home" ? t(HOME_TAB_LABEL[origin.homeTab]) : t(`nav_${origin.screen}`),
                  onClick: () => {
                      endDailyRun();
                      setScreen(origin.screen);
                  },
              }
            : null;

    // Кнопки, що відкривають розділи (зірки й монети в шапці, "До карти" тощо), кличуть
    // openPanel - розділи тут окремі екрани, тож панель перемикає екран.
    const panel = useOpenPanel();
    useEffect(() => {
        if (!panel) return;
        // Розділ чи вікно, відкрите кнопкою в шапці / посиланням (нижнє меню - у navigate).
        trackEvent("nav_open", { screen: panel, via: "button" });
        if (!PAGES.includes(panel as Screen)) return;
        closePanel();
        endDailyRun();
        setScreen(panel as Screen);
    }, [panel]);

    const [hist, setHist] = useState<ModHistory>(EMPTY_HISTORY);
    const difficulty = useDifficulty();
    const modifierChoice = useModifierChoice();
    const modifier3 = effectiveModifier("traditional", modifierChoice);
    const dailyRun = useDailyRun();
    // Старт і кінець виклику дня - завжди чиста дошка (у т.ч. для 5×5/Ultimate через key),
    // навіть якщо рівень бота виклику збігається з обраним гравцем. Завершення партії
    // виклику (finished) дошку НЕ скидає - щоб було видно фінальну позицію.
    const [runKey, setRunKey] = useState(0);
    const dailyActive = dailyRun !== null;
    // Перша партія серії листівок - свій туторіал (листівка, завдання, серця), раз назавжди.
    const inSeries = dailyRun?.kind === "series";
    // Хто вже бачив звичайний туторіал - лише крок про папірці серії.
    const [seriesTutorial, setSeriesTutorial] = useState<TutorialStep[] | null>(null);
    useEffect(() => {
        if (embed || !onGameScreen || !inSeries || !themeReady || isTutorialDone(SERIES_TUTORIAL_KEY)) return;
        const timer = setTimeout(() => setSeriesTutorial(isTutorialDone() ? SERIES_TUTORIAL_STEPS.filter((step) => step.target === "series") : SERIES_TUTORIAL_STEPS), 700);
        return () => clearTimeout(timer);
    }, [embed, onGameScreen, inSeries, themeReady]);
    const runId = dailyRun?.id ?? 0;

    // Нова партія 3×3: чиста (або задана) дошка, без бустерів і результату.
    const resetRound = (grid: Grid3 = createEmptyGrid()) => {
        setBoard(grid);
        setHist(EMPTY_HISTORY);
        setWinner(null);
        setIsNoWinner(false);
        setIsAiTurn(false);
        setShowResultPopup(false);
        setUndoStack([]);
        setHintCell(null);
        setRound((r) => r + 1);
    };

    // Новий рівень бота - нова партія і новий рахунок (рахунок "проти Майстра" не
    // змішується з рахунком проти легкого бота). 5×5/Ultimate скидаються через key нижче.
    const prevDifficulty = useRef(difficulty);
    useEffect(() => {
        if (prevDifficulty.current === difficulty) return;
        prevDifficulty.current = difficulty;
        resetRound();
        setScore({ ai: 0, human: 0 });
    }, [difficulty]);

    // Новий модифікатор або скін - так само нова партія (5×5/Ultimate - через key нижче).
    // Скін теж: фішки на дошці зберігаються як URL картинок теми, тож старі не "перефарбуються".
    const settingsKey = `${modifierChoice}|${skinId}`;
    const prevModifier = useRef(settingsKey);
    useEffect(() => {
        if (prevModifier.current === settingsKey) return;
        prevModifier.current = settingsKey;
        resetRound();
        setScore({ ai: 0, human: 0 });
    }, [settingsKey]);

    // Старт виклику/рівня - останнім із ефектів скидання: зміна рівня бота чи модифікатора
    // в тому ж кадрі інакше стерла б стартову позицію головоломки.
    const prevRunId = useRef(runId);
    useEffect(() => {
        if (prevRunId.current === runId) return;
        prevRunId.current = runId;
        // Головоломка кампанії стартує із заданої позиції (лише 3×3).
        const preset = dailyRun?.template.mode === "traditional" ? dailyRun.template.preset : undefined;
        const grid = createEmptyGrid();
        preset?.X.forEach((i) => (grid[Math.floor(i / 3)][i % 3] = theme.xMarkerUrl));
        preset?.O.forEach((i) => (grid[Math.floor(i / 3)][i % 3] = theme.oMarkerUrl));
        resetRound(grid);
        setRunKey((k) => k + 1);
        // eslint-disable-next-line react-hooks/exhaustive-deps -- скидаємо лише на новий старт
    }, [runId]);

    // Монетка "хто ходить першим" - на початку кожної звичайної партії 3×3 з ботом. Без неї:
    // і в серії (там монетка теж вирішує, хто перший). Без неї: виклик дня й кампанія (головоломки з ходом гравця), гра з новини, перша партія новачка (туторіал).
    const freshBoard = winner === null && !isNoWinner && board.every((row) => row.every((cell) => cell === null));
    const coin = useBotCoinToss(
        round,
        gameMode === "traditional" && onGameScreen && themeReady && (!dailyActive || dailyRun?.kind === "series") && !embed && !isNewPlayer && freshBoard,
        () => (ruleMode ? ruleAiReply(board, hist) : aiReply(board))
    );

    // Модифікатор "таймер" для 3×3 (5×5 і Ultimate мають власні). Хук - до раннього
    // return нижче; сам випадковий хід підставляється пізніше через ref.
    const timeoutMoveRef = useRef<() => void>(() => {});
    const timerLeft = useMoveTimer(
        gameMode === "traditional" && onGameScreen && modifier3 === "timer" && themeReady && !isAiTurn && !coin.tossing && winner === null && !isNoWinner,
        board,
        TIMER_SECONDS,
        () => timeoutMoveRef.current(),
        round
    );

    // Ім'я гравця - випадкове лише перший раз, далі зберігається в профілі (змінюється в "Профілі"),
    // щоб привітання на головній і табло не показували щоразу нове ім'я.
    useEffect(() => {
        let cancelled = false;
        // Спершу мова браузера й її тексти - випадкове ім'я обирається вже нею.
        initLocale()
            .then(() => getActiveNames())
            .then((names) => {
                if (cancelled) return;
                const current = getProfile();
                if (!current.name) {
                    const picked = pickRandomEntry(names);
                    setAutoName(picked.id, nameIn(picked));
                } else if (!current.nameKey) {
                    // Ім'я з пулу, збережене до перекладу імен, - теж показуватиметься мовою гри.
                    const key = findNameKey(current.name);
                    if (key) setAutoName(key, current.name);
                }
                setNamesLoaded(true);
            });
        return () => {
            cancelled = true;
        };
    }, []);

    // Список активних тем завантажується один раз на все ігрове завантаження.
    // До моменту завантаження замість дошки - спінер, кліки ігноруються (themeReady нижче),
    // щоб не вийшло гри з "напівзмішаними" скінами.
    // Щоб гра відкривалась швидше, поле чекає лише картинки скіна, у якому гравець зараз гратиме;
    // список тем береться з кешу минулого запуску (свіжий з Firestore підміняє його у фоні).
    useEffect(() => {
        let cancelled = false;
        let ready = false;
        let fresh = false;
        const show = async (themes: Theme[], isFresh: boolean) => {
            // Івентовий скін - одразу обраний у всіх іграх; після кінця івенту - "Класика".
            // Спершу він: від нього залежить, який скін обрано зараз.
            const events = eventSkinsOf(themes);
            setEventSkins(events);
            // «Пляжна серія»: поки йде зимовий івент - нові листівки зі святкової колоди.
            const liveEvent = events.live && themes.find((item) => item.id === events.live?.id);
            setSeriesSeason(liveEvent && liveEvent.fx === "winter" ? "xmas" : "beach");
            const skinId = embed?.skinId ?? getEquippedSkinId(getWallet());
            const skin = themes.find((item) => item.id === skinId);
            await preloadThemeImages([skin ?? CLASSIC_THEME]);
            // Кеш довантажився пізніше за свіжий список - лишаємо свіжий.
            if (cancelled || (!isFresh && fresh)) return;
            if (isFresh) fresh = true;
            setAvailableThemes(themes);
            if (ready) return;
            ready = true;
            setThemeReady(true);
            onReady?.();
        };
        const cached = embed ? null : readCachedThemes();
        if (cached) void show(cached, false);
        getActiveThemes().then(async (themes) => {
            if (cancelled) return;
            await show(themes, true);
            // Решта скінів - у фоні: скін можна змінити в магазині, і на той момент картинки вже
            // мають бути в кеші браузера. У грі з новини скін один і магазину немає.
            if (!embed && !cancelled) void preloadThemeImages([CLASSIC_THEME, ...themes]);
        });
        return () => {
            cancelled = true;
        };
    }, []);

    // Підсумок партії для вікна результату - до раннього return нижче (порядок хуків незмінний).
    const roundCells = useMemo(() => board.flat(), [board]);
    const roundSummary = useRoundSummary(roundCells, theme.xMarkerUrl);

    const playerMarker = theme.xMarkerUrl;
    const aiMarker = theme.oMarkerUrl;

    // Гра вважається завершеною, коли є переможець або нічия.
    // Це окремий від showResultPopup стан: закриття попапу більше НЕ розблоковує дошку.
    const isGameOver = winner !== null || isNoWinner;

    // Оновлює табло рахунку (лише перемоги - нічия рахунок не змінює) і шле
    // подію в gameLogs для адмінського дашборду.
    const recordResult = (result: "win" | "lose" | "draw") => {
        if (result === "win") setScore((s) => ({ ...s, human: s.human + 1 }));
        if (result === "lose") setScore((s) => ({ ...s, ai: s.ai + 1 }));
        logGameResult("ai-easy", result);
    };

    // --- партія з модифікатором правил (зникаючі фішки, піддавки): хід через modEngine ---
    const rules3 = { vanish: modifier3 === "vanish", misere: modifier3 === "misere" };
    const ruleMode = rules3.vanish || rules3.misere;
    const markers = { player: playerMarker, ai: aiMarker };

    const finishRuleGame = (turn: TurnResult) => {
        const outcome = turn.outcome?.winner ?? "draw";
        const result = outcome === "draw" ? "draw" : outcome === "X" ? "win" : "lose";
        if (outcome === "draw") setIsNoWinner(true);
        else setWinner(outcome);
        setShowResultPopup(true);
        trackEvent("game_finished", {
            mode: "easy",
            result,
            modifier: modifier3,
            moves: Math.ceil(turn.hist.moves / 2),
            grid: encodeGrid(turn.grid, playerMarker, aiMarker),
        });
        recordResult(result);
    };

    // Позиція перед ходом гравця - для бустера "Скасувати хід".
    const pushUndo = () => {
        setUndoStack((stack) => [...stack, { board, hist }]);
        setHintCell(null);
    };

    const handleRuleClick = (row: number, col: number) => {
        const turn = playTurn(board, hist, rules3, 3, markers, "X", { index: row * 3 + col });
        if (!turn) return;
        pushUndo();
        setBoard(turn.grid);
        setHist(turn.hist);
        playSound("move");
        if (turn.outcome) return finishRuleGame(turn);
        ruleAiReply(turn.grid, turn.hist);
    };

    // Хід бота з модифікатором правил - у відповідь гравцю або першим (випала монетка).
    const ruleAiReply = (grid: Grid3, history: ModHistory) => {
        const startedRound = roundRef.current;
        setIsAiTurn(true);
        setTimeout(() => {
            if (roundRef.current !== startedRound) return;
            const reply = playTurn(grid, history, rules3, 3, markers, "O", { difficulty: getDifficulty() });
            setIsAiTurn(false);
            if (!reply) return;
            setBoard(reply.grid);
            setHist(reply.hist);
            playSound("reply");
            if (reply.outcome) finishRuleGame(reply);
        }, 500);
    };

    const handleOnClick = (row: number, col: number) => {
        if (!themeReady || board[row][col] || isGameOver || isAiTurn || coin.tossing) return;
        if (ruleMode) {
            handleRuleClick(row, col);
            return;
        }

        const updatedPlayerBoard = board.map((newRow, rowIndex) =>
            newRow.map((cell, cellIndex) =>
                rowIndex === row && cellIndex === col ? playerMarker : cell
            )
        );

        pushUndo();
        setBoard(updatedPlayerBoard);
        playSound("move");

        const newWinner = checkWinner(updatedPlayerBoard, playerMarker, aiMarker);
        if (newWinner) {
            setWinner(newWinner);
            setShowResultPopup(true);
            const result = newWinner === "X" ? "win" : "lose";
            trackEvent("game_finished", { mode: "easy", result, moves: countMarker(updatedPlayerBoard, playerMarker), grid: encodeGrid(updatedPlayerBoard, playerMarker, aiMarker) });
            recordResult(result);
            return;
        }

        if (isGridFull(updatedPlayerBoard)) {
            setIsNoWinner(true);
            setShowResultPopup(true);
            trackEvent("game_finished", { mode: "easy", result: "draw", moves: countMarker(updatedPlayerBoard, playerMarker), grid: encodeGrid(updatedPlayerBoard, playerMarker, aiMarker) });
            recordResult("draw");
            return;
        }

        aiReply(updatedPlayerBoard);
    };

    // Хід бота - у відповідь гравцю або першим у партії (випала монетка).
    const aiReply = (updatedPlayerBoard: Grid3) => {
        const startedRound = roundRef.current;
        // Блокуємо клітинки на час "ходу" бота, щоб гравець не встиг клікнути двічі поспіль.
        setIsAiTurn(true);
        setTimeout(() => {
            if (roundRef.current !== startedRound) return;
            const [computerRow, computerCol] = makeComputerMove(updatedPlayerBoard, playerMarker, aiMarker, getDifficulty());
            if (computerRow === -1 || computerCol === -1) {
                setIsAiTurn(false);
                return;
            }

            const updatedBoardAfterAI = updatedPlayerBoard.map((newRow, rowIndex) =>
                newRow.map((cell, cellIndex) =>
                    rowIndex === computerRow && cellIndex === computerCol ? aiMarker : cell
                )
            );

            setBoard(updatedBoardAfterAI);
            playSound("reply");
            setIsAiTurn(false);

            const winnerAfterAI = checkWinner(updatedBoardAfterAI, playerMarker, aiMarker);
            if (winnerAfterAI) {
                setWinner(winnerAfterAI);
                setShowResultPopup(true);
                const result = winnerAfterAI === "X" ? "win" : "lose";
                trackEvent("game_finished", { mode: "easy", result, moves: countMarker(updatedBoardAfterAI, playerMarker), grid: encodeGrid(updatedBoardAfterAI, playerMarker, aiMarker) });
                recordResult(result);
            } else if (isGridFull(updatedBoardAfterAI)) {
                setIsNoWinner(true);
                setShowResultPopup(true);
                trackEvent("game_finished", { mode: "easy", result: "draw", moves: countMarker(updatedBoardAfterAI, playerMarker), grid: encodeGrid(updatedBoardAfterAI, playerMarker, aiMarker) });
                recordResult("draw");
            }
        }, 500);
    };

    // Час вийшов - випадковий дозволений хід за гравця.
    timeoutMoveRef.current = () => {
        const empty = board.flat().flatMap((cell, i) => (cell === null ? [i] : []));
        const index = ruleMode ? randomLegalCell(board, rules3, markers) : empty[Math.floor(Math.random() * empty.length)];
        if (index === null || index === undefined) return;
        handleOnClick(Math.floor(index / 3), index % 3);
    };

    // Бустер "Скасувати хід": позиція перед останнім ходом гравця (разом із відповіддю бота).
    const undoMove = () => {
        const last = undoStack[undoStack.length - 1];
        if (!last) return;
        setUndoStack((stack) => stack.slice(0, -1));
        setBoard(last.board);
        setHist(last.hist);
        setHintCell(null);
    };

    // Бустер "Підказка": найкращий хід гравця (як порадив би Майстер).
    const showHint = () => {
        if (ruleMode) {
            const turn = playTurn(board, hist, rules3, 3, markers, "X", { difficulty: "master" });
            if (!turn) return;
            const index = turn.grid.flat().findIndex((cell, i) => cell === playerMarker && board.flat()[i] !== playerMarker);
            setHintCell(index >= 0 ? index : null);
            return;
        }
        const cell = pickMasterMove3(board, playerMarker, aiMarker);
        setHintCell(cell ? cell[0] * 3 + cell[1] : null);
    };

    const restartGame = () => {
        resetRound();
        trackEvent("game_restart", { mode: "easy" });
    };

    // 3×3-гілка рендериться прямо тут, у TicTacToe, і при перемиканні режиму не розмонтовується
    // (на відміну від 5×5/Ultimate) - тож дошку скидаємо вручну, інакше при поверненні сюди на
    // ній лишились би фішки старої партії.
    const handleSetGameMode = (mode: "traditional" | "difficult" | "five") => {
        resetRound();
        setGameMode(mode);
    };

    // Білд CrazyGames: після класичної партії вікно результату пропонує "родзинку" - випадкові
    // нові правила (зникаючі фішки, піддавки, таймер), а з ними - велике поле 5×5.
    const twistOffer =
        BEACH_FX && !dailyActive
            ? modifier3 === null
                ? {
                      label: t("tryTwist"),
                      onClick: () => {
                          const options = MODIFIERS_BY_MODE.traditional;
                          const next = options[Math.floor(Math.random() * options.length)];
                          trackEvent("try_twist", { modifier: next });
                          setModifier(next);
                          showToast(`${t(`modifier_${next}`)}: ${t(`modifierDesc_${next}`)}`);
                      },
                  }
                : {
                      label: t("tryBigBoard"),
                      onClick: () => {
                          trackEvent("try_twist", { mode: "five" });
                          handleSetGameMode("five");
                      },
                  }
            : undefined;

    const goToGame = (mode: "traditional" | "difficult" | "five") => {
        handleSetGameMode(mode);
        setScreen("game");
    };

    const goToMenu = () => {
        endDailyRun();
        setScreen("home");
    };

    // «Пляжна серія» запускається з будь-якого місця (головна, результат, "Заново" над полем) -
    // через goToGame цього компонента.
    const goToGameRef = useRef(goToGame);
    goToGameRef.current = goToGame;
    useEffect(() => {
        if (embed) return;
        setSeriesStarter((mode) => goToGameRef.current(mode));
        return () => setSeriesStarter(null);
        // eslint-disable-next-line react-hooks/exhaustive-deps -- режим вбудовування не змінюється
    }, []);
    // Гра відкривається одразу партією серії (з того суперника, на якому гравець зупинився).
    // Не в новині. Чекаємо тем: інакше старт серії скинув би дошку ще до завантаження.
    const seriesAutoStarted = useRef(false);
    useEffect(() => {
        if (embed || !themeReady || seriesAutoStarted.current) return;
        seriesAutoStarted.current = true;
        if (screen === "game" && !dailyActive) startSeriesGame((mode) => goToGameRef.current(mode));
        // eslint-disable-next-line react-hooks/exhaustive-deps -- один раз після завантаження
    }, [themeReady]);

    const navigate = (item: NavItem) => {
        trackEvent("nav_open", { screen: item, via: "bottom_nav" });
        if (item === "home") {
            if (screen === "home") scrollMenuTop(menuScrollRef.current, "smooth");
            else goToMenu();
            return;
        }
        setScreen(item);
    };

    const openDaily = () => {
        goToMenu();
        setFocusDaily((n) => n + 1);
    };

    let content: React.ReactNode;
    if (!themeReady) {
        // Поки тема не підвантажилась - тематичний лоадер замість дошки з тимчасовим скіном.
        // Лоадер - по центру екрана (не під шапкою), кліки проходять крізь обгортку до шапки й меню.
        content = (
            <div style={{ position: "fixed", inset: 0, display: "grid", placeItems: "center", pointerEvents: "none" }}>
                <GameLoader />
            </div>
        );
    } else if (screen === "home") {
        content = (
            <HomeScreen
                name={shownName}
                initialMode={gameMode}
                onPlay={goToGame}
                onRoomReady={onRoomReady}
                onBeforeFriendOpen={onBeforeFriendOpen}
                focusDaily={focusDaily}
            />
        );
    } else if (screen === "campaign") {
        content = (
            <CampaignPage
                onStart={goToGame}
                themes={availableThemes}
                name={shownName}
                onHomeTab={(tab) => {
                    saveTab(tab);
                    goToMenu();
                }}
            />
        );
    } else if (screen === "shop") {
        content = <ShopPage themes={availableThemes} onRewardedAd={onRewardedAd} onPlay={() => goToGame(gameMode)} />;
    } else if (screen === "awards") {
        content = <AwardsPage />;
    } else if (screen === "profile") {
        content = <ProfilePage fallbackName={shownName} />;
    } else if (gameMode === "difficult") {
        content = (
            <DifficultTicTacToe
                key={`${difficulty}:${modifierChoice}:${skinId}:${runKey}`}
                hideResultPopup={dailyActive}
                setGameMode={handleSetGameMode}
                theme={theme}
                themeReady={themeReady}
                humanName={shownName}
                onRoomReady={onRoomReady}
                onBeforeFriendOpen={onBeforeFriendOpen}
                onMenu={goToMenu}
            />
        );
    } else if (gameMode === "five") {
        content = (
            <FiveByFiveTicTacToe
                key={`${difficulty}:${modifierChoice}:${skinId}:${runKey}`}
                hideResultPopup={dailyActive}
                setGameMode={handleSetGameMode}
                theme={theme}
                themeReady={themeReady}
                humanName={shownName}
                onRoomReady={onRoomReady}
                onBeforeFriendOpen={onBeforeFriendOpen}
                onMenu={goToMenu}
            />
        );
    } else {
        const statusText = isGameOver
            ? winner === "X" ? t("resultWin") : winner ? t(isEmbed() ? "quartyWins" : "resultLose") : t("resultDraw")
            : coin.tossing ? t("coinToss")
            : isAiTurn ? t(isEmbed() ? "quartyThinking" : "aiThinking") : t("yourTurn");
        const playerTurn = !isGameOver && !isAiTurn && !coin.tossing;
        content = (
            <>
                {/* Вікно результату. Закриття лише ховає його - дошка лишається заблокованою до рестарту. */}
                {(winner || isNoWinner) && showResultPopup && !dailyActive && (
                    <ResultPopup
                        result={winner === "X" ? "win" : winner ? "lose" : "draw"}
                        summary={roundSummary}
                        onClose={() => setShowResultPopup(false)}
                        onRestart={restartGame}
                        onMenu={goToMenu}
                        secondary={twistOffer}
                        botStreak
                    />
                )}
                <GameScreen
                    mode="traditional"
                    onSetMode={handleSetGameMode}
                    onRestart={restartGame}
                    onRoomReady={onRoomReady}
                    onBeforeFriendOpen={onBeforeFriendOpen}
                    score={score}
                    humanName={shownName}
                    status={statusText}
                    myTurn={playerTurn}
                    turnMarker={playerMarker}
                    firstHint={isNewPlayer && !isGameOver && board.every((row) => row.every((cell) => cell === null))}
                    over={isGameOver}
                    timer={modifier3 === "timer" ? timerLeft : null}
                    onShowResult={() => setShowResultPopup(true)}
                    overlay={
                        coin.toss && (
                            <CoinToss
                                key={coin.toss.round}
                                mine={!coin.toss.aiFirst}
                                myMarker={playerMarker}
                                opponentMarker={aiMarker}
                                caption={coin.toss.aiFirst ? t("coinBotFirst") : t("coinYouFirst")}
                                onDone={coin.finish}
                            />
                        )
                    }
                    boosters={{
                        canUndo: playerTurn && undoStack.length > 0,
                        canHint: playerTurn,
                        onUndo: undoMove,
                        onHint: showHint,
                        resetKey: round,
                    }}
                    board={
                        <Board
                            board={board}
                            handleClick={handleOnClick}
                            backgroundUrl={theme.backgroundUrl}
                            winningCells={winner ? winningIndexSet(board, 3) : undefined}
                            fadingCells={isGameOver ? undefined : fadingCells(hist, rules3)}
                            hintCell={hintCell}
                        />
                    }
                />
            </>
        );
    }

    // Гра з новини: лише поле з панеллю над ним - без шапки, меню, вікон розділів і запрошень.
    if (embed) {
        return (
            <RewardedAdContext.Provider value={undefined}>
                <ShellVars />
                {isHalloweenEmbed() && (
                    <>
                        <HalloweenBackdrop />
                        <HalloweenBats />
                    </>
                )}
                {/* Поки вантажаться теми - лоадер по центру iframe, а не вгорі сторінки. */}
                {themeReady ? <AppColumn ref={topRef}>{content}</AppColumn> : content}
                {embedSteps && !embedCompact && <Tutorial steps={embedSteps} doneKey={EMBED_TUTORIAL_KEY} onDone={() => setEmbedSteps(null)} />}
            </RewardedAdContext.Provider>
        );
    }

    return (
        <RewardedAdContext.Provider value={onRewardedAd}>
            <ShellVars />
            {/* На екрані партії шапки немає: стрілка "Назад", повний екран і налаштування - у смузі над полем. */}
            {onGameScreen && themeReady ? (
                <AppColumn ref={topRef}>
                    <GameHomeContext.Provider value={crumb?.onClick ?? goToMenu}>{content}</GameHomeContext.Provider>
                </AppColumn>
            ) : (
                    <MenuColumn ref={topRef}>
                        <TopBar
                            onDaily={openDaily}
                            crumb={crumb}
                            greeting={
                                screen === "home" || screen === "campaign" ? (
                                    <HomeGreeting name={shownName} inBar />
                                ) : screen === "shop" ? (
                                    <ShopBarTitle />
                                ) : screen === "awards" ? (
                                    <AwardsBarTitle />
                                ) : screen === "profile" ? (
                                    <ProfileBarTitle />
                                ) : null
                            }
                        />
                        {/* Шапка й нижнє меню на місці - прокручується лише сторінка. */}
                        <MenuScroll ref={menuScrollRef}>{content}</MenuScroll>
                    </MenuColumn>
            )}
            {/* На екрані партії нижнього меню немає: вихід у меню - логотип у шапці. */}
            {screen !== "game" && <BottomNav current={screen} onNavigate={navigate} />}
            <DailyChallenge onStart={goToGame} getShareLink={getShareLink} onMenu={goToMenu} />
            <CampaignResults onStart={goToGame} onMenu={goToMenu} themes={availableThemes} />
            <SeriesResults onStart={goToGame} onMenu={goToMenu} />
            <ProfilePanels />
            {giftOpen && <DailyGift onRewardedAd={onRewardedAd} onClose={() => setGiftOpen(false)} />}
            <MatchInvite hidden={onGameScreen} />
            {tutorialOpen && onGameScreen && !inSeries && <Tutorial onDone={() => setTutorialOpen(false)} />}
            {seriesTutorial && onGameScreen && inSeries && (
                <Tutorial steps={seriesTutorial} doneKey={SERIES_TUTORIAL_KEY} onDone={() => setSeriesTutorial(null)} />
            )}
        </RewardedAdContext.Provider>
    );
};
