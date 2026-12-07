// Firestore для worker-а (Cloudflare не запускає firebase-admin): REST API v1 від імені service
// account. Лише те, що потрібно серверним маршрутам матчів (worker.ts): документи, запит у
// транзакції, set/update/delete, серверний час і видалення поля - тим самим форматом даних, що й
// Admin SDK (числа, Timestamp, мапи), тож клієнти гри бачать ті самі документи.

export type ServiceAccount = { client_email: string; private_key: string; project_id?: string };

// --- значення ---

export class Ts {
    constructor(readonly ms: number) {}
    static now(): Ts {
        return new Ts(Date.now());
    }
    static fromMillis(ms: number): Ts {
        return new Ts(ms);
    }
    toMillis(): number {
        return this.ms;
    }
}

// Сентинели як у Admin SDK: FieldValue.serverTimestamp() і FieldValue.delete().
export const SERVER_TIME = Symbol("serverTimestamp");
export const DELETE_FIELD = Symbol("deleteField");

type FsValue = Record<string, unknown>;
export type Data = Record<string, unknown>;

const encode = (value: unknown): FsValue => {
    if (value === null || value === undefined) return { nullValue: null };
    if (value instanceof Ts) return { timestampValue: new Date(value.ms).toISOString() };
    if (typeof value === "boolean") return { booleanValue: value };
    if (typeof value === "number") return Number.isInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
    if (typeof value === "string") return { stringValue: value };
    if (Array.isArray(value)) return { arrayValue: { values: value.map(encode) } };
    if (typeof value === "object") return { mapValue: { fields: encodeFields(value as Data) } };
    throw new Error(`firestore: unsupported value ${String(value)}`);
};

const encodeFields = (data: Data): Record<string, FsValue> => {
    const fields: Record<string, FsValue> = {};
    for (const [key, value] of Object.entries(data)) {
        if (value === SERVER_TIME || value === DELETE_FIELD) continue;
        fields[key] = encode(value);
    }
    return fields;
};

const decode = (value: FsValue): unknown => {
    if ("nullValue" in value) return null;
    if ("booleanValue" in value) return value.booleanValue;
    if ("integerValue" in value) return Number(value.integerValue);
    if ("doubleValue" in value) return Number(value.doubleValue);
    if ("stringValue" in value) return value.stringValue;
    if ("timestampValue" in value) return new Ts(Date.parse(String(value.timestampValue)));
    if ("arrayValue" in value) return (((value.arrayValue as { values?: FsValue[] }).values ?? []) as FsValue[]).map(decode);
    if ("mapValue" in value) return decodeFields((value.mapValue as { fields?: Record<string, FsValue> }).fields ?? {});
    if ("referenceValue" in value) return value.referenceValue;
    if ("geoPointValue" in value) return value.geoPointValue;
    if ("bytesValue" in value) return value.bytesValue;
    return null;
};

const decodeFields = (fields: Record<string, FsValue>): Data => Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, decode(v)]));

// --- токен service account (OAuth 2.0 JWT bearer), кешується до кінця дії ---

const b64url = (bytes: ArrayBuffer | Uint8Array): string => {
    const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    let bin = "";
    for (let i = 0; i < arr.length; i += 8192) bin += String.fromCharCode(...arr.subarray(i, i + 8192));
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const b64urlText = (text: string) => b64url(new TextEncoder().encode(text));

const pemBody = (pem: string) => {
    const base64 = pem.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
};

const keyCache = new Map<string, CryptoKey>();
const signingKey = async (sa: ServiceAccount): Promise<CryptoKey> => {
    const cached = keyCache.get(sa.client_email);
    if (cached) return cached;
    const key = await crypto.subtle.importKey("pkcs8", pemBody(sa.private_key), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
    keyCache.set(sa.client_email, key);
    return key;
};

// JWT, підписаний ключем service account (і для OAuth-токена, і для custom token Firebase Auth).
export const signJwt = async (sa: ServiceAccount, payload: Record<string, unknown>): Promise<string> => {
    const head = b64urlText(JSON.stringify({ alg: "RS256", typ: "JWT" }));
    const body = b64urlText(JSON.stringify(payload));
    const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", await signingKey(sa), new TextEncoder().encode(`${head}.${body}`));
    return `${head}.${body}.${b64url(sig)}`;
};

let tokenCache: { token: string; until: number } | null = null;

const accessToken = async (sa: ServiceAccount): Promise<string> => {
    if (tokenCache && tokenCache.until > Date.now() + 60_000) return tokenCache.token;
    const now = Math.floor(Date.now() / 1000);
    const assertion = await signJwt(sa, {
        iss: sa.client_email,
        scope: "https://www.googleapis.com/auth/datastore",
        aud: "https://oauth2.googleapis.com/token",
        iat: now,
        exp: now + 3600,
    });
    const res = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: `grant_type=${encodeURIComponent("urn:ietf:params:oauth:grant-type:jwt-bearer")}&assertion=${assertion}`,
    });
    if (!res.ok) throw new Error(`firestore: token ${res.status} ${await res.text()}`);
    const json = (await res.json()) as { access_token: string; expires_in: number };
    tokenCache = { token: json.access_token, until: Date.now() + json.expires_in * 1000 };
    return json.access_token;
};

// --- клієнт ---

export type DocSnap = { exists: boolean; id: string; path: string; data: Data };
export type QuerySpec = {
    collection: string;
    where: [field: string, value: unknown][];
    orderBy?: string;
    limit?: number;
};

// Конфлікт транзакції (хтось змінив прочитаний документ) - як Admin SDK, пробуємо ще раз.
class Aborted extends Error {}

export class Firestore {
    private readonly root: string;
    private readonly base: string;

    constructor(private readonly sa: ServiceAccount, projectId: string, databaseId = "(default)") {
        this.root = `projects/${projectId}/databases/${databaseId}/documents`;
        this.base = `https://firestore.googleapis.com/v1/${this.root}`;
    }

    private async call(method: string, url: string, body?: unknown): Promise<unknown> {
        const res = await fetch(url, {
            method,
            headers: { Authorization: `Bearer ${await accessToken(this.sa)}`, "Content-Type": "application/json" },
            body: body === undefined ? undefined : JSON.stringify(body),
        });
        if (res.status === 409 || res.status === 412) throw new Aborted(await res.text());
        if (method === "GET" && res.status === 404) return null;
        if (!res.ok) throw new Error(`firestore: ${method} ${url.replace(this.base, "")} ${res.status} ${await res.text()}`);
        return res.json();
    }

    name(path: string): string {
        return `${this.root}/${path}`;
    }

    private snap(path: string, doc: { fields?: Record<string, FsValue> } | null): DocSnap {
        return { exists: Boolean(doc), id: path.split("/").pop() ?? "", path, data: doc ? decodeFields(doc.fields ?? {}) : {} };
    }

    async get(path: string, transaction?: string): Promise<DocSnap> {
        const query = transaction ? `?transaction=${encodeURIComponent(transaction)}` : "";
        return this.snap(path, (await this.call("GET", `${this.base}/${path}${query}`)) as { fields?: Record<string, FsValue> } | null);
    }

    async query(spec: QuerySpec, transaction?: string): Promise<DocSnap[]> {
        const filters = spec.where.map(([field, value]) => ({ fieldFilter: { field: { fieldPath: field }, op: "EQUAL", value: encode(value) } }));
        const structuredQuery: Record<string, unknown> = {
            from: [{ collectionId: spec.collection }],
            where: filters.length === 1 ? filters[0] : { compositeFilter: { op: "AND", filters } },
        };
        if (spec.orderBy) structuredQuery.orderBy = [{ field: { fieldPath: spec.orderBy }, direction: "ASCENDING" }];
        if (spec.limit) structuredQuery.limit = spec.limit;
        const rows = (await this.call("POST", `${this.base}:runQuery`, { structuredQuery, ...(transaction ? { transaction } : {}) })) as {
            document?: { name: string; fields?: Record<string, FsValue> };
        }[];
        return rows.filter((row) => row.document).map((row) => this.snap(row.document!.name.slice(this.root.length + 1), row.document!));
    }

    async delete(path: string): Promise<void> {
        await this.call("DELETE", `${this.base}/${path}`);
    }

    // Транзакція: fn читає через tx.get/tx.query, пише через tx.set/update/delete (записи - одним
    // commit наприкінці). Конфлікт - до 5 спроб, як Admin SDK.
    async runTransaction<T>(fn: (tx: Transaction) => Promise<T>): Promise<T> {
        for (let attempt = 0; ; attempt++) {
            const { transaction } = (await this.call("POST", `${this.base}:beginTransaction`, { options: { readWrite: {} } })) as { transaction: string };
            const tx = new Transaction(this, transaction);
            try {
                const result = await fn(tx);
                await this.call("POST", `${this.base}:commit`, { transaction, writes: tx.writes });
                return result;
            } catch (error) {
                if (!(error instanceof Aborted) || attempt >= 4) {
                    if (!(error instanceof Aborted)) await this.call("POST", `${this.base}:rollback`, { transaction }).catch(() => undefined);
                    throw error;
                }
                await new Promise((resolve) => setTimeout(resolve, 50 * 2 ** attempt + Math.random() * 50));
            }
        }
    }
}

// Мапа з крапкових шляхів ("score.X") для update - вкладені поля.
const nest = (data: Data): Data => {
    const out: Data = {};
    for (const [path, value] of Object.entries(data)) {
        const parts = path.split(".");
        let node = out;
        for (const part of parts.slice(0, -1)) node = (node[part] ??= {}) as Data;
        node[parts[parts.length - 1]] = value;
    }
    return out;
};

// Серверний час у вкладених полях (players.X.lastSeen тощо) - шляхи для updateTransforms.
const serverTimePaths = (data: Data, prefix = ""): string[] =>
    Object.entries(data).flatMap(([key, value]) => {
        const path = prefix ? `${prefix}.${key}` : key;
        if (value === SERVER_TIME) return [path];
        if (value && typeof value === "object" && !(value instanceof Ts) && !Array.isArray(value)) return serverTimePaths(value as Data, path);
        return [];
    });

export class Transaction {
    readonly writes: unknown[] = [];

    constructor(private readonly db: Firestore, readonly id: string) {}

    get(path: string): Promise<DocSnap> {
        return this.db.get(path, this.id);
    }

    query(spec: QuerySpec): Promise<DocSnap[]> {
        return this.db.query(spec, this.id);
    }

    // set - документ повністю (як Admin SDK set без merge).
    set(path: string, data: Data): void {
        const transforms = serverTimePaths(data).map((fieldPath) => ({ fieldPath, setToServerValue: "REQUEST_TIME" }));
        this.writes.push({ update: { name: this.db.name(path), fields: encodeFields(stripSentinels(data)) }, ...(transforms.length ? { updateTransforms: transforms } : {}) });
    }

    // update - лише названі поля (крапкові шляхи), документ має існувати.
    update(path: string, data: Data): void {
        const plain: Data = {};
        const transforms: { fieldPath: string; setToServerValue: string }[] = [];
        const mask: string[] = [];
        for (const [field, value] of Object.entries(data)) {
            if (value === SERVER_TIME) transforms.push({ fieldPath: field, setToServerValue: "REQUEST_TIME" });
            else {
                mask.push(field);
                if (value !== DELETE_FIELD) plain[field] = value;
            }
        }
        this.writes.push({
            update: { name: this.db.name(path), fields: encodeFields(nest(plain)) },
            updateMask: { fieldPaths: mask },
            ...(transforms.length ? { updateTransforms: transforms } : {}),
            currentDocument: { exists: true },
        });
    }

    delete(path: string): void {
        this.writes.push({ delete: this.db.name(path) });
    }
}

const stripSentinels = (data: Data): Data =>
    Object.fromEntries(
        Object.entries(data)
            .filter(([, value]) => value !== SERVER_TIME && value !== DELETE_FIELD)
            .map(([key, value]) => [key, value && typeof value === "object" && !(value instanceof Ts) && !Array.isArray(value) ? stripSentinels(value as Data) : value])
    );
