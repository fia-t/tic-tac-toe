"use client";
import React, { useEffect, useRef, useState } from "react";
import styled, { keyframes } from "styled-components";
import { BEACH_FX, splash } from "@game/lib/celebrate";

// Кожна фішка отримує свій власний "почерк" - трохи інший кут падіння,
// горизонтальний зсув і кут спокою, - щоб розстановка не виглядала штамповано.
const randRange = (min: number, max: number) => Math.random() * (max - min) + min;

// Єдина анімація трансформацій фішки: падіння (гравітація) -> удар (сплющення) ->
// відскок (пружина) -> усадка з поворотом до кута спокою -> згасаюче похитування.
// animation-timing-function всередині кожного кадру задає окрему криву для
// свого відрізка (CSS дозволяє це робити для одного @keyframes).
const fallAndSettle = keyframes`
    0% {
        opacity: 0;
        transform: translate(calc(var(--tx) * 1px), -35px) rotate(calc(var(--rot-start) * 1deg)) scale(1.15);
        animation-timing-function: cubic-bezier(0.55, 0.055, 0.675, 0.19);
    }
    28% {
        opacity: 1;
        transform: translate(calc(var(--tx) * 1px), 3px) rotate(calc(var(--rot-start) * 1deg)) scaleX(1.06) scaleY(0.88);
        animation-timing-function: cubic-bezier(0.34, 1.56, 0.64, 1);
    }
    41% {
        transform: translate(calc(var(--tx) * 1px), -6px) rotate(calc(var(--rot-start) * 1deg)) scale(1.03);
        animation-timing-function: cubic-bezier(0.22, 1, 0.36, 1);
    }
    50% {
        transform: translate(calc(var(--tx) * 1px), 0) rotate(calc(var(--rot-rest) * 1deg)) scale(1);
        animation-timing-function: ease-in-out;
    }
    71% {
        transform: translate(calc(var(--tx) * 1px), 0) rotate(calc((var(--rot-rest) + 2) * 1deg)) scale(1);
        animation-timing-function: ease-in-out;
    }
    84% {
        transform: translate(calc(var(--tx) * 1px), 0) rotate(calc((var(--rot-rest) - 1) * 1deg)) scale(1);
        animation-timing-function: ease-in-out;
    }
    94% {
        transform: translate(calc(var(--tx) * 1px), 0) rotate(calc((var(--rot-rest) + 0.5) * 1deg)) scale(1);
        animation-timing-function: ease-out;
    }
    100% {
        transform: translate(calc(var(--tx) * 1px), 0) rotate(calc(var(--rot-rest) * 1deg)) scale(1);
    }
`;

// Кругова хвиля - з'являється рівно в момент удару фішки об дошку.
const ripplePulse = keyframes`
    0% { opacity: 0.35; transform: translateX(-50%) scale(0.4); }
    100% { opacity: 0; transform: translateX(-50%) scale(1.5); }
`;

// Пульс фішок переможної лінії - стартує після того, як фішка "сіла" (680 мс),
// три рази, і лишає золоте світіння, доки гравець не почне нову партію.
const winPulse = keyframes`
    0%, 100% { transform: scale(1); }
    50% { transform: scale(1.14); }
`;

// Подвійне світіння: щільне біле ядро читається навіть на світлих/жовтих фонах тем,
// золотий ореол - на темних (у зимовому скіні - блакитний, див. themeFxStyles).
export const winGlow =
    "drop-shadow(0 0 4px rgba(255, 255, 255, 1)) drop-shadow(0 0 10px var(--win-glow-a, rgba(255, 210, 60, 1))) drop-shadow(0 0 20px var(--win-glow-b, rgba(255, 170, 20, 0.9)))";

// Обгортка для будь-якого елемента переможної лінії (напр. результат міні-поля в Ultimate).
export const WinningHighlight = styled.div<{ $active: boolean }>`
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    height: 100%;
    ${({ $active }) => ($active ? `filter: ${winGlow};` : "")}
    animation: ${({ $active }) => ($active ? winPulse : "none")} 520ms ease-in-out 700ms 3;

    @media (prefers-reduced-motion: reduce) {
        animation: none;
    }
`;

const reducedFade = keyframes`
    0% { opacity: 0; transform: scale(0.9); }
    100% { opacity: 1; transform: scale(1); }
`;

const PieceWrapper = styled.div<{ $tx: number; $rotStart: number; $rotRest: number; $winning: boolean }>`
    position: relative;
    ${({ $winning }) => ($winning ? `filter: ${winGlow};` : "")}
    animation: ${({ $winning }) => ($winning ? winPulse : "none")} 520ms ease-in-out 700ms 3;

    @media (prefers-reduced-motion: reduce) {
        animation: none;
    }

    width: 70%;
    height: 70%;
    display: flex;
    align-items: center;
    justify-content: center;
    --tx: ${(p) => p.$tx};
    --rot-start: ${(p) => p.$rotStart};
    --rot-rest: ${(p) => p.$rotRest};
`;

const PieceRipple = styled.div`
    position: absolute;
    left: 50%;
    bottom: 12%;
    width: 58%;
    height: 58%;
    border-radius: 50%;
    border: 2px solid rgba(255, 255, 255, 0.55);
    opacity: 0;
    transform: translateX(-50%) scale(0.4);
    animation: ${ripplePulse} 300ms ease-out 190ms forwards;
    pointer-events: none;

    @media (prefers-reduced-motion: reduce) {
        animation: none;
        display: none;
    }
`;

const PieceImg = styled.img`
    position: relative;
    width: 100%;
    height: 100%;
    object-fit: contain;
    will-change: transform, opacity;
    animation: ${fallAndSettle} 680ms both;

    @media (prefers-reduced-motion: reduce) {
        animation: ${reducedFade} 150ms ease-out both;
    }
`;

type GamePieceProps = {
    src: string;
    alt?: string;
    className?: string;
    // Фішка входить у виграшну лінію - світиться й пульсує.
    winning?: boolean;
    // Зникаючі фішки: ця фішка зникне наступним ходом свого власника.
    fading?: boolean;
};

// Обгортка над маркером X/O (яким би не було зображення теми) - додає
// "тактильну" анімацію розстановки: падіння, удар, відскок, усадку й
// коротке похитування, без жодного зсуву макета (лише transform/opacity).
export const GamePiece: React.FC<GamePieceProps> = ({ src, alt = "marker", className, winning = false, fading = false }) => {
    const [random] = useState(() => ({
        tx: randRange(-4, 4),
        rotStart: randRange(-12, 12),
        rotRest: randRange(-7, 7),
    }));
    // Білд CrazyGames: у момент удару об поле (28% з 680 мс) - бризки піску з-під фішки.
    const ref = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (!BEACH_FX) return;
        const timer = setTimeout(() => {
            const rect = ref.current?.getBoundingClientRect();
            if (rect && rect.width > 0) splash(rect.left + rect.width / 2, rect.top + rect.height / 2, rect.width);
        }, 190);
        return () => clearTimeout(timer);
    }, []);

    return (
        <PieceWrapper ref={ref} className={className} $tx={random.tx} $rotStart={random.rotStart} $rotRest={random.rotRest} $winning={winning} style={fading ? { opacity: 0.4, filter: "grayscale(0.5)" } : undefined}>
            <PieceRipple />
            <PieceImg src={src} alt={alt} draggable={false} />
        </PieceWrapper>
    );
};
