"use client";
import React, { useEffect, useMemo, useState } from "react";
import styled from "styled-components";
import { collection, doc, getDocs, writeBatch, type Timestamp } from "firebase/firestore";
import { getFirebaseDb } from "@game/lib/firebase";
import type { PlayerRecord } from "@game/lib/players";
import { CAMPAIGN_LEVELS } from "@game/lib/campaign";
import { leagueFor } from "@game/lib/rating";
import { ErrorText, TextInput } from "@game/components/onlineStyles";
import { DangerButton, EmptyState, FilterBar, FilterButton, Section, StatCard, StatCardRow, StatLabel, StatValue, Table, TableWrap, Td, Th } from "@/app/admin/adminStyles";

// Гравці: картки з players/{uid}, які пише сама гра (game/src/lib/players.ts) - на старті й
// після кожної партії. Хто (ім'я або наше випадкове, акаунт порталу), де грав, коли востаннє
// і скільки партій зіграв; рядок розгортається в подробиці.

type Row = PlayerRecord & { id: string };

// Гра на порталі/в новині QS - домен сторінки, у яку вбудована гра.
const QS_HOST = "play.quartsoft.com";

type SortKey = "name" | "hosts" | "lastPlayed" | "games";
type HostFilter = "all" | "qs" | "notQs";
const HOST_FILTERS: { id: HostFilter; label: string }[] = [
    { id: "all", label: "Усі" },
    { id: "qs", label: `Грали на ${QS_HOST}` },
    { id: "notQs", label: `Не грали на ${QS_HOST}` },
];

const playedOnQs = (r: Row) => (r.hosts ?? []).includes(QS_HOST);
const MAX_STARS = CAMPAIGN_LEVELS.length * 3;

const SOURCE_LABEL: Record<string, string> = { site: "Сайт", embed: "Новини (iframe)", portal: "Портал", crazygames: "CrazyGames", poki: "Poki", itch: "itch.io", playgama: "Playgama" };
const LEAGUE_LABEL: Record<string, string> = { wood: "Дерево", bronze: "Бронза", silver: "Срібло", gold: "Золото", diamond: "Діамант" };

const DIFFICULTY_LABEL: Record<string, string> = { easy: "Легкий", medium: "Середній", master: "Майстер" };

// "Середній (останній) · Легкий 12 · Середній 3" - лічильники ведуться з 20.11.2026.
const difficultyText = (r: Row): string => {
    const counts = Object.entries(r.difficulties ?? {}).filter(([, n]) => n);
    if (!counts.length && !r.lastDifficulty) return "ще не записано";
    const last = r.lastDifficulty ? `останній: ${DIFFICULTY_LABEL[r.lastDifficulty] ?? r.lastDifficulty}` : "";
    const all = ["easy", "medium", "master"]
        .filter((key) => r.difficulties?.[key as keyof typeof r.difficulties])
        .map((key) => `${DIFFICULTY_LABEL[key]} ${r.difficulties?.[key as keyof typeof r.difficulties]}`)
        .join(" · ");
    return [last, all].filter(Boolean).join("; ");
};

const toDate =(value: Timestamp | null | undefined): Date | null => (value && typeof value.toDate === "function" ? value.toDate() : null);

const formatDate = (date: Date | null): string =>
    date
        ? date.toLocaleString("uk-UA", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })
        : "—";

const ago = (date: Date | null): string => {
    if (!date) return "";
    const minutes = Math.floor((Date.now() - date.getTime()) / 60_000);
    if (minutes < 1) return "щойно";
    if (minutes < 60) return `${minutes} хв тому`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours} год тому`;
    return `${Math.floor(hours / 24)} дн тому`;
};

const RowButton = styled.tr<{ $open: boolean }>`
    cursor: pointer;
    background: ${({ $open }) => ($open ? "rgba(139, 101, 60, 0.06)" : "transparent")};

    &:hover {
        background: rgba(139, 101, 60, 0.06);
    }
`;

const Caret = styled.span<{ $open: boolean }>`
    display: inline-block;
    width: 12px;
    color: #a08b6d;
    transform: rotate(${({ $open }) => ($open ? 90 : 0)}deg);
    transition: transform 0.15s ease;
`;

const Id = styled.span`
    margin-right: 8px;
    color: #8a7660;
    font-family: ui-monospace, Consolas, monospace;
    font-size: 12px;
`;

const Name = styled.span`
    font-weight: 700;
    color: #4a2c0c;
`;

const QsBadge = styled.span`
    margin-left: 8px;
    padding: 2px 7px;
    border-radius: 6px;
    background: #efe6ff;
    color: #6b3fd6;
    font-family: ui-monospace, Consolas, monospace;
    font-size: 12px;
`;

const Chip = styled.span<{ $direct?: boolean }>`
    display: inline-block;
    margin: 2px 6px 2px 0;
    padding: 2px 10px;
    border-radius: 999px;
    border: 1.5px solid ${({ $direct }) => ($direct ? "#5b5b66" : "#b5700a")};
    background: ${({ $direct }) => ($direct ? "#eef0f4" : "#fff4dd")};
    color: ${({ $direct }) => ($direct ? "#3c3c46" : "#8a4e00")};
    font-size: 12px;
`;

const Sub = styled.div`
    color: #9a876d;
    font-size: 12px;
`;

const Details = styled.div`
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
    gap: 8px 16px;
    padding: 6px 0 10px 20px;
    white-space: normal;

    div {
        font-size: 13px;
    }

    b {
        display: block;
        color: #7a5a35;
        font-size: 11px;
        font-weight: 700;
        text-transform: uppercase;
        letter-spacing: 0.04em;
    }
`;

const SortTh = styled(Th)`
    cursor: pointer;
    user-select: none;

    &:hover {
        color: #4a2c0c;
    }
`;

export const PlayersSection: React.FC = () => {
    const [rows, setRows] = useState<Row[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [open, setOpen] = useState<string | null>(null);
    const [search, setSearch] = useState("");
    const [reload, setReload] = useState(0);
    const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: "lastPlayed", desc: true });
    const [hostFilter, setHostFilter] = useState<HostFilter>("all");
    const [selected, setSelected] = useState<Set<string>>(new Set());
    const [deleting, setDeleting] = useState<string | null>(null);

    useEffect(() => {
        // Усі картки (і старі без lastPlayed) - сортування й фільтри тут, у браузері.
        getDocs(collection(getFirebaseDb(), "players"))
            .then((snap) => setRows(snap.docs.map((d) => ({ id: d.id, ...(d.data() as PlayerRecord) }))))
            .catch((err) => {
                console.error("players", err);
                setError("Не вдалося завантажити гравців. Перевірте, що опубліковано нові правила Firestore.");
            });
    }, [reload]);

    const filtered = useMemo(() => {
        const q = search.trim().toLowerCase();
        const list = (rows ?? []).filter(
            (r) =>
                (hostFilter === "all" || (hostFilter === "qs") === playedOnQs(r)) &&
                (!q || (r.name ?? "").toLowerCase().includes(q) || r.id.toLowerCase().includes(q) || (r.qsId ?? "").toLowerCase().includes(q))
        );
        const value = (r: Row): string | number =>
            sort.key === "name"
                ? (r.name || "").toLowerCase()
                : sort.key === "hosts"
                  ? (r.hosts ?? []).slice().sort().join(",")
                  : sort.key === "games"
                    ? (r.games ?? 0)
                    : (toDate(r.lastPlayed)?.getTime() ?? 0);
        return list.sort((a, b) => {
            const x = value(a);
            const y = value(b);
            const order = x < y ? -1 : x > y ? 1 : 0;
            return sort.desc ? -order : order;
        });
    }, [rows, search, hostFilter, sort]);

    const sortBy = (key: SortKey) => setSort((prev) => ({ key, desc: prev.key === key ? !prev.desc : key !== "name" && key !== "hosts" }));
    const arrow = (key: SortKey) => (sort.key === key ? (sort.desc ? " ▼" : " ▲") : "");
    const toggle = (id: string) =>
        setSelected((prev) => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        });
    const allShown = filtered.length > 0 && filtered.every((r) => selected.has(r.id));
    const toggleAll = () => setSelected(allShown ? new Set() : new Set(filtered.map((r) => r.id)));

    // Видалити вибрані картки (лише картки розділу: рейтинг і лідерборд не чіпаються; хто зайде
    // в гру знову - отримає нову картку).
    const removeSelected = async () => {
        const ids = [...selected];
        if (!ids.length || !window.confirm(`Видалити ${ids.length} гравців? Відновити їх не можна.`)) return;
        const db = getFirebaseDb();
        let done = 0;
        try {
            for (let i = 0; i < ids.length; i += 400) {
                const batch = writeBatch(db);
                for (const id of ids.slice(i, i + 400)) batch.delete(doc(db, "players", id));
                await batch.commit();
                done += Math.min(400, ids.length - i);
                setDeleting(`Видалено ${done} з ${ids.length}...`);
            }
            setSelected(new Set());
            setReload((n) => n + 1);
        } catch (err) {
            console.error("players delete", err);
            window.alert(`Помилка після ${done} видалених. Спробуйте ще раз.`);
        } finally {
            setDeleting(null);
        }
    };

    const stats = useMemo(() => {
        const list = rows ?? [];
        const day = Date.now() - 86_400_000;
        const week = Date.now() - 7 * 86_400_000;
        return {
            total: list.length,
            day: list.filter((r) => (toDate(r.lastPlayed)?.getTime() ?? 0) > day).length,
            week: list.filter((r) => (toDate(r.lastPlayed)?.getTime() ?? 0) > week).length,
            portal: list.filter((r) => r.qsId).length,
        };
    }, [rows]);

    return (
        <Section>
            <StatCardRow>
                <StatCard>
                    <StatValue>{stats.total}</StatValue>
                    <StatLabel>гравців</StatLabel>
                </StatCard>
                <StatCard>
                    <StatValue>{stats.day}</StatValue>
                    <StatLabel>грали за добу</StatLabel>
                </StatCard>
                <StatCard>
                    <StatValue>{stats.week}</StatValue>
                    <StatLabel>за тиждень</StatLabel>
                </StatCard>
                <StatCard>
                    <StatValue>{stats.portal}</StatValue>
                    <StatLabel>з акаунтом порталу</StatLabel>
                </StatCard>
            </StatCardRow>

            <TextInput placeholder="Пошук за іменем або ID" value={search} onChange={(e) => setSearch(e.target.value)} style={{ margin: "14px 0 10px" }} />

            <FilterBar style={{ alignItems: "center", marginBottom: 10 }}>
                {HOST_FILTERS.map((item) => (
                    <FilterButton key={item.id} type="button" $active={hostFilter === item.id} onClick={() => setHostFilter(item.id)}>
                        {item.label}
                    </FilterButton>
                ))}
                <span style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 10 }}>
                    {selected.size > 0 && <span>Вибрано: {selected.size}</span>}
                    <DangerButton type="button" onClick={removeSelected} disabled={selected.size === 0 || deleting !== null}>
                        {deleting ?? `Видалити вибраних${selected.size ? ` (${selected.size})` : ""}`}
                    </DangerButton>
                </span>
            </FilterBar>

            {error && <ErrorText>{error}</ErrorText>}
            {!error && rows === null && <EmptyState>Завантаження...</EmptyState>}
            {!error && rows !== null && filtered.length === 0 && (
                <EmptyState>{rows.length === 0 ? "Поки що немає жодного гравця - картки з'являться після першого заходу в гру." : "Нікого не знайдено."}</EmptyState>
            )}

            {filtered.length > 0 && (
                <TableWrap>
                    <Table>
                        <thead>
                            <tr>
                                <Th style={{ width: 30 }}>
                                    <input type="checkbox" checked={allShown} onChange={toggleAll} aria-label="Вибрати всіх показаних" />
                                </Th>
                                <SortTh onClick={() => sortBy("name")}>Гравець{arrow("name")}</SortTh>
                                <SortTh onClick={() => sortBy("hosts")}>Де грав{arrow("hosts")}</SortTh>
                                <SortTh onClick={() => sortBy("lastPlayed")}>Остання гра{arrow("lastPlayed")}</SortTh>
                                <SortTh onClick={() => sortBy("games")}>Партій{arrow("games")}</SortTh>
                            </tr>
                        </thead>
                        <tbody>
                            {filtered.map((r) => {
                                const last = toDate(r.lastPlayed);
                                const isOpen = open === r.id;
                                const hosts = r.hosts?.length ? r.hosts : [];
                                return (
                                    <React.Fragment key={r.id}>
                                        <RowButton $open={isOpen} onClick={() => setOpen(isOpen ? null : r.id)}>
                                            <Td onClick={(e) => e.stopPropagation()}>
                                                <input type="checkbox" checked={selected.has(r.id)} onChange={() => toggle(r.id)} aria-label="Вибрати гравця" />
                                            </Td>
                                            <Td>
                                                <Caret $open={isOpen}>▸</Caret>
                                                <Id>{r.qsId ? `qs-${r.qsId.slice(0, 5)}` : r.id.slice(0, 8)}</Id>
                                                <Name>{r.name || "Гравець"}</Name>
                                                {r.qsId && <QsBadge>{r.qsId.slice(0, 8)}</QsBadge>}
                                            </Td>
                                            <Td>
                                                {hosts.length === 0
                                                    ? "—"
                                                    : hosts.map((h) => (
                                                          <Chip key={h} $direct={h === "direct"}>
                                                              {h === "direct" ? "Пряме посилання" : h}
                                                          </Chip>
                                                      ))}
                                            </Td>
                                            <Td>
                                                {formatDate(last)}
                                                <Sub>{ago(last)}</Sub>
                                            </Td>
                                            <Td>
                                                <Name>{r.games ?? 0}</Name>
                                                <Sub title="перемоги / нічиї / поразки">
                                                    {r.wins ?? 0} / {r.draws ?? 0} / {r.losses ?? 0}
                                                </Sub>
                                            </Td>
                                        </RowButton>
                                        {isOpen && (
                                            <tr>
                                                <Td colSpan={5}>
                                                    <Details>
                                                        <div>
                                                            <b>ID</b>
                                                            {r.id}
                                                        </div>
                                                        <div>
                                                            <b>Акаунт порталу</b>
                                                            {r.qsId ?? "гість"}
                                                        </div>
                                                        <div>
                                                            <b>Джерело</b>
                                                            {SOURCE_LABEL[r.source] ?? r.source}
                                                        </div>
                                                        <div>
                                                            <b>Перший візит</b>
                                                            {formatDate(toDate(r.firstSeen))}
                                                        </div>
                                                        <div>
                                                            <b>Партій</b>
                                                            {r.games} (перемог {r.wins}, нічиїх {r.draws}, поразок {r.losses})
                                                        </div>
                                                        <div>
                                                            <b>Кампанія</b>
                                                            {r.campaignStars ?? 0} / {MAX_STARS} зірок
                                                        </div>
                                                        <div>
                                                            <b>Рівень ШІ</b>
                                                            {difficultyText(r)}
                                                        </div>
                                                        <div>
                                                            <b>Онлайн-перемог</b>
                                                            {r.onlineWins ?? 0}
                                                        </div>
                                                        <div>
                                                            <b>Рівень</b>
                                                            {r.level} ({r.xp} досвіду)
                                                        </div>
                                                        <div>
                                                            <b>Монети</b>
                                                            {r.coins}
                                                        </div>
                                                        <div>
                                                            <b>Серія виклику дня</b>
                                                            {r.dailyStreak}
                                                        </div>
                                                        <div>
                                                            <b>Рейтинг</b>
                                                            {r.rating} · {r.ratedPlayed ? LEAGUE_LABEL[leagueFor(r.rating)] : "ще не грав рейтингових"}
                                                        </div>
                                                    </Details>
                                                </Td>
                                            </tr>
                                        )}
                                    </React.Fragment>
                                );
                            })}
                        </tbody>
                    </Table>
                </TableWrap>
            )}
        </Section>
    );
};
