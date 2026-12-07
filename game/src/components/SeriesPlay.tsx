"use client";
import React, { useContext, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import styled, { css, keyframes } from "styled-components";
import { GameButton } from "@game/components/GameButton";
import { ResultPopup, RewardBase, rewardsSince, snapshotRewards, type RoundSummary } from "@game/components/ResultPopup";
import { RewardedAdContext } from "@game/components/GameScreen";
import { Card, Eyebrow, Muted, Spread } from "@game/components/pageStyles";
import { ModIcon } from "@game/components/GameOptions";
import { Coin } from "@game/components/SkinShop";
import { Overlay } from "@game/components/gameStyles";
import { ModalCard, ModalCloseButton } from "@game/components/onlineStyles";
import { IconClose } from "@game/components/GameIcons";
import { addGameEventListener, trackEvent } from "@game/lib/firebase";
import { DailyMode, getDailyRun, setDailyRun, type DailyTemplate } from "@game/lib/daily";
import { earnCoins, spendCoins, useWallet } from "@game/lib/wallet";
import { watchRewardedAd } from "@game/lib/adTracking";
import { useT } from "@game/lib/i18n";
import { DECKS, LEGACY_POSTCARDS, type Postcard, type PostcardDeck } from "@game/lib/postcards";
import { assetUrl } from "@game/lib/assets";
import {
    ALBUM_BONUS,
    SERIES_CARD_COINS,
    collectedIds,
    SERIES_CONTINUE_PRICE,
    SERIES_HEARTS,
    SERIES_STEPS,
    getSeries,
    postcardOf,
    recordSeriesGame,
    refillHearts,
    restartCard,
    revealOrder,
    seriesTitleKey,
    useSeriesSeason,
    seriesStep,
    startSeriesGame,
    useSeries,
} from "@game/lib/series";

type T = ReturnType<typeof useT>;

// Через скільки секунд картка результату сама запускає наступну партію (якщо гравець нічого не натиснув).
const AUTO_NEXT_SECONDS = 5;

const svgUrl = (svg: string) => `url("data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}")`;

const postcardNameById = (id: string, t: T): string => t(`postcard_${id}` as Parameters<T>[0]);
export const postcardName = (card: number, t: T): string => postcardNameById(postcardOf(card).id, t);

const postcardSrc = (postcard: Postcard): string => (postcard.image ? `url("${assetUrl(postcard.image)}")` : svgUrl(postcard.svg ?? ""));

// Короткий опис суперника: поле · модифікатор · бот.
export const stepSpec = (template: DailyTemplate, t: T): string =>
    [
        template.mode === "five" ? "5×5" : "3×3",
        template.modifier ? t(`modifier_${template.modifier}` as Parameters<T>[0]) : t("modifier_none"),
        t(`difficulty_${template.difficulty}` as Parameters<T>[0]),
    ].join(" · ");

// --- листівка 3×3 ---

const pop = keyframes`
    0% { transform: scale(1); opacity: 1; }
    60% { transform: scale(1.15) rotate(6deg); opacity: .7; }
    100% { transform: scale(0.2) rotate(18deg); opacity: 0; }
`;

const glow = keyframes`
    0%, 100% { box-shadow: inset 0 0 0 3px rgba(255, 214, 102, 0); }
    50% { box-shadow: inset 0 0 0 3px rgba(255, 214, 102, .95); }
`;

const Frame = styled.div<{ $size: number }>`
    position: relative;
    width: ${({ $size }) => $size}px;
    height: ${({ $size }) => $size}px;
    flex-shrink: 0;
    padding: ${({ $size }) => Math.max(3, Math.round($size / 40))}px;
    border-radius: ${({ $size }) => Math.round($size / 12)}px;
    background: #fffaf0;
    box-shadow:
        0 6px 14px rgba(70, 40, 10, 0.22),
        inset 0 -3px 0 #ead4a8;
    box-sizing: border-box;
`;

const Picture = styled.div<{ $src: string }>`
    position: relative;
    width: 100%;
    height: 100%;
    border-radius: inherit;
    overflow: hidden;
    background: ${({ $src }) => $src} center / cover no-repeat;
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    grid-template-rows: repeat(3, 1fr);
`;

const Cell = styled.div<{ $open: boolean; $fresh: boolean; $small: boolean }>`
    position: relative;
    ${({ $fresh }) =>
        $fresh &&
        css`
            animation: ${glow} 1.2s ease-in-out 0.9s 2;
        `}

    & > i {
        position: absolute;
        inset: ${({ $small }) => ($small ? 1 : 2)}px;
        display: grid;
        place-items: center;
        border-radius: ${({ $small }) => ($small ? 3 : 8)}px;
        background: linear-gradient(150deg, #f3d9a4, #e2bd78);
        box-shadow: inset 0 -3px 0 rgba(150, 100, 40, 0.35);
        color: rgba(120, 78, 30, 0.45);
        font-style: normal;
        font-weight: 900;
        font-size: ${({ $small }) => ($small ? 10 : 22)}px;
        ${({ $fresh }) =>
            $fresh &&
            css`
                animation: ${pop} 0.8s ease-in 0.5s both;
            `}
    }

    @media (prefers-reduced-motion: reduce) {
        animation: none;
        & > i {
            animation: none;
            ${({ $fresh }) => $fresh && "opacity: 0;"}
        }
    }
`;

// fresh - щойно відкрита клітинка (злітає накриття). opened - скільки клітинок уже відкрито.
export const PostcardView: React.FC<{ card: number; opened: number; size?: number; fresh?: number | null; label?: string }> = ({
    card,
    opened,
    size = 180,
    fresh = null,
    label,
}) => {
    // Підписка на прогрес: малюнок ще не почата листівки змінюється, коли починається/закінчується івент.
    const series = useSeries();
    const postcard = postcardOf(card, series);
    const src = useMemo(() => postcardSrc(postcard), [postcard]);
    const openCells = new Set(revealOrder(card).slice(0, opened));
    const small = size < 100;
    return (
        <Frame $size={size} role="img" aria-label={label}>
            <Picture $src={src}>
                {Array.from({ length: 9 }, (_, i) => {
                    const open = openCells.has(i);
                    const isFresh = fresh === i;
                    return (
                        <Cell key={i} $open={open} $fresh={isFresh} $small={small}>
                            {(!open || isFresh) && <i>{small ? "" : i % 2 ? "O" : "X"}</i>}
                        </Cell>
                    );
                })}
            </Picture>
        </Frame>
    );
};

const HeartsRow = styled.span`
    display: inline-flex;
    gap: 3px;
    vertical-align: middle;
`;

const HeartIcon = ({ on, size = 20 }: { on: boolean; size?: number }) => (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
        <path
            d="M12 21s-7.5-4.6-9.6-9.1C.9 8.6 2.7 4.5 6.6 4.5c2.2 0 3.8 1.3 5.4 3.2 1.6-1.9 3.2-3.2 5.4-3.2 3.9 0 5.7 4.1 4.2 7.4C19.5 16.4 12 21 12 21z"
            fill={on ? "#e2493b" : "#e8d5c0"}
            stroke={on ? "#a92b20" : "#c9ad8c"}
            strokeWidth="1.4"
        />
    </svg>
);

export const Hearts: React.FC<{ n: number; size?: number }> = ({ n, size }) => {
    const t = useT();
    return (
        <HeartsRow role="img" aria-label={t("seriesHearts", { n: String(n) })}>
            {Array.from({ length: SERIES_HEARTS }, (_, i) => (
                <HeartIcon key={i} on={i < n} size={size} />
            ))}
        </HeartsRow>
    );
};

// --- блок серії над полем (поруч з метою) ---

const SideBox = styled.div`
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    padding: 12px;
    border-radius: 20px;
    background: rgba(255, 246, 230, 0.92);
    box-shadow: 0 8px 18px rgba(70, 40, 10, 0.18);
    color: #4a2c0c;
    font-size: 16px;
    font-weight: 800;
    text-align: center;
`;

export const SeriesBoardPanel: React.FC = () => {
    const t = useT();
    const s = useSeries();
    return (
        <SideBox>
            <PostcardView card={s.card} opened={s.opened} size={190} label={postcardName(s.card, t)} />
            <span>
                {s.opened} / {SERIES_STEPS}
            </span>
            <Hearts n={s.hearts} size={22} />
        </SideBox>
    );
};

// --- картка серії на головній ---

const SeriesCardRoot = styled(Card)`
    background: linear-gradient(160deg, #bfeaf7, #fff2d6 70%);
`;

const SeriesBody = styled.div`
    display: flex;
    gap: 14px;
    align-items: center;

    @media (max-width: 380px) {
        flex-direction: column;
    }
`;

const SeriesInfo = styled.div`
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
    flex: 1;

    h3 {
        margin: 0;
        font-size: 18px;
        line-height: 1.15;
    }
`;

const NextOpp = styled.div`
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 14px;
    font-weight: 800;
    color: #6a4520;
`;

// --- альбом листівок ---

const AlbumGrid = styled.div`
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(64px, 1fr));
    gap: 8px;
    margin: 8px 0 16px;

    & > button {
        padding: 0;
        border: 0;
        background: none;
        cursor: pointer;
        border-radius: 8px;
        display: flex;
        justify-content: center;
    }
`;

const Locked = styled.div`
    width: 64px;
    height: 64px;
    border-radius: 8px;
    display: grid;
    place-items: center;
    background: linear-gradient(150deg, #f3d9a4, #e2bd78);
    box-shadow: inset 0 -3px 0 rgba(150, 100, 40, 0.35);
    color: rgba(120, 78, 30, 0.5);
    font-size: 24px;
    font-weight: 900;
`;

const AlbumHead = styled.div`
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 8px;
    text-align: left;

    h3 {
        margin: 0;
        font-size: 17px;
    }
`;

const AlbumScroll = styled.div`
    max-height: min(calc(100dvh - 220px), 560px);
    overflow-y: auto;
    padding-right: 4px;
`;

// Готовий малюнок листівки (без накриттів) - для альбому.
const PostcardPicture: React.FC<{ postcard: Postcard; size: number; label?: string }> = ({ postcard, size, label }) => (
    <Frame $size={size} role="img" aria-label={label}>
        <Picture $src={postcardSrc(postcard)} />
    </Frame>
);

const ALBUM_TITLE: Record<PostcardDeck, "seriesAlbumXmas" | "seriesAlbumBeach"> = { xmas: "seriesAlbumXmas", beach: "seriesAlbumBeach" };

export const SeriesAlbum: React.FC<{ onClose: () => void }> = ({ onClose }) => {
    const t = useT();
    const s = useSeries();
    const season = useSeriesSeason();
    const [view, setView] = useState<Postcard | null>(null);
    const got = collectedIds(s);
    // Колода сезону - першою. Старі (SVG) листівки - у пляжному розділі, лише якщо зібрані.
    const decks: PostcardDeck[] = season === "xmas" ? ["xmas", "beach"] : ["beach", "xmas"];
    const cardsOf = (deck: PostcardDeck) => (deck === "beach" ? [...DECKS.beach, ...LEGACY_POSTCARDS.filter((card) => got.has(card.id))] : DECKS[deck]);
    // У body: усередині прокручуваної панелі меню fixed-вікно центрувалось би по панелі (і ховалось під вкладками).
    return createPortal(
        <>
            <Overlay onClick={onClose} style={{ zIndex: 1600 }} />
            <ModalCard role="dialog" aria-modal="true" aria-labelledby="series-album-title" style={{ zIndex: 1601, textAlign: "center" }}>
                <ModalCloseButton type="button" onClick={onClose} aria-label={t("close")}>
                    <IconClose size={16} />
                </ModalCloseButton>
                <h2 id="series-album-title" style={{ margin: "0 40px 12px" }}>
                    {t("seriesAlbum")}
                </h2>
                <AlbumScroll>
                    {decks.map((deck) => {
                        const cards = cardsOf(deck);
                        const n = DECKS[deck].filter((card) => got.has(card.id)).length;
                        return (
                            <section key={deck}>
                                <AlbumHead>
                                    <h3>{t(ALBUM_TITLE[deck])}</h3>
                                    <Muted>{t("seriesAlbumProgress", { n: String(n), total: String(DECKS[deck].length) })}</Muted>
                                </AlbumHead>
                                <AlbumGrid>
                                    {cards.map((card) =>
                                        got.has(card.id) ? (
                                            <button key={card.id} type="button" onClick={() => setView(card)} title={postcardNameById(card.id, t)}>
                                                <PostcardPicture postcard={card} size={64} label={postcardNameById(card.id, t)} />
                                            </button>
                                        ) : (
                                            <Locked key={card.id} aria-label={t("seriesAlbumLocked")} title={t("seriesAlbumLocked")}>
                                                ?
                                            </Locked>
                                        )
                                    )}
                                </AlbumGrid>
                            </section>
                        );
                    })}
                </AlbumScroll>
            </ModalCard>
            {view && (
                <>
                    <Overlay onClick={() => setView(null)} style={{ zIndex: 1602 }} />
                    <ModalCard role="dialog" aria-modal="true" aria-label={postcardNameById(view.id, t)} style={{ zIndex: 1603, textAlign: "center" }}>
                        <ModalCloseButton type="button" onClick={() => setView(null)} aria-label={t("close")}>
                            <IconClose size={16} />
                        </ModalCloseButton>
                        <h2 style={{ margin: "0 40px 14px" }}>{postcardNameById(view.id, t)}</h2>
                        <div style={{ display: "flex", justifyContent: "center" }}>
                            <PostcardPicture postcard={view} size={280} />
                        </div>
                    </ModalCard>
                </>
            )}
        </>,
        document.body
    );
};

export const SeriesHomeCard: React.FC<{ onPlay: (mode: DailyMode) => void }> = ({ onPlay }) => {
    const t = useT();
    const season = useSeriesSeason();
    const s = useSeries();
    const [album, setAlbum] = useState(false);
    const next = seriesStep(s.card, s.opened);
    const started = s.opened > 0 || s.card > 0;
    const seasonDeck = DECKS[season];
    const got = collectedIds(s);
    const seasonGot = seasonDeck.filter((card) => got.has(card.id)).length;
    return (
        <SeriesCardRoot aria-labelledby="home-series">
            <Spread style={{ flexWrap: "nowrap" }}>
                <h2 id="home-series" style={{ margin: 0 }}>
                    {t(seriesTitleKey(season))}
                </h2>
                <Hearts n={s.hearts} />
            </Spread>
            <SeriesBody>
                <PostcardView card={s.card} opened={s.opened} size={132} label={postcardName(s.card, t)} />
                <SeriesInfo>
                    <Eyebrow>{t("seriesCardName", { name: postcardName(s.card, t) })}</Eyebrow>
                    <h3>{t("seriesProgress", { n: String(s.opened + 1), total: String(SERIES_STEPS) })}</h3>
                    <NextOpp>
                        <ModIcon id={next.modifier ?? null} size={20} />
                        <span>{stepSpec(next, t)}</span>
                    </NextOpp>
                    <Muted>{t("seriesHomeText")}</Muted>
                </SeriesInfo>
            </SeriesBody>
            <GameButton
                tone="primary"
                size="lg"
                block
                attract
                onClick={() => {
                    trackEvent("series_open", { from: "home", card: s.card, step: s.opened + 1 });
                    startSeriesGame(onPlay);
                }}
            >
                {started ? t("seriesContinue") : t("seriesPlay")}
            </GameButton>
            <GameButton
                size="md"
                block
                onClick={() => {
                    trackEvent("series_album_open", { collected: got.size });
                    setAlbum(true);
                }}
            >
                {t("seriesAlbumButton", { name: t(ALBUM_TITLE[season]), n: String(seasonGot), total: String(seasonDeck.length) })}
            </GameButton>
            {album && <SeriesAlbum onClose={() => setAlbum(false)} />}
        </SeriesCardRoot>
    );
};

// --- результат партії серії ---

const ResultBox = styled.div`
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    font-size: 14px;
    font-weight: 800;
`;

const AlbumDone = styled.span`
    padding: 8px 12px;
    border-radius: 12px;
    background: linear-gradient(150deg, #fff1b8, #ffd66b);
    color: #6a3f0c;
    font-size: 15px;
`;

const RescueActions = styled.div`
    display: flex;
    flex-direction: column;
    gap: 10px;
    margin-top: 16px;
`;

type SeriesResult =
    | { view: "game"; result: "win" | "draw" | "lose"; card: number; opened: number; fresh: number | null; hearts: number; summary: RoundSummary }
    | { view: "complete"; card: number; summary: RoundSummary; album: PostcardDeck | null }
    | { view: "lost"; card: number; opened: number };

let gameBase: RewardBase = { coins: 0, xp: 0 };

// Кінець партії серії: відкрита клітинка / мінус серце / зібрана листівка / рятівне вікно.
// Монтується один раз поруч з CampaignResults (tic-tac-toe.tsx).
export const SeriesResults: React.FC<{ onStart: (mode: DailyMode) => void; onMenu: () => void }> = ({ onStart, onMenu }) => {
    const t = useT();
    const season = useSeriesSeason();
    const wallet = useWallet();
    const rewarded = useContext(RewardedAdContext);
    const [res, setRes] = useState<SeriesResult | null>(null);
    const [left, setLeft] = useState<number | null>(null);
    const [busy, setBusy] = useState(false);
    const onStartRef = useRef(onStart);
    onStartRef.current = onStart;

    useEffect(
        () =>
            addGameEventListener((name, params) => {
                if (name === "series_game_started") gameBase = snapshotRewards();
                const run = getDailyRun();
                if (!run || run.kind !== "series" || run.finished || name !== "game_finished") return;
                const outcome = params?.result === "win" ? "win" : params?.result === "draw" ? "draw" : "lose";
                const before = getSeries();
                const step = before.opened + 1;
                const got = recordSeriesGame(outcome);
                setDailyRun({ ...run, finished: true });
                const moves = typeof params?.moves === "number" ? params.moves : 0;
                // Подія прогресу (Playgama/аналітика): суперник = крок листівки.
                trackEvent(outcome === "win" ? "progression_completed" : outcome === "lose" ? "progression_failed" : "progression_draw", {
                    step_id: `series_${step}`,
                    step_index: step,
                    card: before.card,
                });
                let next: SeriesResult;
                if (got.kind === "win" && got.complete) {
                    earnCoins(SERIES_CARD_COINS);
                    trackEvent("series_finished", { result: "complete", card: got.card });
                    if (got.album) {
                        earnCoins(ALBUM_BONUS);
                        trackEvent("series_album_complete", { deck: got.album, card: got.card });
                    }
                    next = { view: "complete", card: got.card, summary: rewardsSince(gameBase, moves), album: got.album };
                } else if (got.kind === "lose" && got.hearts === 0) {
                    next = { view: "lost", card: before.card, opened: before.opened };
                } else {
                    const after = getSeries();
                    next = {
                        view: "game",
                        result: outcome,
                        card: after.card,
                        opened: after.opened,
                        fresh: got.kind === "win" ? got.cell : null,
                        hearts: after.hearts,
                        summary: rewardsSince(gameBase, moves),
                    };
                }
                // Спершу видно фінальну позицію, потім картка.
                setTimeout(() => setRes(next), 900);
            }),
        []
    );

    // Автостарт наступної партії (не в рятівному вікні: там гравець вирішує сам).
    const autoNext = res?.view === "game" || res?.view === "complete";
    useEffect(() => {
        if (!autoNext) {
            setLeft(null);
            return;
        }
        // +1 с - вікно результату з'являється із затримкою.
        setLeft(AUTO_NEXT_SECONDS + 1);
        const timer = setInterval(() => setLeft((n) => (n === null ? null : n - 1)), 1000);
        return () => clearInterval(timer);
    }, [res, autoNext]);

    const play = () => {
        setRes(null);
        startSeriesGame(onStartRef.current);
    };
    useEffect(() => {
        if (left !== null && left <= 0) play();
    }, [left]);

    if (!res) return null;

    const close = () => {
        setLeft(null);
        setRes(null);
    };
    const toMenu = () => {
        setRes(null);
        onMenu();
    };
    const counted = (label: string) => (left !== null && left > 0 && left <= AUTO_NEXT_SECONDS ? `${label} · ${left}` : label);

    if (res.view === "lost") {
        const canCoins = wallet.coins >= SERIES_CONTINUE_PRICE;
        const continueAd = async () => {
            if (!rewarded || busy) return;
            setBusy(true);
            const ok = await watchRewardedAd("series_continue", rewarded, { card: res.card, step: res.opened + 1 });
            setBusy(false);
            if (!ok) return;
            refillHearts();
            trackEvent("series_continue", { via: "ad", card: res.card, step: res.opened + 1 });
            play();
        };
        const continueCoins = () => {
            if (!spendCoins(SERIES_CONTINUE_PRICE, "series_continue")) return;
            refillHearts();
            trackEvent("series_continue", { via: "coins", card: res.card, step: res.opened + 1 });
            play();
        };
        // Кінець серії (почати заново / меню) - тут App показує рекламу між партіями.
        const giveUp = (then: () => void) => () => {
            restartCard();
            trackEvent("series_finished", { result: "lost", card: res.card, step: res.opened + 1 });
            then();
        };
        return (
            <>
                <Overlay style={{ zIndex: 1600 }} />
                <ModalCard role="dialog" aria-modal="true" aria-labelledby="series-lost-title" style={{ zIndex: 1601, textAlign: "center" }}>
                    <Eyebrow>{t("seriesCardName", { name: postcardName(res.card, t) })}</Eyebrow>
                    <h2 id="series-lost-title" style={{ margin: "6px 0 12px", color: "#c8392c" }}>
                        {t("seriesLostTitle")}
                    </h2>
                    <ResultBox>
                        <PostcardView card={res.card} opened={res.opened} size={170} label={postcardName(res.card, t)} />
                        <Hearts n={0} />
                        <span>{t("seriesLostText", { n: String(res.opened), total: String(SERIES_STEPS) })}</span>
                    </ResultBox>
                    <RescueActions>
                        {rewarded && (
                            <GameButton tone="amber" size="lg" block attract disabled={busy} onClick={() => void continueAd()}>
                                {t("seriesContinueAd", { n: String(SERIES_HEARTS) })}
                            </GameButton>
                        )}
                        <GameButton tone={rewarded ? "default" : "amber"} size="lg" block disabled={!canCoins || busy} onClick={continueCoins} icon={<Coin size={22} />}>
                            {t("seriesContinueCoins", { n: String(SERIES_CONTINUE_PRICE) })}
                        </GameButton>
                        <GameButton size="md" block disabled={busy} onClick={giveUp(play)}>
                            {t("seriesRestart")}
                        </GameButton>
                        <GameButton size="md" block disabled={busy} onClick={giveUp(toMenu)}>
                            {t("backToMenu")}
                        </GameButton>
                    </RescueActions>
                </ModalCard>
            </>
        );
    }

    if (res.view === "complete") {
        return (
            <ResultPopup
                result="win"
                summary={res.summary}
                eyebrow={t(seriesTitleKey(season))}
                title={t("seriesCompleteTitle")}
                extra={
                    <ResultBox>
                        <PostcardView card={res.card} opened={SERIES_STEPS} size={190} label={postcardName(res.card, t)} />
                        <span>«{postcardName(res.card, t)}»</span>
                        {res.album ? (
                            <AlbumDone>{t("seriesAlbumBonus", { name: t(ALBUM_TITLE[res.album]), n: String(ALBUM_BONUS) })}</AlbumDone>
                        ) : (
                            <span>{t("seriesCompleteText", { n: String(SERIES_CARD_COINS) })}</span>
                        )}
                    </ResultBox>
                }
                onClose={close}
                onRestart={play}
                restartLabel={counted(t("seriesNextCard"))}
                onMenu={toMenu}
            />
        );
    }

    const s = getSeries();
    const next = seriesStep(s.card, s.opened);
    const line =
        res.result === "win"
            ? t("seriesWinCell")
            : res.result === "draw"
            ? t("seriesDraw")
            : t("seriesLoseHeart", { n: String(res.hearts) });
    return (
        <ResultPopup
            result={res.result}
            summary={res.summary}
            eyebrow={`${t("seriesCardName", { name: postcardName(res.card, t) })} · ${res.opened} / ${SERIES_STEPS}`}
            extra={
                <ResultBox>
                    <PostcardView card={res.card} opened={res.opened} size={150} fresh={res.fresh} label={postcardName(res.card, t)} />
                    <Hearts n={res.hearts} />
                    <span>{line}</span>
                    <NextOpp>
                        <ModIcon id={next.modifier ?? null} size={18} />
                        <span>{t("seriesNextOpp", { spec: stepSpec(next, t) })}</span>
                    </NextOpp>
                </ResultBox>
            }
            onClose={close}
            onRestart={play}
            restartLabel={counted(res.result === "win" ? t("seriesNext") : t("seriesAgain"))}
            onMenu={toMenu}
        />
    );
};
