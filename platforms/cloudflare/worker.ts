// Хрестики-нулики на Cloudflare Workers зі статикою (scripts/build-cloudflare.cjs → dist/cloudflare/assets).
// Сайт - статичний експорт Next (CF_EXPORT=1); тут лише те, що на Vercel робили серверні маршрути:
//
//   /api/match/{queue,move,forfeit,rematch}  рейтингові матчі (app/api/match/* на Vercel) - Firestore REST
//   /api/admin/game-build                    кнопка «Зібрати гру» в адмінці → GitHub Actions
//   /api/auth/transfer                       перенесення входу гравця зі старої адреси (той самий uid -
//                                            рейтинг і лідерборд не губляться), див. public/save-transfer.js
//   /game/*                                  «Відкрити гру» в адмінці: останній білд із Firebase Storage
//   /play/<КОД>                              кімната «Гри з другом» - сторінка /play/_ (код читає клієнт)
//
// Секрети (npx wrangler secret put … --config platforms/cloudflare/wrangler.jsonc):
//   FIREBASE_SERVICE_ACCOUNT  JSON ключа service account
//   GITHUB_BUILD_TOKEN        fine-grained PAT з "Actions: Read and write" до репо гри
// Публічні значення - vars у wrangler.jsonc.

import { Firestore, SERVER_TIME, DELETE_FIELD, Ts, signJwt, type Data, type DocSnap, type ServiceAccount, type Transaction } from "./firestore";
import { RATED_FIRST_TURN_MS, RATED_GRACE_MS, RATED_TURN_MS, REMATCH_WAIT_MS, START_RATING, matchWindow, ratingDelta } from "../../game/src/lib/rating";
import { BOARD_SIZE, getOnlineGridWinner, isOnlineGridFull, type OnlineGameMode } from "../../game/src/components/onlineGameLogic";

type Fetcher = { fetch: (request: Request | string | URL) => Promise<Response> };

type Env = {
    ASSETS: Fetcher;
    SITE_URL: string;
    FIREBASE_PROJECT_ID: string;
    FIREBASE_API_KEY: string;
    FIRESTORE_DATABASE_ID?: string;
    FIREBASE_STORAGE_BUCKET: string;
    GITHUB_BUILD_REPO?: string;
    GITHUB_BUILD_REF?: string;
    QS_PUBLIC_KEY_URL?: string;
    MATCH_ALLOWED_ORIGINS?: string;
    FIREBASE_SERVICE_ACCOUNT?: string;
    GITHUB_BUILD_TOKEN?: string;
};

class ConfigError extends Error {}

// --- CORS (як app/lib/server/matchServer.ts) ---

const ALLOWED_ORIGINS: RegExp[] = [
    /^https:\/\/([a-z0-9-]+\.)*anytimegames\.net$/,
    /^https:\/\/([a-z0-9-]+\.)*quartsoft\.com$/,
    /^https:\/\/tic-tac-toe[a-z0-9-]*\.vercel\.app$/,
    /^https:\/\/([a-z0-9-]+\.)*(crazygames\.com|poki\.com|poki-gdn\.com|itch\.zone|itch\.io|playgama\.com|playgama\.net)$/,
    /^http:\/\/localhost(:\d+)?$/,
];

const corsHeaders = (request: Request, env: Env): Record<string, string> => {
    const origin = request.headers.get("origin");
    if (!origin) return {};
    const extra = (env.MATCH_ALLOWED_ORIGINS ?? "").split(",").map((item) => item.trim()).filter(Boolean);
    const allowed = origin === env.SITE_URL.replace(/\/$/, "") || extra.includes(origin) || ALLOWED_ORIGINS.some((pattern) => pattern.test(origin));
    if (!allowed) return {};
    return {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Methods": "POST, DELETE, OPTIONS",
        "Access-Control-Allow-Headers": "authorization, content-type",
        "Access-Control-Max-Age": "600",
        Vary: "Origin",
    };
};

const json = (request: Request, env: Env, body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders(request, env) } });

// --- base64url ---

const fromB64url = (text: string): Uint8Array => {
    let b64 = text.replace(/-/g, "+").replace(/_/g, "/");
    while (b64.length % 4) b64 += "=";
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
};
const decodeJson = <T>(part: string): T => JSON.parse(new TextDecoder().decode(fromB64url(part))) as T;

// --- ID token Firebase Auth: RS256, ключі securetoken (JWK), кешуються ---

type IdClaims = { sub?: string; aud?: string; iss?: string; exp?: number; iat?: number; admin?: unknown };

let jwkCache: { keys: Map<string, CryptoKey>; until: number } | null = null;

const securetokenKeys = async (force = false): Promise<Map<string, CryptoKey>> => {
    if (!force && jwkCache && jwkCache.until > Date.now()) return jwkCache.keys;
    const res = await fetch("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com");
    const { keys = [] } = (await res.json()) as { keys?: (JsonWebKey & { kid: string })[] };
    const map = new Map<string, CryptoKey>();
    for (const jwk of keys) {
        map.set(jwk.kid, await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]));
    }
    const maxAge = Number(/max-age=(\d+)/.exec(res.headers.get("cache-control") ?? "")?.[1] ?? 3600);
    jwkCache = { keys: map, until: Date.now() + Math.min(maxAge, 6 * 3600) * 1000 };
    return map;
};

const verifyIdToken = async (env: Env, token: string): Promise<IdClaims | null> => {
    const [head, body, sig] = token.split(".");
    if (!head || !body || !sig) return null;
    try {
        const header = decodeJson<{ alg?: string; kid?: string }>(head);
        const claims = decodeJson<IdClaims>(body);
        const now = Date.now() / 1000;
        if (header.alg !== "RS256" || !header.kid) return null;
        if (claims.aud !== env.FIREBASE_PROJECT_ID || claims.iss !== `https://securetoken.google.com/${env.FIREBASE_PROJECT_ID}`) return null;
        if (!claims.sub || typeof claims.exp !== "number" || claims.exp < now || (claims.iat ?? 0) > now + 300) return null;
        let key = (await securetokenKeys()).get(header.kid);
        if (!key) key = (await securetokenKeys(true)).get(header.kid);
        if (!key) return null;
        const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, fromB64url(sig), new TextEncoder().encode(`${head}.${body}`));
        return ok ? claims : null;
    } catch {
        return null;
    }
};

const bearer = (request: Request) => request.headers.get("authorization")?.match(/^Bearer (.+)$/)?.[1] ?? null;

const requireUid = async (request: Request, env: Env): Promise<string | null> => {
    const token = bearer(request);
    return token ? ((await verifyIdToken(env, token))?.sub ?? null) : null;
};

// --- токен гравця QS Play (RS256, publicKey.json порталу) ---

let portalKey: { key: CryptoKey; at: number } | null = null;

const fetchPortalKey = async (env: Env, force: boolean): Promise<CryptoKey | null> => {
    if (!force && portalKey && Date.now() - portalKey.at < 3_600_000) return portalKey.key;
    try {
        const res = await fetch(env.QS_PUBLIC_KEY_URL || "https://play.quartsoft.com/publicKey.json");
        const { publicKey } = (await res.json()) as { publicKey?: string };
        if (!publicKey) return null;
        const der = fromB64url(publicKey.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "").replace(/\+/g, "-").replace(/\//g, "_"));
        const key = await crypto.subtle.importKey("spki", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
        portalKey = { key, at: Date.now() };
        return key;
    } catch {
        return null;
    }
};

const verifyPortalToken = async (env: Env, token: unknown): Promise<string | null> => {
    if (typeof token !== "string") return null;
    const [head, body, sig] = token.split(".");
    if (!head || !body || !sig) return null;
    try {
        const header = decodeJson<{ alg?: string }>(head);
        const claims = decodeJson<{ qsid?: unknown; exp?: unknown }>(body);
        if (header.alg !== "RS256" || typeof claims.qsid !== "string" || typeof claims.exp !== "number" || claims.exp * 1000 < Date.now()) return null;
        for (const force of [false, true]) {
            const key = await fetchPortalKey(env, force);
            if (key && (await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, fromB64url(sig), new TextEncoder().encode(`${head}.${body}`)))) return claims.qsid;
        }
        return null;
    } catch {
        return null;
    }
};

// --- Firestore ---

let serviceAccount: ServiceAccount | null = null;

const account = (env: Env): ServiceAccount => {
    if (serviceAccount) return serviceAccount;
    if (!env.FIREBASE_SERVICE_ACCOUNT) throw new ConfigError("FIREBASE_SERVICE_ACCOUNT is not set");
    serviceAccount = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT) as ServiceAccount;
    return serviceAccount;
};

const firestore = (env: Env) => new Firestore(account(env), env.FIREBASE_PROJECT_ID, env.FIRESTORE_DATABASE_ID || "(default)");

const AUTO_ID = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const autoId = () => Array.from(crypto.getRandomValues(new Uint8Array(20)), (byte) => AUTO_ID[byte % AUTO_ID.length]).join("");

const ROOM_ID_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const generateRoomId = () => Array.from({ length: 6 }, () => ROOM_ID_ALPHABET[Math.floor(Math.random() * ROOM_ID_ALPHABET.length)]).join("");

const ROOM_TTL_MS = 24 * 60 * 60 * 1000;

type Side = "X" | "O";

const num = (snap: DocSnap, field: string): number | undefined => (typeof snap.data[field] === "number" ? (snap.data[field] as number) : undefined);
const millis = (value: unknown): number | undefined => (value instanceof Ts ? value.toMillis() : undefined);

// --- рейтингове завершення (app/lib/server/ratedFinish.ts) ---

type RatedRoom = {
    rated?: boolean;
    status: string;
    currentPlayer: Side;
    players: Partial<Record<Side, { uid: string }>>;
    playerIds: Record<Side, string>;
    names: Record<Side, string>;
    score?: Record<Side, number>;
    turnDeadline?: Ts | null;
};

const finishRated = async (tx: Transaction, room: RatedRoom, winner: Side | "draw"): Promise<Data> => {
    const paths = { X: `ratings/${room.playerIds.X}`, O: `ratings/${room.playerIds.O}` };
    const [xSnap, oSnap] = await Promise.all([tx.get(paths.X), tx.get(paths.O)]);
    const current = { X: num(xSnap, "rating") ?? START_RATING, O: num(oSnap, "rating") ?? START_RATING };
    const scoreX: 0 | 0.5 | 1 = winner === "draw" ? 0.5 : winner === "X" ? 1 : 0;
    const delta = {
        X: ratingDelta(current.X, current.O, scoreX),
        O: ratingDelta(current.O, current.X, (1 - scoreX) as 0 | 0.5 | 1),
    };
    for (const side of ["X", "O"] as const) {
        const prev = side === "X" ? xSnap : oSnap;
        const result = winner === "draw" ? "draws" : winner === side ? "wins" : "losses";
        tx.set(paths[side], {
            playerId: room.playerIds[side],
            name: room.names[side],
            rating: current[side] + delta[side],
            games: (num(prev, "games") ?? 0) + 1,
            wins: (num(prev, "wins") ?? 0) + (result === "wins" ? 1 : 0),
            draws: (num(prev, "draws") ?? 0) + (result === "draws" ? 1 : 0),
            losses: (num(prev, "losses") ?? 0) + (result === "losses" ? 1 : 0),
            updatedAt: SERVER_TIME,
        });
    }
    tx.set(`gameLogs/${autoId()}`, {
        mode: "friend-3x3",
        outcome: winner === "draw" ? "draw" : winner === "X" ? "x_win" : "o_win",
        createdAt: SERVER_TIME,
    });
    const update: Data = {
        winner,
        status: "finished",
        turnDeadline: null,
        ratingDelta: delta,
        ratingsAfter: { X: current.X + delta.X, O: current.O + delta.O },
    };
    if (winner !== "draw") update[`score.${winner}`] = (room.score?.[winner] ?? 0) + 1;
    return update;
};

// --- /api/match/queue ---

const QUEUE_STALE_MS = 25_000;
const MODE = "3x3";

const cleanName = (value: unknown): string => (typeof value === "string" && value.trim() ? value.trim().slice(0, 40) : "Player");

type Result = { status: number } & Record<string, unknown>;

const reply = (request: Request, env: Env, result: Result) => {
    const { status, ...rest } = result;
    return json(request, env, rest, status);
};

const readBody = async (request: Request): Promise<Record<string, unknown>> => ((await request.json().catch(() => ({}))) ?? {}) as Record<string, unknown>;

const queuePost = async (request: Request, env: Env, uid: string) => {
    const body = await readBody(request);
    const qsid = await verifyPortalToken(env, body.qsToken);
    const playerId = qsid ? `qs_${qsid}` : `anon_${uid}`;
    const name = cleanName(body.name);
    const db = firestore(env);
    const ratingSnap = await db.get(`ratings/${playerId}`);
    const rating = num(ratingSnap, "rating") ?? START_RATING;
    const games = num(ratingSnap, "games") ?? 0;
    const myPath = `matchQueue/${uid}`;
    const site = env.SITE_URL.replace(/\/$/, "");

    const result = await db.runTransaction(async (tx) => {
        const mine = await tx.get(myPath);
        const now = Ts.now();
        const heartbeat = millis(mine.data.heartbeatAt);
        if (mine.exists && mine.data.status === "matched" && heartbeat !== undefined && now.toMillis() - heartbeat < 60_000) {
            return { status: "matched", roomId: mine.data.roomId as string };
        }

        const candidates = await tx.query({
            collection: "matchQueue",
            where: [
                ["mode", MODE],
                ["status", "waiting"],
            ],
            orderBy: "createdAt",
            limit: 20,
        });
        const opponent = candidates.find(({ data }) => {
            if (data.uid === uid || data.playerId === playerId) return false;
            const beat = millis(data.heartbeatAt);
            const created = millis(data.createdAt);
            if (beat === undefined || created === undefined || now.toMillis() - beat > QUEUE_STALE_MS) return false;
            return Math.abs(Number(data.rating) - rating) <= matchWindow(now.toMillis() - created);
        });

        if (!opponent) {
            tx.set(myPath, {
                uid,
                playerId,
                name,
                rating,
                mode: MODE,
                status: "waiting",
                roomId: null,
                createdAt: mine.exists && mine.data.status === "waiting" && mine.data.createdAt instanceof Ts ? mine.data.createdAt : now,
                heartbeatAt: now,
            });
            return { status: "waiting" };
        }

        const starter: Side = Math.random() < 0.5 ? "X" : "O";
        let roomId = generateRoomId();
        for (let attempt = 0; attempt < 3 && (await tx.get(`rooms/${roomId}`)).exists; attempt++) roomId = generateRoomId();
        const other = opponent.data as { uid: string; name: string; playerId: string; rating: number };
        tx.set(`rooms/${roomId}`, {
            roomId,
            gameMode: MODE,
            board: Array(9).fill(null),
            currentPlayer: starter,
            starter,
            round: 1,
            players: { X: { uid: other.uid, lastSeen: now }, O: { uid, lastSeen: now } },
            winner: null,
            status: "playing",
            leftPlayer: null,
            rematch: { X: false, O: false },
            createdAt: SERVER_TIME,
            lastActivity: SERVER_TIME,
            expiresAt: Ts.fromMillis(now.toMillis() + ROOM_TTL_MS),
            theme: {
                backgroundUrl: `${site}/images/themes/classic-board.svg`,
                xMarkerUrl: `${site}/images/themes/classic-x.svg`,
                oMarkerUrl: `${site}/images/themes/classic-o.svg`,
            },
            names: { X: other.name, O: name },
            score: { X: 0, O: 0 },
            rated: true,
            playerIds: { X: other.playerId, O: playerId },
            ratings: { X: other.rating, O: rating },
            ratingDelta: null,
            turnDeadline: Ts.fromMillis(now.toMillis() + RATED_FIRST_TURN_MS),
        });
        tx.update(opponent.path, { status: "matched", roomId });
        tx.set(myPath, { uid, playerId, name, rating, mode: MODE, status: "matched", roomId, createdAt: now, heartbeatAt: now });
        return { status: "matched", roomId };
    });

    return json(request, env, { ...result, rating, playerId, games });
};

// --- /api/match/move ---

const roomIdOf = (body: Record<string, unknown>) => (typeof body.roomId === "string" ? body.roomId.toUpperCase() : "");

const matchMove = async (request: Request, env: Env, uid: string) => {
    const body = await readBody(request);
    const roomId = roomIdOf(body);
    const index = typeof body.index === "number" ? body.index : -1;
    if (!/^[A-Z0-9]{6}$/.test(roomId) || !Number.isInteger(index)) return json(request, env, { error: "bad_request" }, 400);
    const db = firestore(env);
    const path = `rooms/${roomId}`;

    const result = await db.runTransaction<Result>(async (tx) => {
        const snap = await tx.get(path);
        if (!snap.exists) return { error: "not_found", status: 404 };
        const room = snap.data as unknown as RatedRoom & { gameMode: OnlineGameMode; board: (Side | null)[] };
        if (!room.rated) return { error: "not_rated", status: 400 };
        const symbol: Side | null = room.players.X?.uid === uid ? "X" : room.players.O?.uid === uid ? "O" : null;
        if (!symbol) return { error: "not_a_player", status: 403 };
        if (room.status !== "playing" || room.currentPlayer !== symbol) return { error: "not_your_turn", status: 409 };
        const deadline = millis(room.turnDeadline);
        if (deadline !== undefined && Date.now() > deadline + RATED_GRACE_MS) return { error: "time_out", status: 409 };
        const size = BOARD_SIZE[room.gameMode];
        if (index < 0 || index >= size * size || room.board[index] !== null) return { error: "illegal_move", status: 409 };

        const board = room.board.slice();
        board[index] = symbol;
        const grid = Array.from({ length: size }, (_, row) => board.slice(row * size, row * size + size));
        const lineOwner = getOnlineGridWinner(grid, room.gameMode) as Side | null;
        const winner: Side | "draw" | null = lineOwner ?? (isOnlineGridFull(grid) ? "draw" : null);

        const update: Data = {
            board,
            currentPlayer: symbol === "X" ? "O" : "X",
            winner,
            status: winner ? "finished" : "playing",
            lastActivity: SERVER_TIME,
            expiresAt: Ts.fromMillis(Date.now() + ROOM_TTL_MS),
        };
        if (winner) Object.assign(update, await finishRated(tx, room, winner));
        else update.turnDeadline = Ts.fromMillis(Date.now() + RATED_TURN_MS);
        tx.update(path, update);
        return { ok: true, status: 200 };
    });
    return reply(request, env, result);
};

// --- /api/match/forfeit ---

const matchForfeit = async (request: Request, env: Env, uid: string) => {
    const roomId = roomIdOf(await readBody(request));
    if (!/^[A-Z0-9]{6}$/.test(roomId)) return json(request, env, { error: "bad_request" }, 400);
    const db = firestore(env);
    const path = `rooms/${roomId}`;

    const result = await db.runTransaction<Result>(async (tx) => {
        const snap = await tx.get(path);
        if (!snap.exists) return { error: "not_found", status: 404 };
        const room = snap.data as unknown as RatedRoom;
        if (!room.rated) return { error: "not_rated", status: 400 };
        if (room.players.X?.uid !== uid && room.players.O?.uid !== uid) return { error: "not_a_player", status: 403 };
        if (room.status !== "playing") return { ok: true, status: 200 };
        const deadline = millis(room.turnDeadline);
        if (deadline === undefined) return { error: "no_deadline", status: 409 };
        const left = deadline + RATED_GRACE_MS - Date.now();
        if (left > 0) return { error: "too_early", retryInMs: left, status: 409 };

        const winner: Side = room.currentPlayer === "X" ? "O" : "X";
        const update = await finishRated(tx, room, winner);
        tx.update(path, { ...update, forfeit: room.currentPlayer, lastActivity: SERVER_TIME });
        return { ok: true, status: 200 };
    });
    return reply(request, env, result);
};

// --- /api/match/rematch ---

const matchRematch = async (request: Request, env: Env, uid: string) => {
    const roomId = roomIdOf(await readBody(request));
    if (!/^[A-Z0-9]{6}$/.test(roomId)) return json(request, env, { error: "bad_request" }, 400);
    const db = firestore(env);
    const path = `rooms/${roomId}`;

    const result = await db.runTransaction<Result>(async (tx) => {
        const snap = await tx.get(path);
        if (!snap.exists) return { error: "not_found", status: 404 };
        const room = snap.data as unknown as RatedRoom & {
            gameMode: OnlineGameMode;
            rematch?: Record<Side, boolean>;
            rematchAt?: Ts | null;
            leftPlayer?: Side | null;
            round?: number;
        };
        if (!room.rated) return { error: "not_rated", status: 400 };
        const symbol: Side | null = room.players.X?.uid === uid ? "X" : room.players.O?.uid === uid ? "O" : null;
        if (!symbol) return { error: "not_a_player", status: 403 };
        if (room.status !== "finished") return { error: "not_finished", status: 409 };
        const other: Side = symbol === "X" ? "O" : "X";
        if (room.leftPlayer === other) return { error: "opponent_left", status: 409 };

        const now = Ts.now();
        const prev = room.rematch ?? { X: false, O: false };
        const askedAt = millis(room.rematchAt);
        const fresh = askedAt !== undefined && now.toMillis() - askedAt < REMATCH_WAIT_MS;
        if (!(prev[other] && fresh)) {
            tx.update(path, {
                rematch: { [symbol]: true, [other]: false },
                rematchAt: now,
                lastActivity: SERVER_TIME,
                expiresAt: Ts.fromMillis(now.toMillis() + ROOM_TTL_MS),
            });
            return { ok: true, started: false, status: 200 };
        }

        const starter: Side = Math.random() < 0.5 ? "X" : "O";
        const size = BOARD_SIZE[room.gameMode];
        tx.update(path, {
            board: Array(size * size).fill(null),
            currentPlayer: starter,
            starter,
            round: (room.round ?? 1) + 1,
            winner: null,
            status: "playing",
            rematch: { X: false, O: false },
            rematchAt: null,
            ratingDelta: null,
            forfeit: DELETE_FIELD,
            turnDeadline: Ts.fromMillis(now.toMillis() + RATED_FIRST_TURN_MS),
            lastActivity: SERVER_TIME,
            expiresAt: Ts.fromMillis(now.toMillis() + ROOM_TTL_MS),
        });
        return { ok: true, started: true, status: 200 };
    });
    return reply(request, env, result);
};

// --- /api/admin/game-build ---

const BUILD_TARGETS = ["portal", "crazygames", "playgama"];

const gameBuild = async (request: Request, env: Env) => {
    const fail = (status: number, error: string) => json(request, env, { error }, status);
    const token = bearer(request);
    if (!token) return fail(401, "Немає токена авторизації.");
    const claims = await verifyIdToken(env, token);
    if (!claims) return fail(401, "Недійсний токен авторизації.");
    if (claims.admin !== true) return fail(403, "Немає прав адміністратора.");

    const body = await readBody(request);
    const buildId = typeof body.buildId === "string" ? body.buildId : "";
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(buildId)) return fail(400, "Некоректний buildId.");
    const target = body.target === undefined ? "portal" : String(body.target);
    if (!BUILD_TARGETS.includes(target)) return fail(400, "Некоректна ціль білду.");
    if (!env.GITHUB_BUILD_TOKEN) return fail(500, "На сервері не задано GITHUB_BUILD_TOKEN.");

    const repo = env.GITHUB_BUILD_REPO || "fia-t/tic-tac-toe";
    const res = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/build-game.yml/dispatches`, {
        method: "POST",
        headers: {
            Accept: "application/vnd.github+json",
            Authorization: `Bearer ${env.GITHUB_BUILD_TOKEN}`,
            "X-GitHub-Api-Version": "2022-11-28",
            "Content-Type": "application/json",
            "User-Agent": "tictactoe-worker",
        },
        body: JSON.stringify({ ref: env.GITHUB_BUILD_REF || "main", inputs: { build_id: buildId, target } }),
    });
    if (!res.ok) {
        console.error("[game-build] workflow dispatch failed", res.status, await res.text().catch(() => ""));
        return fail(502, `GitHub не прийняв запуск збірки (HTTP ${res.status}).`);
    }
    return json(request, env, { ok: true });
};

// --- /api/auth/transfer: refresh token зі старої адреси → custom token для того самого uid ---

const authTransfer = async (request: Request, env: Env) => {
    const body = await readBody(request);
    const refreshToken = typeof body.refreshToken === "string" ? body.refreshToken : "";
    if (!refreshToken || refreshToken.length > 4096) return json(request, env, { error: "bad_request" }, 400);
    const res = await fetch(`https://securetoken.googleapis.com/v1/token?key=${encodeURIComponent(env.FIREBASE_API_KEY)}`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", Referer: `${env.SITE_URL.replace(/\/$/, "")}/` },
        body: `grant_type=refresh_token&refresh_token=${encodeURIComponent(refreshToken)}`,
    });
    if (!res.ok) return json(request, env, { error: "invalid_token" }, 401);
    const { id_token: idToken } = (await res.json()) as { id_token?: string };
    const claims = idToken ? await verifyIdToken(env, idToken) : null;
    if (!claims?.sub) return json(request, env, { error: "invalid_token" }, 401);
    const sa = account(env);
    const now = Math.floor(Date.now() / 1000);
    const customToken = await signJwt(sa, {
        iss: sa.client_email,
        sub: sa.client_email,
        aud: "https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit",
        iat: now,
        exp: now + 3600,
        uid: claims.sub,
    });
    return json(request, env, { customToken, uid: claims.sub });
};

// --- /game/*: останній білд гри з Firebase Storage (app/game/[[...path]]/route.ts) ---

let pointerCache: { sitePrefix: string; until: number } | null = null;

const storageUrl = (env: Env, objectPath: string) =>
    `https://firebasestorage.googleapis.com/v0/b/${env.FIREBASE_STORAGE_BUCKET}/o/${encodeURIComponent(objectPath)}?alt=media`;

const gameProxy = async (url: URL, env: Env) => {
    const rest = url.pathname.replace(/^\/game\/?/, "");
    if (!rest) return Response.redirect(new URL("/game/index.html", url).href, 307);
    const segments = rest.split("/").map(decodeURIComponent);
    if (segments.some((segment) => segment === ".." || segment === ".")) return new Response("Not found", { status: 404 });
    if (!pointerCache || pointerCache.until < Date.now()) {
        const res = await fetch(storageUrl(env, "game-builds/current.json"));
        const pointer = res.ok ? ((await res.json()) as { sitePrefix?: string }) : {};
        pointerCache = pointer.sitePrefix ? { sitePrefix: pointer.sitePrefix, until: Date.now() + 15_000 } : null;
    }
    if (!pointerCache) return new Response("Гру ще не зібрано - натисніть «Зібрати гру» в адмінці.", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    const upstream = await fetch(storageUrl(env, `${pointerCache.sitePrefix}/${segments.join("/")}`));
    if (!upstream.ok) return new Response("Not found", { status: 404 });
    return new Response(upstream.body, {
        headers: {
            "Content-Type": upstream.headers.get("content-type") ?? "application/octet-stream",
            "Cache-Control": upstream.headers.get("cache-control") ?? "no-cache",
        },
    });
};

// --- маршрутизація ---

type Handler = (request: Request, env: Env, uid: string) => Promise<Response>;

const MATCH: Record<string, Partial<Record<string, Handler>>> = {
    "/api/match/queue": {
        POST: queuePost,
        DELETE: async (request, env, uid) => {
            await firestore(env).delete(`matchQueue/${uid}`);
            return json(request, env, { status: "cancelled" });
        },
    },
    "/api/match/move": { POST: matchMove },
    "/api/match/forfeit": { POST: matchForfeit },
    "/api/match/rematch": { POST: matchRematch },
};

const api = async (request: Request, env: Env, url: URL): Promise<Response> => {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(request, env) });
    try {
        if (url.pathname === "/api/admin/game-build" && request.method === "POST") return await gameBuild(request, env);
        if (url.pathname === "/api/auth/transfer" && request.method === "POST") return await authTransfer(request, env);
        const handler = MATCH[url.pathname]?.[request.method];
        if (!handler) return json(request, env, { error: "not_found" }, 404);
        const uid = await requireUid(request, env);
        if (!uid) return json(request, env, { error: "unauthorized" }, 401);
        return await handler(request, env, uid);
    } catch (error) {
        if (error instanceof ConfigError) return json(request, env, { error: "not_configured" }, 503);
        console.error(url.pathname, error);
        return json(request, env, { error: "server_error" }, 500);
    }
};

// Статті й SEO-сторінки переїхали на сайт-каталог anytimegames.net (гайди), 2026-12. Старі адреси - 301,
// щоб пошук передав їх новим сторінкам. Шляхи - також у run_worker_first (wrangler.jsonc).
const CATALOG = "https://anytimegames.net";
const MOVED: Record<string, string> = {
    "/tic-tac-toe-rules": "/guides/ultimate-tic-tac-toe-rules/",
    "/blog/best-tic-tac-toe-strategies": "/guides/how-to-never-lose-tic-tac-toe/",
    "/blog/how-to-never-lose-tic-tac-toe": "/guides/how-to-never-lose-tic-tac-toe/",
    "/blog/how-ai-plays-tic-tac-toe": "/guides/how-the-tic-tac-toe-bot-thinks/",
    "/blog": "/guides/",
    "/blog/history-of-tic-tac-toe": "/guides/",
    "/blog/best-browser-games": "/",
    "/blog/html5-games": "/",
    "/how-to-play": "/games/tic-tac-toe-online/",
    "/play-vs-ai": "/games/tic-tac-toe-online/",
    "/play-vs-friend": "/games/tic-tac-toe-online/",
    "/multiplayer": "/games/tic-tac-toe-online/",
    "/daily-challenge": "/games/tic-tac-toe-online/",
    "/leaderboard": "/games/tic-tac-toe-online/",
};
export const movedTo = (pathname: string): string | null => {
    const path = pathname.length > 1 ? pathname.replace(/(\.html)?\/?$/, "") : pathname;
    if (MOVED[path]) return CATALOG + MOVED[path];
    return path.startsWith("/blog/") ? CATALOG + "/guides/" : null;   // будь-яка інша стара стаття
};

// The site's header above the game (../../anytimegames-site/scripts/bar-shell.mjs, 2026-12-25): a person who opens the page gets the shell
// with the game in a frame (?ag=1). Portals' frames, the admin's previews and ZIP builders, search engines get the game itself, as before.
const BAR_OFF = /[?&](preview|release|showcase|dev|bridge|nobar|sdk[\w-]*)(=|&|$)/;
async function withBar(request: Request, env: Env, url: URL, file: string, canonical: string, game: () => Promise<Response>): Promise<Response> {
  // a game's service worker hides whether it is a page or a frame ("empty"): the frame is known by its ?ag=1; a page that is in a frame after all goes to the game itself
  // (Firefox sends its pages as "same-origin", Chrome as "navigate"; the Accept header tells a page from a script's own request)
  const dest = request.headers.get('Sec-Fetch-Dest'), viaSW = dest === 'empty' && (request.headers.get('Sec-Fetch-Mode') === 'navigate' || (request.headers.get('Sec-Fetch-Mode') === 'same-origin' && /text\/html/.test(request.headers.get('Accept') || ''))), ag = url.searchParams.has('ag');
  const person = dest === 'document' || (viaSW && !ag), framed = (dest === 'iframe' || (viaSW && ag)) && request.headers.get('Sec-Fetch-Site') === 'same-origin';
  if (request.method === 'GET' && person && !BAR_OFF.test(url.search)) {
    const bar = await env.ASSETS.fetch(new URL(file, url));
    if (bar.ok) return new Response(bar.body, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', Vary: 'Sec-Fetch-Dest', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin', ...(viaSW ? {} : { 'X-Frame-Options': 'SAMEORIGIN' }), Link: '<' + canonical + '>; rel="canonical"' } });
  }
  const page = await game(), out = new Response(page.body, page);
  out.headers.append('Vary', 'Sec-Fetch-Dest');
  if (!out.headers.has('Link')) out.headers.set('Link', '<' + canonical + '>; rel="canonical"');
  if (page.status !== 200 || !framed) return out;
  const html = (await out.text()).replace(/<head>/i, '<head><script>try{parent.agIn&&parent.agIn(window)}catch(e){}document.currentScript.remove()</script>');
  out.headers.delete('ETag'); out.headers.delete('Content-Length');
  return new Response(html, { headers: out.headers });
}

const HOME = "https://anytimegames.net/games/tic-tac-toe-online/"; // головна сторінка гри для Google - у каталозі (app/lib/seo/site-config.ts, catalogUrl)
const worker = {
    async fetch(request: Request, env: Env): Promise<Response> {
        const url = new URL(request.url);
        const moved = movedTo(url.pathname);
        if (moved) return Response.redirect(moved, 301);
        if (url.pathname.startsWith("/api/")) return api(request, env, url);
        if (url.pathname === "/game" || url.pathname.startsWith("/game/")) return gameProxy(url, env);

        // /play?room=КОД (старі посилання) → /play/КОД
        if (url.pathname === "/play" || url.pathname === "/play/") {
            const code = url.searchParams.get("room")?.trim().toUpperCase();
            if (code && /^[A-Z0-9]{4,12}$/.test(code)) return Response.redirect(new URL(`/play/${code}`, url).href, 302);
            return Response.redirect(new URL("/", url).href, 302);
        }
        // смужка сайту над грою (лише наша адреса): людині - сторінка зі смужкою, гра в рамці під нею
        if (url.pathname === "/") return withBar(request, env, url, "/bar", HOME, () => env.ASSETS.fetch(request));
        // /play/КОД - одна статична сторінка /play/_ на всі кімнати (код бере з адреси PlayRoomEntry)
        if (/^\/play\/[A-Za-z0-9]+\/?$/.test(url.pathname) && url.pathname !== "/play/_") {
            return withBar(request, env, url, "/bar", HOME, () => env.ASSETS.fetch(new URL("/play/_", url)));
        }
        return env.ASSETS.fetch(request);
    },
};

export default worker;
