"use client";
import React, { useContext, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import styled, { css, keyframes } from "styled-components";
import { winterIciclesTop } from "@game/components/themeFxStyles";
import { GameButton } from "@game/components/GameButton";
import { ResultPopup, RewardBase, rewardsSince, snapshotRewards, type RoundSummary } from "@game/components/ResultPopup";
import { RewardedAdContext } from "@game/components/GameScreen";
import { Card, Eyebrow, Muted, Spread } from "@game/components/pageStyles";
import { ModIcon } from "@game/components/GameOptions";
import { Coin } from "@game/components/SkinShop";
import { Overlay } from "@game/components/gameStyles";
import { ModalCard, ModalCloseButton } from "@game/components/onlineStyles";
import { FitModalCard } from "@game/components/FitModalCard";
import { IconClose } from "@game/components/GameIcons";
import { addGameEventListener, trackEvent } from "@game/lib/firebase";
import { DailyMode, getDailyRun, setDailyRun, type DailyTemplate } from "@game/lib/daily";
import { earnCoins, spendCoins, useWallet } from "@game/lib/wallet";
import { watchRewardedAd } from "@game/lib/adTracking";
import { useT } from "@game/lib/i18n";
import { DECKS, LEGACY_POSTCARDS, deckOf, type Postcard, type PostcardDeck } from "@game/lib/postcards";
import { assetUrl } from "@game/lib/assets";
import {
    ALBUM_BONUS,
    SERIES_CARD_COINS,
    collectedIds,
    SERIES_CONTINUE_PRICE,
    SERIES_HEARTS,
    SERIES_STEPS,
    getSeries,
    openedOf,
    postcardChoices,
    postcardOf,
    stepPostcard,
    selectPostcard,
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

// Зібрана листівка: відблиск проходить по малюнку, навколо мерехтять зірочки.
const shine = keyframes`
    0%, 35% { transform: translateX(-120%) skewX(-18deg); }
    75%, 100% { transform: translateX(260%) skewX(-18deg); }
`;

const twinkle = keyframes`
    0%, 100% { transform: scale(0.3) rotate(0deg); opacity: 0; }
    50% { transform: scale(1) rotate(45deg); opacity: 1; }
`;

const Shine = styled.span`
    position: absolute;
    inset: 0;
    border-radius: inherit;
    overflow: hidden;
    pointer-events: none;
    z-index: 1;

    &::before {
        content: "";
        position: absolute;
        top: 0;
        bottom: 0;
        left: 0;
        width: 40%;
        background: linear-gradient(90deg, rgba(255, 255, 255, 0), rgba(255, 255, 255, 0.55), rgba(255, 255, 255, 0));
        animation: ${shine} 3.2s ease-in-out 0.4s infinite;
    }

    @media (prefers-reduced-motion: reduce) {
        display: none;
    }
`;

const SPARKS: { x: string; y: string; s: number; d: number }[] = [
    { x: "-7%", y: "8%", s: 18, d: 0 },
    { x: "96%", y: "-6%", s: 22, d: 0.7 },
    { x: "101%", y: "62%", s: 14, d: 1.3 },
    { x: "6%", y: "97%", s: 16, d: 1.9 },
    { x: "58%", y: "-9%", s: 12, d: 2.4 },
];

const Spark = styled.i<{ $x: string; $y: string; $s: number; $d: number }>`
    position: absolute;
    left: ${({ $x }) => $x};
    top: ${({ $y }) => $y};
    width: ${({ $s }) => $s}px;
    height: ${({ $s }) => $s}px;
    pointer-events: none;
    z-index: 3;
    background: #ffd65a;
    clip-path: polygon(50% 0, 61% 39%, 100% 50%, 61% 61%, 50% 100%, 39% 61%, 0 50%, 39% 39%);
    filter: drop-shadow(0 0 4px rgba(255, 220, 110, 0.9));
    opacity: 0;
    animation: ${twinkle} 2.2s ease-in-out ${({ $d }) => $d}s infinite;

    @media (prefers-reduced-motion: reduce) {
        animation: none;
        opacity: 0.85;
        transform: scale(0.7);
    }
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
export const PostcardView: React.FC<{ card: number; opened: number; size?: number; fresh?: number | null; label?: string; celebrate?: boolean }> = ({
    card,
    opened,
    size = 180,
    fresh = null,
    label,
    celebrate = false,
}) => {
    // Підписка на прогрес: малюнок ще не почата листівки змінюється, коли починається/закінчується івент.
    const series = useSeries();
    return <PostcardCover postcard={postcardOf(card, series)} opened={opened} size={size} fresh={fresh} label={label} celebrate={celebrate} />;
};

// Листівка за малюнком: накриття на ще не відкритих клітинках (і в грі, і в альбомі).
const PostcardCover: React.FC<{ postcard: Postcard; opened: number; size: number; fresh?: number | null; label?: string; celebrate?: boolean }> = ({
    postcard,
    opened,
    size,
    fresh = null,
    label,
    celebrate = false,
}) => {
    const src = useMemo(() => postcardSrc(postcard), [postcard]);
    const openCells = new Set(revealOrder(postcard.id).slice(0, opened));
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
                {celebrate && <Shine aria-hidden="true" />}
            </Picture>
            {celebrate && SPARKS.map((p, i) => <Spark key={i} aria-hidden="true" $x={p.x} $y={p.y} $s={p.s} $d={p.d} />)}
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

// Серця з поясненням: "?" поруч, клік - що це за серця (на картці серії на головній).
const HeartsInfoRoot = styled.div`
    position: relative;
    display: flex;
    align-items: center;
    gap: 8px;
`;

const HeartsHelpButton = styled.button`
    width: 24px;
    height: 24px;
    display: grid;
    place-items: center;
    padding: 0;
    border: 0;
    border-radius: 50%;
    background: #f1e2c4;
    box-shadow: inset 0 -2px 0 rgba(150, 100, 40, 0.25);
    color: #6a4520;
    font-size: 14px;
    font-weight: 900;
    cursor: pointer;

    &:hover {
        background: #ead39f;
    }
`;

const HeartsTip = styled.div`
    white-space: pre-line;
    position: absolute;
    right: 0;
    top: calc(100% + 8px);
    width: min(280px, 80vw);
    padding: 10px 12px;
    border-radius: 12px;
    background: #4a2c0c;
    color: #fff6e6;
    font-size: 13px;
    font-weight: 600;
    line-height: 1.35;
    text-align: left;
    z-index: 5;
    cursor: pointer;
`;

export const HeartsInfo: React.FC<{ n: number }> = ({ n }) => {
    const t = useT();
    const [open, setOpen] = useState(false);
    return (
        <HeartsInfoRoot>
            <Hearts n={n} />
            <HeartsHelpButton type="button" aria-expanded={open} aria-label="?" onClick={() => setOpen((v) => !v)}>
                ?
            </HeartsHelpButton>
            {open && <HeartsTip onClick={() => setOpen(false)}>{t("seriesHeartsHelp")}</HeartsTip>}
        </HeartsInfoRoot>
    );
};

// --- блок серії над полем (поруч з метою) ---

// Листівка біля поля - теж приколота кнопкою (нахил в інший бік, ніж завдання).
const SideBox = styled.div`
    position: relative;
    &:has(> [data-help]) {
        z-index: 5;
    }
    ${winterIciclesTop("left")}
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    padding: 20px 12px 12px;
    border-radius: 20px;
    --tilt: 2deg;
    transform: rotate(var(--tilt));
    transform-origin: 50% 0;

    background: rgba(255, 246, 230, 0.92);
    box-shadow: 0 8px 18px rgba(70, 40, 10, 0.18);
    color: #4a2c0c;
    font-size: 16px;
    font-weight: 800;
    text-align: center;
`;

// Стрілки біля лічильника: гортають незібрані листівки; крапочки - де ти в списку (вікно з 5).
const PickRow = styled.div`
    display: flex;
    align-items: center;
    justify-content: space-between;
    align-self: stretch;
    gap: 6px;
`;

const PickArrow = styled.button`
    flex: none;
    width: 34px;
    height: 34px;
    border: 2px solid rgba(200, 57, 44, 0.75);
    border-radius: 50%;
    background: rgba(255, 255, 255, 0.6);
    color: #c8392c;
    display: grid;
    place-items: center;
    padding: 0;
    cursor: pointer;

    &:hover {
        background: #fff;
    }
`;

const Dots = styled.span`
    display: flex;
    gap: 5px;
    align-items: center;

    i {
        width: 6px;
        height: 6px;
        border-radius: 50%;
        background: rgba(107, 63, 23, 0.25);
    }
    i[data-on] {
        width: 8px;
        height: 8px;
        background: #c8392c;
    }
`;

const PickDots: React.FC<{ count: number; index: number }> = ({ count, index }) => {
    const shown = Math.min(5, count);
    const start = Math.max(0, Math.min(index - 2, count - shown));
    return (
        <Dots aria-hidden="true">
            {Array.from({ length: shown }, (_, i) => (
                <i key={start + i} data-on={start + i === index ? "" : undefined} />
            ))}
        </Dots>
    );
};

export const SeriesBoardPanel: React.FC = () => {
    const t = useT();
    const s = useSeries();
    useSeriesSeason();
    const [help, setHelp] = useState(false);
    const choices = postcardChoices(s);
    const index = choices.indexOf(postcardOf(s.card, s).id);
    // Інша листівка - інший суперник: партія починається заново (серця не міняються).
    const flip = (delta: number) => {
        stepPostcard(delta);
        trackEvent("series_postcard_switch", { from: "board", postcard: postcardOf(getSeries().card).id });
        startSeriesGame();
    };
    return (
        <SideBox data-tour="series">
            <TaskCardPin aria-hidden="true" />
            <EdgeHelp type="button" $side="left" aria-expanded={help} aria-label="?" onClick={() => setHelp((v) => !v)}>
                ?
            </EdgeHelp>
            <PostcardView card={s.card} opened={s.opened} size={190} label={postcardName(s.card, t)} />
            {/* Крапочки - між стрілками, лічильник - під ними. */}
            {choices.length > 1 && (
                <PickRow>
                    <PickArrow type="button" onClick={() => flip(-1)} aria-label={t("seriesAlbumPrev")}>
                        <Chevron dir="left" />
                    </PickArrow>
                    <PickDots count={choices.length} index={index} />
                    <PickArrow type="button" onClick={() => flip(1)} aria-label={t("seriesAlbumNext")}>
                        <Chevron dir="right" />
                    </PickArrow>
                </PickRow>
            )}
            <span>
                {s.opened} / {SERIES_STEPS}
            </span>
            <Hearts n={s.hearts} size={22} />
            {help && <TaskHelp data-help onClick={() => setHelp(false)}>{t("seriesPostcardHelp")}</TaskHelp>}
        </SideBox>
    );
};

// Назва колекції поточної листівки - над полем (у смузі, де від 800px є місце).
const AlbumTitle = styled.div`
    display: none;
    align-self: center;
    font-family: var(--font-heading);
    font-size: 22px;
    font-weight: 900;
    color: #6b3f17;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    text-shadow: 0 1px 0 rgba(255, 255, 255, 0.7);

    @media (min-width: 800px) {
        display: block;
    }
`;

export const SeriesAlbumTitle: React.FC = () => {
    const t = useT();
    const s = useSeries();
    useSeriesSeason();
    const deck = deckOf(postcardOf(s.card, s).id) ?? "beach";
    return <AlbumTitle>{t(ALBUM_TITLE[deck])}</AlbumTitle>;
};

// --- телефон: обидва папірці (завдання й листівка) в ряд над полем, теж приколоті ---

const MiniRow = styled.div`
    flex: 1 1 0;
    min-width: 0;
    display: flex;
    align-items: stretch;
    gap: 12px;
    padding: 10px 2px 0;
`;

const MiniNote = styled.div<{ $tilt: number }>`
    position: relative;
    min-width: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 2px;
    padding: 13px 8px 7px;
    border-radius: 6px;
    background: linear-gradient(170deg, #fffdf7, #fbf1dc);
    box-shadow:
        0 6px 14px rgba(101, 72, 35, 0.22),
        0 2px 0 rgba(190, 150, 90, 0.25);
    color: #4a2c0c;
    text-align: center;
    --tilt: ${({ $tilt }) => $tilt}deg;
    transform: rotate(var(--tilt));
    transform-origin: 50% 0;
`;

const MiniTask = styled(MiniNote)`
    flex: 1 1 0;
    ${winterIciclesTop("left")}
`;

const MiniCard = styled(MiniNote)`
    flex: 1 1 0;
    ${winterIciclesTop("right")}
`;

const MiniTitle = styled.b`
    max-width: 100%;
    font-family: var(--font-heading);
    font-size: 16px;
    line-height: 1.1;
    overflow: hidden;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
`;

const MiniChips = styled.div`
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 4px;
    margin-top: 2px;

    & > span {
        font-size: 12px;
        padding: 1px 7px 1px 4px;
    }
`;

export const SeriesMiniNotes: React.FC = () => {
    const t = useT();
    const s = useSeries();
    const next = seriesStep(s.card, s.opened);
    const name = postcardName(s.card, t);
    return (
        <MiniRow>
            <MiniTask $tilt={-1.5} data-tour="series">
                <TaskCardPin aria-hidden="true" />
                <TaskLabel>{t("seriesTaskLabel")}</TaskLabel>
                <MiniTitle title={name}>{name}</MiniTitle>
                <TaskOpp>{t("seriesProgress", { n: String(s.opened + 1), total: String(SERIES_STEPS) })}</TaskOpp>
                <MiniChips title={stepSpec(next, t)}>
                    <TaskChip>
                        <ModIcon id={next.modifier ?? null} size={15} />
                        {next.modifier ? t(`modifier_${next.modifier}` as Parameters<T>[0]) : t("modifier_none")}
                    </TaskChip>
                    <TaskChip style={{ paddingLeft: 7 }}>{t(`difficulty_${next.difficulty}` as Parameters<T>[0])}</TaskChip>
                </MiniChips>
            </MiniTask>
            <MiniCard $tilt={2} data-tour="series">
                <TaskCardPin aria-hidden="true" />
                <PostcardView card={s.card} opened={s.opened} size={104} label={name} />
                <TaskOpp>
                    {s.opened} / {SERIES_STEPS}
                </TaskOpp>
                <Hearts n={s.hearts} size={14} />
            </MiniCard>
        </MiniRow>
    );
};

// --- завдання серії: квадратний папірець, приколотий кнопкою (поруч із листівкою біля поля) ---

const TaskCardRoot = styled.div`
    position: relative;
    &:has(> [data-help]) {
        z-index: 5;
    }
    ${winterIciclesTop("right")}
    width: 190px;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
    padding: 26px 12px 14px;
    border-radius: 6px;
    background: linear-gradient(170deg, #fffdf7, #fbf1dc);
    box-shadow:
        0 10px 20px rgba(101, 72, 35, 0.22),
        0 2px 0 rgba(190, 150, 90, 0.25);
    color: #4a2c0c;
    text-align: center;
    --tilt: -2deg;
    transform: rotate(var(--tilt));
    transform-origin: 50% 0;


    /* Загнутий нижній правий куточок паперу. */
    &::after {
        content: "";
        position: absolute;
        right: 0;
        bottom: 0;
        width: 18px;
        height: 18px;
        border-radius: 0 0 6px 0;
        background: linear-gradient(135deg, rgba(220, 190, 140, 0.55) 50%, transparent 50%);
    }
`;

const TaskCardPin = styled.i`
    position: absolute;
    left: 50%;
    top: -9px;
    width: 22px;
    height: 22px;
    margin-left: -11px;
    border-radius: 50%;
    background: radial-gradient(circle at 35% 30%, #ff8a7a, #d23a2a 55%, #9e2216);
    box-shadow: 0 4px 4px rgba(80, 20, 10, 0.35);

    &::after {
        content: "";
        position: absolute;
        left: 5px;
        top: 4px;
        width: 7px;
        height: 5px;
        border-radius: 50%;
        background: rgba(255, 255, 255, 0.75);
    }
`;

const TaskCorner = styled.button<{ $side: "left" | "right" }>`
    position: absolute;
    top: 8px;
    ${({ $side }) => $side}: 8px;
    width: 26px;
    height: 26px;
    display: grid;
    place-items: center;
    padding: 0;
    border: 0;
    border-radius: 50%;
    background: #f1e2c4;
    box-shadow: inset 0 -2px 0 rgba(150, 100, 40, 0.25);
    color: #6a4520;
    font-size: 15px;
    font-weight: 900;
    cursor: pointer;

    &:hover {
        background: #ead39f;
    }
`;

// "?" на краєчку листівки (як бейджі на кнопках) - поверх картинки.
const EdgeHelp = styled(TaskCorner)`
    top: -10px;
    left: -10px;
    z-index: 3;
    box-shadow:
        0 3px 6px rgba(70, 40, 10, 0.25),
        inset 0 -2px 0 rgba(150, 100, 40, 0.25);
`;

// Пояснення з «?» - поверх свого ж папірця (у його межах): не ховається під сусіднім і не
// вилазить за низ екрана (у фреймі порталу від цього з'являвся скрол).
const TaskHelp = styled.div`
    position: absolute;
    inset: 30px 6px 6px;
    display: flex;
    align-items: center;
    overflow: auto;
    padding: 10px 12px;
    border-radius: 12px;
    background: rgba(74, 44, 12, 0.96);
    color: #fff6e6;
    font-size: 13px;
    font-weight: 600;
    line-height: 1.3;
    text-align: left;
    z-index: 3;
    cursor: pointer;
`;

const TaskLabel = styled.span`
    font-size: 12px;
    font-weight: 800;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: #a0743c;
`;

const TaskTitle = styled.b`
    font-family: var(--font-heading);
    font-size: 21px;
    line-height: 1.1;
    color: #4a2c0c;
`;

const TaskOpp = styled.span`
    font-size: 13px;
    font-weight: 700;
    color: #7a5326;
`;

// Що зробити: одним рядком під назвою листівки.
const TaskGoal = styled.span`
    margin: 2px 0 4px;
    font-size: 13px;
    font-weight: 600;
    line-height: 1.25;
    color: #5b3f22;
`;

// Правила суперника: модифікатор і складність бота - відділено пунктиром.
const TaskRules = styled.div`
    align-self: stretch;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
    padding-top: 7px;
    border-top: 1.5px dashed rgba(160, 116, 60, 0.4);
`;

const TaskChip = styled.span`
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 2px 9px 2px 5px;
    border-radius: 999px;
    background: #f3e3c3;
    font-size: 13px;
    font-weight: 800;
    color: #5b3f22;
`;

export const SeriesTaskCard: React.FC = () => {
    const t = useT();
    const s = useSeries();
    const [help, setHelp] = useState(false);
    const next = seriesStep(s.card, s.opened);
    return (
        <TaskCardRoot data-tour="series">
            <TaskCardPin aria-hidden="true" />
            <TaskCorner type="button" $side="left" aria-expanded={help} aria-label="?" onClick={() => setHelp((v) => !v)}>
                ?
            </TaskCorner>
            <TaskLabel>{t("seriesTaskLabel")}</TaskLabel>
            <TaskTitle>{postcardName(s.card, t)}</TaskTitle>
            <TaskGoal>{t(next.goal === "survive" ? "seriesTaskGoalMaster" : "seriesTaskGoal")}</TaskGoal>
            <TaskRules title={stepSpec(next, t)}>
                <TaskOpp>{t("seriesProgress", { n: String(s.opened + 1), total: String(SERIES_STEPS) })}</TaskOpp>
                <TaskChip>
                    <ModIcon id={next.modifier ?? null} size={18} />
                    {next.modifier ? t(`modifier_${next.modifier}` as Parameters<T>[0]) : t("modifier_none")}
                </TaskChip>
                <TaskChip style={{ paddingLeft: 9 }}>{t(`difficulty_${next.difficulty}` as Parameters<T>[0])}</TaskChip>
            </TaskRules>
            {help && <TaskHelp data-help onClick={() => setHelp(false)}>{t("seriesHomeText")}</TaskHelp>}
        </TaskCardRoot>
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

const ALBUM_GAP = 8;

const AlbumGrid = styled.div<{ $cols: number; $tile: number }>`
    display: grid;
    grid-template-columns: repeat(${({ $cols }) => $cols}, ${({ $tile }) => $tile}px);
    justify-content: center;
    gap: ${ALBUM_GAP}px;
    margin: 8px 0 14px;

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

// Плитка альбому: незібрана листівка - під накриттями, як у грі (виграні клітинки відкриті).
const AlbumTile = styled.button<{ $current: boolean }>`
    position: relative;
    border-radius: 10px !important;
    outline: ${({ $current }) => ($current ? "3px solid #1f8a9e" : "none")};
    outline-offset: 2px;
    transition: transform 0.15s ease;

    &:hover {
        transform: translateY(-2px);
    }
`;

const TileBadge = styled.span<{ $current?: boolean }>`
    position: absolute;
    left: 50%;
    bottom: -6px;
    transform: translateX(-50%);
    padding: 1px 8px;
    border-radius: 999px;
    background: ${({ $current }) => ($current ? "#1f8a9e" : "#6b3f17")};
    color: #fff6e6;
    font-size: 11px;
    font-weight: 800;
    white-space: nowrap;
    pointer-events: none;
`;

const ViewerRow = styled.div`
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 10px;
`;

const ArrowButton = styled.button`
    flex: none;
    width: 44px;
    height: 44px;
    border: 0;
    border-radius: 50%;
    background: rgba(139, 101, 60, 0.16);
    color: #6b3f17;
    display: grid;
    place-items: center;
    cursor: pointer;

    &:hover {
        background: rgba(139, 101, 60, 0.3);
    }
`;

const ViewerNote = styled.p`
    margin: 12px 0 14px;
    font-weight: 700;
    color: #6b4a25;
`;

const Chevron = ({ dir }: { dir: "left" | "right" }) => (
    <svg width={22} height={22} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d={dir === "left" ? "M15 5l-7 7 7 7" : "M9 5l7 7-7 7"} />
    </svg>
);


// Широке вікно альбому: усі розділи видно одразу, без прокрутки (розмір плиток підбирає useAlbumLayout).
// Водяні знаки тла альбому - свої для кожної колекції (ледь помітні контурні малюнки плиткою).
// Малюнки по центру (0,0), ~50px. Плитка 360px: 3×3 комірки, у кожній малюнок зі зсувом, поворотом
// і розміром від сталого псевдовипадку - виглядає вільно розкиданим, але однаково при кожному відкритті.
const MARK_ICONS: Record<PostcardDeck, string[]> = {
    // сніжинка, ялинка, кулька, зірка, льодяник
    xmas: [
        "<path d='M0-22V22M-19-11 19 11M-19 11 19-11M-5-17 0-12 5-17M-5 17 0 12 5 17'/>",
        "<path d='M0-42l-22 30h12l-18 24h14l-16 22h60l-16-22h14l-18-24h12zM0 34v10'/>",
        "<circle r='18'/><path d='M-6-18v-6h12v6M-14-4c8 5 20 5 28 0'/>",
        "<path d='M0-22l6 13 14 2-10 10 2 14-12-7-12 7 2-14-10-10 14-2z'/>",
        "<path d='M-10 22v-30a10 10 0 0 1 20 0'/>",
    ],
    // мушля, пальма, морська зірка, хвилі, сонце
    beach: [
        "<path d='M-26 18c0-22 16-36 26-36s26 14 26 36zM0-18v36M-12-14l6 32M12-14l-6 32'/>",
        "<path d='M14 34c2-28-4-50-14-66M0-32c-14-4-28 2-34 12M0-32c12-10 28-10 36 0M0-32c-4 14 0 26 8 32M0-32c14 2 24 12 26 24'/>",
        "<path d='M0-20l7 15 16 1-12 11 4 16-15-9-15 9 4-16-12-11 16-1z'/>",
        "<path d='M-30-8c10-8 20-8 30 0s20 8 30 0M-30 8c10-8 20-8 30 0s20 8 30 0'/>",
        "<circle r='10'/><path d='M0-18v-5M0 18v5M-18 0h-5M18 0h5M-13-13l-3-3M13 13l3 3M-13 13l-3 3M13-13l3-3'/>",
    ],
    // літачок, компас, глобус, мітка на мапі, валіза
    travel: [
        "<path d='M-30 2l60-22-14 40-12-12-12 10 2-16zM4 8l26-28'/>",
        "<circle r='24'/><path d='M0-14l6 14-6 14-6-14z'/>",
        "<circle r='26'/><ellipse rx='11' ry='26'/><path d='M-26 0h52M-22-13h44M-22 13h44'/>",
        "<path d='M0 32c-14-18-22-30-22-42a22 22 0 0 1 44 0c0 12-8 24-22 42z'/><circle cy='-10' r='7'/>",
        "<path d='M-20-13h40v34h-40zM-8-13v-8h16v8M-20 3h40'/>",
    ],
};
const MARK_TILE = 360;
const marksFor = (deck: PostcardDeck): string => {
    const icons = MARK_ICONS[deck];
    let seed = deck.length * 7919 + deck.charCodeAt(0);
    const rnd = () => {
        seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
        return seed / 4294967296;
    };
    const cell = MARK_TILE / 3;
    const body = Array.from({ length: 9 }, (_, i) => {
        const x = (i % 3) * cell + cell / 2 + (rnd() - 0.5) * 50;
        const y = Math.floor(i / 3) * cell + cell / 2 + (rnd() - 0.5) * 50;
        const rot = Math.round((rnd() - 0.5) * 60);
        const scale = (0.5 + rnd() * 0.3).toFixed(2);
        const icon = icons[Math.floor(rnd() * icons.length)];
        return `<g transform='translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${rot}) scale(${scale})'>${icon}</g>`;
    }).join("");
    return svgUrl(
        `<svg xmlns='http://www.w3.org/2000/svg' width='${MARK_TILE}' height='${MARK_TILE}' viewBox='0 0 ${MARK_TILE} ${MARK_TILE}' fill='none' stroke='#8b5a2b' stroke-opacity='0.13' stroke-width='2.4' stroke-linecap='round' stroke-linejoin='round'><style>*{vector-effect:non-scaling-stroke}</style>${body}</svg>`
    );
};
const ALBUM_MARKS: Record<PostcardDeck, string> = { xmas: marksFor("xmas"), beach: marksFor("beach"), travel: marksFor("travel") };

const AlbumCard = styled(ModalCard)<{ $deck: PostcardDeck }>`
    width: min(calc(100vw - 24px), 980px);
    max-height: none;
    overflow: visible;
    background:
        ${({ $deck }) => ALBUM_MARKS[$deck]} 0 0 / ${MARK_TILE}px ${MARK_TILE}px repeat,
        linear-gradient(160deg, #fff6e6 0%, #f7e6c4 100%);
`;


// Колонки й розмір плиток для однієї колекції: великі плитки, рядів скільки треба - решта
// прокручується всередині вікна (AlbumScroll).
const useAlbumLayout = () => {
    const measure = () => {
        const vw = typeof window === "undefined" ? 1024 : window.innerWidth;
        const cols = vw >= 820 ? 6 : vw >= 560 ? 5 : vw >= 400 ? 4 : 3;
        const pad = vw <= 480 ? 36 : 48;
        const byWidth = (Math.min(vw - 24, 900) - pad - 12 - (cols - 1) * ALBUM_GAP) / cols;
        return { cols, tile: Math.floor(Math.max(64, Math.min(132, byWidth))) };
    };
    const [layout, setLayout] = useState(measure);
    useEffect(() => {
        const update = () => setLayout(measure());
        update();
        window.addEventListener("resize", update);
        return () => window.removeEventListener("resize", update);
    }, []);
    return layout;
};

const AlbumScroll = styled.div`
    max-height: calc(100dvh - 220px);
    overflow-y: auto;
    padding: 4px 6px 4px 0;
`;

const AlbumTabs = styled.div`
    display: flex;
    justify-content: center;
    flex-wrap: wrap;
    gap: 8px;
    margin: 0 0 14px;
`;

const AlbumTab = styled.button<{ $active: boolean }>`
    display: inline-flex;
    align-items: baseline;
    gap: 6px;
    padding: 8px 16px;
    border: 0;
    border-radius: 999px;
    background: ${({ $active }) => ($active ? "#6b3f17" : "#efdec1")};
    color: ${({ $active }) => ($active ? "#fff6e6" : "#6b4a25")};
    font-size: 15px;
    font-weight: 800;
    cursor: pointer;

    small {
        font-size: 12px;
        font-weight: 700;
        opacity: 0.8;
    }

    &:hover {
        background: ${({ $active }) => ($active ? "#6b3f17" : "#e5cfab")};
    }
`;

// Готовий малюнок листівки (без накриттів) - для альбому.
const PostcardPicture: React.FC<{ postcard: Postcard; size: number; label?: string }> = ({ postcard, size, label }) => (
    <Frame $size={size} role="img" aria-label={label}>
        <Picture $src={postcardSrc(postcard)} />
    </Frame>
);

const ALBUM_TITLE: Record<PostcardDeck, "seriesAlbumXmas" | "seriesAlbumBeach" | "seriesAlbumTravel"> = {
    xmas: "seriesAlbumXmas",
    beach: "seriesAlbumBeach",
    travel: "seriesAlbumTravel",
};

// Альбом: усі листівки колекцій. Незібрані - під накриттями з виграними клітинками; клік відкриває
// перегляд зі стрілками, звідки будь-яку незібрану можна почати (чи продовжити) збирати.
export const SeriesAlbum: React.FC<{ onClose: () => void; onPlay?: (mode: DailyMode) => void }> = ({ onClose, onPlay }) => {
    const t = useT();
    const s = useSeries();
    const season = useSeriesSeason();
    const [view, setView] = useState<number | null>(null);
    const got = collectedIds(s);
    const currentId = postcardOf(s.card, s).id;
    // Колода сезону - першою. Старі (SVG) листівки - у пляжному розділі, лише якщо зібрані.
    const decks: PostcardDeck[] = season === "xmas" ? ["xmas", "beach", "travel"] : ["beach", "travel", "xmas"];
    const cardsOf = (deck: PostcardDeck) => (deck === "beach" ? [...DECKS.beach, ...LEGACY_POSTCARDS.filter((card) => got.has(card.id))] : DECKS[deck]);
    const { cols, tile } = useAlbumLayout();
    const [tab, setTab] = useState<PostcardDeck>(decks[0]);
    const cards = cardsOf(tab);
    const flip = (delta: number) => setView((i) => (i === null ? i : (i + delta + cards.length) % cards.length));
    useEffect(() => {
        if (view === null) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "ArrowLeft") flip(-1);
            else if (e.key === "ArrowRight") flip(1);
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [view, cards.length]);
    const viewed = view === null ? null : cards[view];
    const viewerSize = typeof window === "undefined" ? 260 : Math.max(150, Math.min(280, window.innerHeight - 300, window.innerWidth - 150));
    const play = (id: string) => {
        if (!onPlay) return;
        selectPostcard(id);
        trackEvent("series_album_play", { postcard: id, opened: openedOf(id, getSeries()) });
        setView(null);
        onClose();
        startSeriesGame(onPlay);
    };
    // У body: усередині прокручуваної панелі меню fixed-вікно центрувалось би по панелі (і ховалось під вкладками).
    return createPortal(
        <>
            <Overlay onClick={onClose} style={{ zIndex: 1600 }} />
            <AlbumCard $deck={tab} role="dialog" aria-modal="true" aria-labelledby="series-album-title" style={{ zIndex: 1601, textAlign: "center" }}>
                <ModalCloseButton type="button" onClick={onClose} aria-label={t("close")}>
                    <IconClose size={16} />
                </ModalCloseButton>
                <h2 id="series-album-title" style={{ margin: "0 40px 12px" }}>
                    {t("seriesAlbum")}
                </h2>
                <AlbumTabs role="tablist">
                    {decks.map((deck) => (
                        <AlbumTab
                            key={deck}
                            type="button"
                            role="tab"
                            aria-selected={tab === deck}
                            $active={tab === deck}
                            onClick={() => {
                                setTab(deck);
                                setView(null);
                            }}
                        >
                            {t(ALBUM_TITLE[deck])}
                            <small>{t("seriesAlbumProgress", { n: String(DECKS[deck].filter((card) => got.has(card.id)).length), total: String(DECKS[deck].length) })}</small>
                        </AlbumTab>
                    ))}
                </AlbumTabs>
                <AlbumScroll role="tabpanel">
                    <AlbumGrid $cols={cols} $tile={tile}>
                        {cards.map((card, i) => {
                            const name = postcardNameById(card.id, t);
                            const collected = got.has(card.id);
                            const opened = openedOf(card.id, s);
                            const current = !collected && card.id === currentId;
                            return (
                                <AlbumTile key={card.id} type="button" $current={current} onClick={() => setView(i)} title={name}>
                                    {collected ? (
                                        <PostcardPicture postcard={card} size={tile} label={name} />
                                    ) : (
                                        <PostcardCover postcard={card} opened={opened} size={tile} label={name} />
                                    )}
                                    {current ? (
                                        <TileBadge $current>
                                            {opened}/{SERIES_STEPS}
                                        </TileBadge>
                                    ) : (
                                        !collected && opened > 0 && (
                                            <TileBadge>
                                                {opened}/{SERIES_STEPS}
                                            </TileBadge>
                                        )
                                    )}
                                </AlbumTile>
                            );
                        })}
                    </AlbumGrid>
                </AlbumScroll>
            </AlbumCard>
            {viewed && (
                <>
                    <Overlay onClick={() => setView(null)} style={{ zIndex: 1602 }} />
                    <FitModalCard
                        role="dialog"
                        aria-modal="true"
                        aria-label={postcardNameById(viewed.id, t)}
                        style={{ zIndex: 1603, textAlign: "center", width: "min(94vw, 460px)" }}
                    >
                        <ModalCloseButton type="button" onClick={() => setView(null)} aria-label={t("close")}>
                            <IconClose size={16} />
                        </ModalCloseButton>
                        <h2 style={{ margin: "0 40px 14px" }}>{postcardNameById(viewed.id, t)}</h2>
                        <ViewerRow>
                            <ArrowButton type="button" onClick={() => flip(-1)} aria-label={t("seriesAlbumPrev")}>
                                <Chevron dir="left" />
                            </ArrowButton>
                            {got.has(viewed.id) ? (
                                <PostcardPicture postcard={viewed} size={viewerSize} />
                            ) : (
                                <PostcardCover postcard={viewed} opened={openedOf(viewed.id, s)} size={viewerSize} />
                            )}
                            <ArrowButton type="button" onClick={() => flip(1)} aria-label={t("seriesAlbumNext")}>
                                <Chevron dir="right" />
                            </ArrowButton>
                        </ViewerRow>
                        {got.has(viewed.id) ? (
                            <ViewerNote>{t("seriesAlbumCollected")}</ViewerNote>
                        ) : (
                            <>
                                <ViewerNote>
                                    {viewed.id === currentId ? `${t("seriesAlbumCurrent")} · ` : ""}
                                    {t("seriesAlbumOpened", { n: String(openedOf(viewed.id, s)), total: String(SERIES_STEPS) })}
                                </ViewerNote>
                                {onPlay && (
                                    <GameButton tone="primary" size="lg" block attract onClick={() => play(viewed.id)}>
                                        {openedOf(viewed.id, s) > 0 ? t("seriesAlbumResume") : t("seriesAlbumPlay")}
                                    </GameButton>
                                )}
                            </>
                        )}
                    </FitModalCard>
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
                <HeartsInfo n={s.hearts} />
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
            {album && <SeriesAlbum onClose={() => setAlbum(false)} onPlay={onPlay} />}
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

const CoinsNote = styled.p<{ $short: boolean }>`
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    margin: -4px 0 2px;
    font-size: 14px;
    font-weight: 700;
    color: ${({ $short }) => ($short ? "#c8392c" : "#7a5326")};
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
                if (name === "series_game_started") {
                    gameBase = snapshotRewards();
                    // Серця скінчились раніше (гравець пішов у меню з рятівного вікна) - листівка не
                    // скинута, тож замість партії знову рятівне вікно.
                    const s = getSeries();
                    if (s.hearts === 0) setRes({ view: "lost", card: s.card, opened: s.opened });
                }
                const run = getDailyRun();
                if (!run || run.kind !== "series" || run.finished || name !== "game_finished") return;
                const outcome = params?.result === "win" ? "win" : params?.result === "draw" ? "draw" : "lose";
                const before = getSeries();
                const step = before.opened + 1;
                const got = recordSeriesGame(outcome);
                setDailyRun({ ...run, finished: true });
                const moves = typeof params?.moves === "number" ? params.moves : 0;
                // Подія прогресу (Playgama/аналітика): суперник = крок листівки.
                trackEvent(got.kind === "win" ? "progression_completed" : outcome === "lose" ? "progression_failed" : "progression_draw", {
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
                        // Нічия з майстром зарахована як перемога - і картка показує перемогу.
                        result: got.kind === "win" ? "win" : outcome,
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
        // Невисокий фрейм порталу: менша листівка, щоб вікно не скролилось.
        const lowScreen = typeof window !== "undefined" && window.innerHeight < 820;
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
        // Кінець серії (меню / почати заново) - тут App показує рекламу між партіями. Меню листівку
        // НЕ скидає: серця лишаються на нулі, і наступний старт серії знову відкриє це вікно.
        const finish = (then: () => void) => () => {
            trackEvent("series_finished", { result: "lost", card: res.card, step: res.opened + 1 });
            then();
        };
        // "Почати заново" (скидає відкриті шматочки) - лише коли продовжити нічим: ні реклами, ні монет.
        const stuck = !rewarded && !canCoins;
        return (
            <>
                <Overlay style={{ zIndex: 1600 }} />
                <FitModalCard role="dialog" aria-modal="true" aria-labelledby="series-lost-title" style={{ zIndex: 1601, textAlign: "center" }}>
                    <Eyebrow>{t("seriesCardName", { name: postcardName(res.card, t) })}</Eyebrow>
                    <h2 id="series-lost-title" style={{ margin: "6px 0 12px", color: "#c8392c" }}>
                        {t("seriesLostTitle")}
                    </h2>
                    <ResultBox>
                        <PostcardView card={res.card} opened={res.opened} size={lowScreen ? 120 : 170} label={postcardName(res.card, t)} />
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
                            {t("seriesContinueCoins", { n: String(SERIES_CONTINUE_PRICE), h: String(SERIES_HEARTS) })}
                        </GameButton>
                        {/* Скільки монет є - і чи вистачає (інакше кнопка вище неактивна). */}
                        <CoinsNote $short={!canCoins}>
                            <Coin size={16} />
                            {canCoins
                                ? t("seriesCoinsHave", { n: String(wallet.coins) })
                                : t("seriesCoinsShort", { have: String(wallet.coins), n: String(SERIES_CONTINUE_PRICE) })}
                        </CoinsNote>
                        {stuck && (
                            <GameButton
                                size="md"
                                block
                                disabled={busy}
                                onClick={finish(() => {
                                    restartCard();
                                    play();
                                })}
                            >
                                {t("seriesRestart")}
                            </GameButton>
                        )}
                        <GameButton size="md" block disabled={busy} onClick={finish(toMenu)}>
                            {t("backToMenu")}
                        </GameButton>
                    </RescueActions>
                </FitModalCard>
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
                        <PostcardView card={res.card} opened={SERIES_STEPS} size={190} label={postcardName(res.card, t)} celebrate />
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
