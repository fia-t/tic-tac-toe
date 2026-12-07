"use client";
import {
    doc,
    collection,
    getDoc,
    setDoc,
    updateDoc,
    onSnapshot,
    runTransaction,
    serverTimestamp,
    Timestamp,
    Unsubscribe,
} from "firebase/firestore";
import { signInAnonymously, signInWithCustomToken, onAuthStateChanged } from "firebase/auth";
import { getFirebaseAuth, getFirebaseDb, trackEvent } from "@game/lib/firebase";
import { CLASSIC_THEME, getActiveThemes } from "@game/lib/themes";
import { getEquippedSkinId } from "@game/lib/wallet";
import { getActiveNames, pickTwoDistinctNames } from "@game/lib/names";
import {
    OnlineGameMode,
    BOARD_SIZE,
    getOnlineGridWinner,
    isOnlineGridFull,
} from "@game/components/onlineGameLogic";
import { GameMode, currentGameSource } from "@game/lib/gameLog";
import { WIN_LENGTH } from "@game/components/onlineGameLogic";
import { EMPTY_HISTORY, EMPTY_MOLE, MOUND, MoleState, ModHistory, ModRules, STONE, createBoard, moleStep, playTurn } from "@game/components/modEngine";
import { GameModeKey, MODIFIERS_BY_MODE, Modifier, STONES_COUNT } from "@game/lib/modifiers";

// Модифікатори гри з другом - ті самі, що й проти бота, за відповідністю режимів.
export const ONLINE_MODE_KEY: Record<OnlineGameMode, GameModeKey> = { "3x3": "traditional", "5x5": "five", "9x9": "difficult" };
export const MODE_KEY_ONLINE: Record<GameModeKey, OnlineGameMode> = { traditional: "3x3", five: "5x5", difficult: "9x9" };
// "Кріт" теж: його випадковий крок робить клієнт, що ходить, у тій самій транзакції, що й хід, -
// горбки й попередження записуються в кімнату, тож обидва гравці бачать однакове поле.
export const onlineModifiers = (mode: OnlineGameMode): Modifier[] => MODIFIERS_BY_MODE[ONLINE_MODE_KEY[mode]];

// Камінь у плоскій дошці кімнати - "#" (Firestore-документ), у рушії модифікаторів - STONE.
export const ROOM_STONE = "#";
// Горбок крота в дошці кімнати - "^", у рушії - MOUND.
export const ROOM_MOUND = "^";

// Правила рушія для модифікатора кімнати (таймер - лише відлік на клієнті, правил не змінює).
export const roomRules = (modifier: Modifier | null | undefined): ModRules | null =>
    modifier === "vanish" || modifier === "gravity" || modifier === "misere" || modifier === "stones" || modifier === "mole"
        ? { vanish: modifier === "vanish", gravity: modifier === "gravity", misere: modifier === "misere" }
        : null;

// Плоска дошка кімнати <-> сітка рушія.
export const roomGrid = (board: (string | null)[], size: number) =>
    Array.from({ length: size }, (_, r) => board.slice(r * size, r * size + size).map((v) => (v === ROOM_STONE ? STONE : v === ROOM_MOUND ? MOUND : v)));

const toRoomBoard = (grid: (string | null)[][]): (string | null)[] => grid.flat().map((v) => (v === STONE ? ROOM_STONE : v === MOUND ? ROOM_MOUND : v));

// Нова дошка: з модифікатором "каміння" - кілька клітинок зайняті камінням (не центр).
const freshBoard = (mode: OnlineGameMode, modifier: Modifier | null): (string | null)[] =>
    createBoard(BOARD_SIZE[mode], modifier === "stones" ? STONES_COUNT : 0)
        .flat()
        .map((v) => (v === STONE ? ROOM_STONE : v));

// Мапа "режим кімнати" -> "рядок для gameLogs". Явна Record, а не ternary/switch без
// exhaustiveness-перевірки - TS одразу підкаже, якщо OnlineGameMode отримає нове значення,
// а цю мапу забудуть оновити (саме так 5x5 партії з другом мало не залогувались як 3x3).
const FRIEND_LOG_MODE: Record<OnlineGameMode, GameMode> = {
    "3x3": "friend-3x3",
    "9x9": "friend-9x9",
    "5x5": "friend-5x5",
};

export type PlayerSymbol = "X" | "O";
export type RoomStatus = "waiting" | "playing" | "finished";

export type RoomPlayer = {
    uid: string;
    lastSeen: Timestamp | null;
};

// Знімок вибраної для цієї кімнати теми (фон + скіни X/O) - записується один
// раз при створенні кімнати, щоб обидва гравці бачили ідентичний вигляд
// протягом усієї партії, незалежно від подальших змін у каталозі тем.
export type RoomTheme = {
    backgroundUrl: string;
    xMarkerUrl: string;
    oMarkerUrl: string;
};

// Знімок випадкових "цікавих" імен гравців - так само, як і тема, обирається
// один раз при створенні кімнати, щоб обидва гравці бачили однакові імена
// на табло рахунку протягом усієї сесії (включно з реваншами).
export type RoomNames = {
    X: string;
    O: string;
};

// Firestore не підтримує масив масивів, тож поле зберігається "плоским"
// рядком-масивом (row-major) і розгортається у 2D-сітку лише на клієнті.
export type RoomDoc = {
    roomId: string;
    gameMode: OnlineGameMode;
    board: (string | null)[];
    currentPlayer: PlayerSymbol;
    players: Partial<Record<PlayerSymbol, RoomPlayer>>;
    winner: PlayerSymbol | "draw" | null;
    status: RoomStatus;
    leftPlayer: PlayerSymbol | null;
    rematch: Record<PlayerSymbol, boolean>;
    createdAt: Timestamp | null;
    lastActivity: Timestamp | null;
    expiresAt: Timestamp | null;
    theme: RoomTheme;
    names: RoomNames;
    // Рахунок перемог по символах, накопичується протягом усіх реваншів у кімнаті
    // (нічия рахунок не змінює - так само, як і в табло vs-AI режимів).
    score: Record<PlayerSymbol, number>;
    // Рейтинговий швидкий матч (кімнату створює сервер, ходи - через /api/match/move).
    rated?: boolean;
    playerIds?: Record<PlayerSymbol, string>;
    ratingDelta?: Record<PlayerSymbol, number> | null;
    ratingsAfter?: Record<PlayerSymbol, number>;
    // До коли має сходити currentPlayer; інакше - технічна перемога суперника (/api/match/forfeit).
    turnDeadline?: Timestamp | null;
    // Хто програв за часом (якщо партія закінчилась так).
    forfeit?: PlayerSymbol;
    // Модифікатор гри з другом (як проти бота) і порядок ходів кожного - для зникаючих фішок.
    modifier?: Modifier | null;
    hist?: ModHistory;
    // Модифікатор "кріт": горбки з часом життя і клітинка, де кріт вилізе наступним ходом.
    mole?: MoleState;
    // Реванш рейтингового матчу: коли попросили (запит живе REMATCH_WAIT_MS) і хто ходив першим.
    rematchAt?: Timestamp | null;
    starter?: PlayerSymbol;
    // Номер партії в кімнаті: кожна нова (старт і реванш) - монетка "хто ходить першим" у обох
    // гравців; хто починає, вже записано в currentPlayer. Немає - стара кімната, без монетки.
    round?: number;
};

// Монетка: хто ходить першим у новій партії.
export const coinStarter = (): PlayerSymbol => (Math.random() < 0.5 ? "X" : "O");

const ROOM_ID_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // без 0/O/1/I, щоб не плутати на слух/оком
const ROOM_ID_LENGTH = 6;
const ROOM_TTL_MS = 24 * 60 * 60 * 1000;

const roomsCollection = "rooms";

const generateRoomId = (): string =>
    Array.from({ length: ROOM_ID_LENGTH }, () => ROOM_ID_ALPHABET[Math.floor(Math.random() * ROOM_ID_ALPHABET.length)]).join("");

// Перенесення входу зі старої адреси сайту (public/save-transfer.js кладе refresh token сюди):
// сервер (Cloudflare worker, /api/auth/transfer) обмінює його на custom token для того самого
// uid - рейтинг і місце в лідерборді лишаються гравцю. Лише на сайті; невдача - звичайний вхід.
const AUTH_TRANSFER_KEY = "ttt-auth-transfer";

const takeAuthTransfer = async (): Promise<string | null> => {
    if (process.env.GAME_TARGET) return null;
    let refreshToken: string | null = null;
    try {
        refreshToken = localStorage.getItem(AUTH_TRANSFER_KEY);
        if (refreshToken) localStorage.removeItem(AUTH_TRANSFER_KEY);
    } catch {
        return null;
    }
    if (!refreshToken) return null;
    try {
        const res = await fetch("/api/auth/transfer", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ refreshToken }),
        });
        if (!res.ok) return null;
        const { customToken } = (await res.json()) as { customToken?: string };
        if (!customToken) return null;
        return (await signInWithCustomToken(getFirebaseAuth(), customToken)).user.uid;
    } catch {
        return null;
    }
};

const waitForAuthUser = (): Promise<string> => {
    const auth = getFirebaseAuth();
    return new Promise((resolve, reject) => {
        const unsubscribe = onAuthStateChanged(
            auth,
            (user) => {
                unsubscribe();
                if (user) {
                    resolve(user.uid);
                    return;
                }
                signInAnonymously(auth)
                    .then((credential) => resolve(credential.user.uid))
                    .catch(reject);
            },
            reject
        );
    });
};

let pendingUser: Promise<string> | null = null;

export const ensureAnonymousUser = (): Promise<string> => {
    const auth = getFirebaseAuth();
    if (auth.currentUser && !pendingUser) return Promise.resolve(auth.currentUser.uid);
    // Один вхід на всіх, хто питає одночасно (присутність, лідерборд, матч).
    pendingUser ??= (async () => (await takeAuthTransfer()) ?? (await waitForAuthUser()))().finally(() => {
        pendingUser = null;
    });
    return pendingUser;
};

const expiresAtTimestamp = () => Timestamp.fromMillis(Date.now() + ROOM_TTL_MS);

// Вбудовані скіни мають відносні шляхи ("./images/..." у білді для порталу) - у кімнату
// пишемо абсолютні, бо суперник може відкрити її з іншої сторінки чи домену.
const absoluteUrl = (url: string): string => {
    try {
        return new URL(url, window.location.href).href;
    } catch {
        return url;
    }
};

export const createRoom = async (gameMode: OnlineGameMode, modifier: Modifier | null = null): Promise<{ roomId: string; symbol: PlayerSymbol }> => {
    // Модифікатор, що не пасує режиму, не зберігаємо.
    const roomModifier = modifier && onlineModifiers(gameMode).includes(modifier) ? modifier : null;
    const uid = await ensureAnonymousUser();
    const db = getFirebaseDb();

    // Тема обирається один раз тут і записується знімком у кімнату (не
    // themeId), щоб гра лишалась однаковою для обох гравців, навіть якщо
    // адмін пізніше змінить/вимкне цю тему в каталозі.
    const activeThemes = await getActiveThemes();
    // Скін творця кімнати (з магазину) - обидва гравці бачать його.
    const equippedId = getEquippedSkinId();
    const theme = activeThemes.find((item) => item.id === equippedId) ?? CLASSIC_THEME;

    // Так само - два різні "цікаві" імена обираються один раз і фіксуються
    // знімком у кімнаті.
    const activeNames = await getActiveNames();
    const [nameX, nameO] = pickTwoDistinctNames(activeNames);

    for (let attempt = 0; attempt < 5; attempt++) {
        const roomId = generateRoomId();
        const ref = doc(db, roomsCollection, roomId);
        const existing = await getDoc(ref);
        if (existing.exists()) continue;

        await setDoc(ref, {
            roomId,
            gameMode,
            board: freshBoard(gameMode, roomModifier),
            modifier: roomModifier,
            hist: EMPTY_HISTORY,
            mole: EMPTY_MOLE,
            currentPlayer: "X",
            players: { X: { uid, lastSeen: Timestamp.now() } },
            winner: null,
            status: "waiting",
            leftPlayer: null,
            rematch: { X: false, O: false },
            createdAt: serverTimestamp(),
            lastActivity: serverTimestamp(),
            expiresAt: expiresAtTimestamp(),
            theme: {
                backgroundUrl: absoluteUrl(theme.backgroundUrl),
                xMarkerUrl: absoluteUrl(theme.xMarkerUrl),
                oMarkerUrl: absoluteUrl(theme.oMarkerUrl),
            },
            names: { X: nameX, O: nameO },
            score: { X: 0, O: 0 },
        });
        trackEvent("online_room_created", { gameMode, modifier: roomModifier ?? "none" });
        return { roomId, symbol: "X" };
    }

    throw new Error("Не вдалося створити кімнату, спробуйте ще раз.");
};

export class RoomNotFoundError extends Error {}
export class RoomFullError extends Error {}

export const joinRoom = async (
    roomId: string
): Promise<{ symbol: PlayerSymbol; gameMode: OnlineGameMode }> => {
    const uid = await ensureAnonymousUser();
    const db = getFirebaseDb();
    const ref = doc(db, roomsCollection, roomId.toUpperCase());

    return runTransaction(db, async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists()) throw new RoomNotFoundError("Кімнату не знайдено.");

        const room = snap.data() as RoomDoc;

        // Повернення гравця, що вже мав місце в кімнаті (оновив сторінку,
        // перепідключився після втрати мережі) - скидаємо позначку "покинув гру"
        // і оновлюємо heartbeat, а не лише мовчки повертаємо символ.
        const existingSymbol: PlayerSymbol | null =
            room.players.X?.uid === uid ? "X" : room.players.O?.uid === uid ? "O" : null;

        if (existingSymbol) {
            tx.update(ref, {
                [`players.${existingSymbol}.lastSeen`]: Timestamp.now(),
                leftPlayer: room.leftPlayer === existingSymbol ? null : room.leftPlayer,
                lastActivity: serverTimestamp(),
                expiresAt: expiresAtTimestamp(),
            });
            return { symbol: existingSymbol, gameMode: room.gameMode };
        }

        let symbol: PlayerSymbol;
        if (!room.players.X) symbol = "X";
        else if (!room.players.O) symbol = "O";
        else throw new RoomFullError("Кімната вже заповнена.");

        const nextStatus: RoomStatus = room.players.X && symbol === "O" ? "playing" : room.status;
        // Партія починається - монетка вирішує, хто ходить першим.
        const starting = nextStatus === "playing" && room.status !== "playing";
        const starter = coinStarter();

        tx.update(ref, {
            [`players.${symbol}`]: { uid, lastSeen: Timestamp.now() },
            ...(starting ? { currentPlayer: starter, starter, round: (room.round ?? 0) + 1 } : {}),
            status: nextStatus,
            leftPlayer: null,
            lastActivity: serverTimestamp(),
            expiresAt: expiresAtTimestamp(),
        });

        if (symbol === "O") trackEvent("online_room_joined", { gameMode: room.gameMode });

        return { symbol, gameMode: room.gameMode };
    });
};

export const subscribeRoom = (roomId: string, callback: (room: RoomDoc | null) => void): Unsubscribe => {
    const db = getFirebaseDb();
    const ref = doc(db, roomsCollection, roomId.toUpperCase());
    return onSnapshot(ref, (snap) => callback(snap.exists() ? (snap.data() as RoomDoc) : null));
};

export const makeMove = async (
    roomId: string,
    cellIndex: number,
    symbol: PlayerSymbol,
    uid: string
): Promise<void> => {
    const db = getFirebaseDb();
    const ref = doc(db, roomsCollection, roomId.toUpperCase());

    await runTransaction(db, async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists()) return;
        const room = snap.data() as RoomDoc;

        if (room.status !== "playing") return;
        if (room.currentPlayer !== symbol) return;
        if (room.players[symbol]?.uid !== uid) return;

        const size = BOARD_SIZE[room.gameMode];
        let nextBoard: (string | null)[];
        let nextHist: ModHistory | undefined;
        let nextMole: MoleState | undefined;
        let winner: RoomDoc["winner"] = null;
        let status: RoomStatus = "playing";

        const rules = roomRules(room.modifier);
        if (rules) {
            // Партія з модифікатором правил - хід через той самий рушій, що й проти бота
            // (з гравітацією натискання будь-якої клітинки стовпця кидає фішку вниз).
            const turn = playTurn(roomGrid(room.board, size), room.hist ?? EMPTY_HISTORY, rules, WIN_LENGTH[room.gameMode], { player: "X", ai: "O" }, symbol, { index: cellIndex });
            if (!turn) return;
            let grid = turn.grid;
            // Кріт: крок після справжнього ходу (як проти бота), якщо партія не скінчилась.
            if (room.modifier === "mole" && !turn.outcome) {
                const step = moleStep(grid, room.mole ?? EMPTY_MOLE, WIN_LENGTH[room.gameMode], { player: "X", ai: "O" });
                grid = step.grid;
                nextMole = step.mole;
            }
            nextBoard = toRoomBoard(grid);
            nextHist = turn.hist;
            if (turn.outcome) {
                winner = turn.outcome.winner === "draw" ? "draw" : turn.outcome.winner;
                status = "finished";
            } else if (nextMole && !grid.flat().some((v) => v === null)) {
                // Горбки зайняли останні вільні клітинки - нічия.
                winner = "draw";
                status = "finished";
            }
        } else {
            if (room.board[cellIndex] !== null) return;
            nextBoard = room.board.slice();
            nextBoard[cellIndex] = symbol;
            const grid = Array.from({ length: size }, (_, row) => nextBoard.slice(row * size, row * size + size));
            const winningSymbol = getOnlineGridWinner(grid, room.gameMode);
            if (winningSymbol) {
                winner = winningSymbol as PlayerSymbol;
                status = "finished";
            } else if (isOnlineGridFull(grid)) {
                winner = "draw";
                status = "finished";
            }
        }

        const scoreUpdate =
            winner && winner !== "draw"
                ? { [`score.${winner}`]: (room.score?.[winner] ?? 0) + 1 }
                : {};

        tx.update(ref, {
            board: nextBoard,
            currentPlayer: symbol === "X" ? "O" : "X",
            winner,
            status,
            lastActivity: serverTimestamp(),
            expiresAt: expiresAtTimestamp(),
            ...(nextHist ? { hist: nextHist } : {}),
            ...(nextMole ? { mole: nextMole } : {}),
            ...scoreUpdate,
        });

        // Один запис на партію в gameLogs (для адмінського дашборду) - пишеться
        // в тій самій транзакції, що й визначає завершення гри, тож дублікатів
        // від двох клієнтів одночасно не буває.
        if (status === "finished") {
            const outcome = winner === "draw" ? "draw" : winner === "X" ? "x_win" : "o_win";
            const mode = FRIEND_LOG_MODE[room.gameMode];
            tx.set(doc(collection(db, "gameLogs")), {
                mode,
                outcome,
                source: currentGameSource(),
                createdAt: serverTimestamp(),
            });
        }
    });
};

export const requestRematch = async (roomId: string, symbol: PlayerSymbol): Promise<void> => {
    const db = getFirebaseDb();
    const ref = doc(db, roomsCollection, roomId.toUpperCase());

    await runTransaction(db, async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists()) return;
        const room = snap.data() as RoomDoc;

        const rematch = { ...room.rematch, [symbol]: true };

        if (rematch.X && rematch.O) {
            const starter = coinStarter();
            tx.update(ref, {
                board: freshBoard(room.gameMode, room.modifier ?? null),
                hist: EMPTY_HISTORY,
                mole: EMPTY_MOLE,
                currentPlayer: starter,
                starter,
                round: (room.round ?? 0) + 1,
                winner: null,
                status: "playing",
                leftPlayer: null,
                rematch: { X: false, O: false },
                lastActivity: serverTimestamp(),
                expiresAt: expiresAtTimestamp(),
            });
            trackEvent("online_rematch_started", { gameMode: room.gameMode });
        } else {
            tx.update(ref, { rematch, lastActivity: serverTimestamp(), expiresAt: expiresAtTimestamp() });
            trackEvent("online_rematch_requested", { gameMode: room.gameMode });
        }
    });
};

// Чи можна зараз міняти поле й модифікатор кімнати: лише гра з другом і лише поза партією -
// поки чекаємо друга, до першого ходу (монетка) або після кінця. Посеред партії - ніхто.
export const canChangeRoomSetup = (room: RoomDoc): boolean =>
    !room.rated && (room.status !== "playing" || !room.board.some((cell) => cell === "X" || cell === "O"));

// Зміна поля / модифікатора будь-ким із гравців - у обох оновлюється "наживо" (підписка на кімнату).
// Чекаємо друга - лише нові налаштування; обидва тут - одразу нова партія з монеткою. Рахунок лишається.
export const changeRoomSetup = async (roomId: string, gameMode: OnlineGameMode, modifier: Modifier | null): Promise<void> => {
    const roomModifier = modifier && onlineModifiers(gameMode).includes(modifier) ? modifier : null;
    const db = getFirebaseDb();
    const ref = doc(db, roomsCollection, roomId.toUpperCase());

    await runTransaction(db, async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists()) return;
        const room = snap.data() as RoomDoc;
        // Поки думали - друг уже зробив хід: партію не обриваємо.
        if (!canChangeRoomSetup(room)) return;
        if (room.gameMode === gameMode && (room.modifier ?? null) === roomModifier) return;

        const base = {
            gameMode,
            modifier: roomModifier,
            board: freshBoard(gameMode, roomModifier),
            hist: EMPTY_HISTORY,
            mole: EMPTY_MOLE,
            winner: null,
            rematch: { X: false, O: false },
            lastActivity: serverTimestamp(),
            expiresAt: expiresAtTimestamp(),
        };
        if (room.players.X && room.players.O) {
            const starter = coinStarter();
            tx.update(ref, { ...base, status: "playing", currentPlayer: starter, starter, round: (room.round ?? 0) + 1 });
        } else {
            tx.update(ref, base);
        }
    });
    trackEvent("online_setup_changed", { gameMode, modifier: roomModifier ?? "none" });
};

export const sendHeartbeat = async (roomId: string, symbol: PlayerSymbol): Promise<void> => {
    try {
        const db = getFirebaseDb();
        const ref = doc(db, roomsCollection, roomId.toUpperCase());
        await updateDoc(ref, {
            [`players.${symbol}.lastSeen`]: Timestamp.now(),
            lastActivity: serverTimestamp(),
            expiresAt: expiresAtTimestamp(),
        });
    } catch {
        // Кімнату могли вже видалити (TTL) - тиха відмова, UI сам покаже "кімнату не знайдено".
    }
};

export const leaveRoom = async (roomId: string, symbol: PlayerSymbol): Promise<void> => {
    try {
        const db = getFirebaseDb();
        const ref = doc(db, roomsCollection, roomId.toUpperCase());
        await updateDoc(ref, { leftPlayer: symbol, lastActivity: serverTimestamp() });
    } catch {
        // Best-effort сигнал - якщо не вдалось, інший гравець все одно побачить
        // відсутність через таймаут heartbeat.
    }
};

// Скільки часу без heartbeat вважати "гравець відключився": трохи більше
// за подвійний інтервал відправки (див. HEARTBEAT_INTERVAL_MS в OnlineBoard).
export const PRESENCE_TIMEOUT_MS = 20000;
