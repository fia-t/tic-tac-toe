"use client";
import React, { useContext, useEffect, useMemo, useRef, useState } from "react";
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
import { assetUrl } from "@game/lib/assets";
import {
    SERIES_CARD_COINS,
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

export const postcardName = (card: number, t: T): string => t(`postcard_${postcardOf(card).id}` as Parameters<T>[0]);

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
    const src = useMemo(() => (postcard.image ? `url("${assetUrl(postcard.image)}")` : svgUrl(postcard.svg ?? "")), [postcard]);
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
    padding: 10px;
    border-radius: 18px;
    background: rgba(255, 246, 230, 0.92);
    box-shadow: 0 8px 18px rgba(70, 40, 10, 0.18);
    color: #4a2c0c;
    font-size: 13px;
    font-weight: 800;
    text-align: center;
`;

export const SeriesBoardPanel: React.FC = () => {
    const t = useT();
    const s = useSeries();
    return (
        <SideBox>
            <PostcardView card={s.card} opened={s.opened} size={108} label={postcardName(s.card, t)} />
            <span>
                {s.opened} / {SERIES_STEPS}
            </span>
            <Hearts n={s.hearts} size={18} />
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

const Gallery = styled.div`
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;

    & > button {
        padding: 0;
        border: 0;
        background: none;
        cursor: pointer;
        border-radius: 8px;
    }
`;

export const SeriesHomeCard: React.FC<{ onPlay: (mode: DailyMode) => void }> = ({ onPlay }) => {
    const t = useT();
    const season = useSeriesSeason();
    const s = useSeries();
    const [viewCard, setViewCard] = useState<number | null>(null);
    const next = seriesStep(s.card, s.opened);
    const started = s.opened > 0 || s.card > 0;
    // Зібрані листівки (номер листівки = скільки вже зібрано); показуємо останні шість.
    const collected = Array.from({ length: Math.min(s.card, 6) }, (_, i) => s.card - 1 - i);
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
            {collected.length > 0 && (
                <Gallery aria-label={t("seriesCollection", { n: String(s.card) })}>
                    <Muted>{t("seriesCollection", { n: String(s.card) })}</Muted>
                    {collected.map((card) => (
                        <button key={card} type="button" onClick={() => setViewCard(card)} aria-label={postcardName(card, t)} title={postcardName(card, t)}>
                            <PostcardView card={card} opened={SERIES_STEPS} size={44} />
                        </button>
                    ))}
                </Gallery>
            )}
            {viewCard !== null && (
                <>
                    <Overlay onClick={() => setViewCard(null)} style={{ zIndex: 1600 }} />
                    <ModalCard role="dialog" aria-modal="true" aria-label={postcardName(viewCard, t)} style={{ zIndex: 1601, textAlign: "center" }}>
                        <ModalCloseButton type="button" onClick={() => setViewCard(null)} aria-label={t("close")}>
                            <IconClose size={16} />
                        </ModalCloseButton>
                        <h2 style={{ margin: "0 40px 14px" }}>{postcardName(viewCard, t)}</h2>
                        <div style={{ display: "flex", justifyContent: "center" }}>
                            <PostcardView card={viewCard} opened={SERIES_STEPS} size={280} />
                        </div>
                    </ModalCard>
                </>
            )}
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

const RescueActions = styled.div`
    display: flex;
    flex-direction: column;
    gap: 10px;
    margin-top: 16px;
`;

type SeriesResult =
    | { view: "game"; result: "win" | "draw" | "lose"; card: number; opened: number; fresh: number | null; hearts: number; summary: RoundSummary }
    | { view: "complete"; card: number; summary: RoundSummary }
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
                    next = { view: "complete", card: got.card, summary: rewardsSince(gameBase, moves) };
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
                        <span>{t("seriesCompleteText", { n: String(SERIES_CARD_COINS) })}</span>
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
