"use client";
import React, { useEffect } from "react";
import styled, { createGlobalStyle, keyframes } from "styled-components";
import { Container } from "@game/components/gameStyles";
import { addGameEventListener } from "@game/lib/firebase";
import { BEACH_FX, confetti } from "@game/lib/celebrate";
import { playSound } from "@game/lib/sound";

// Живий пляж за грою (лише білд CrazyGames, див. BEACH_FX): небо із сонцем, хмари й чайки,
// море з хвилями й пісок унизу, пальми по краях на широкому екрані. Окремий шар позаду
// Container (position: fixed), тож розкладка гри не змінюється. Перемога - конфеті й звук.

const svg = (body: string, w: number, h: number) =>
    `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">${body}</svg>`)}")`;

// Смуга хвилі, що безшовно повторюється по горизонталі (ширина 400).
const wave = (fill: string, crest: number, foam = false) =>
    svg(
        `<path d="M0 ${crest} C 50 ${crest - 14}, 100 ${crest - 14}, 150 ${crest} S 250 ${crest + 14}, 300 ${crest} S 375 ${crest - 10}, 400 ${crest} V 80 H 0 Z" fill="${fill}"/>` +
            (foam
                ? `<path d="M0 ${crest} C 50 ${crest - 14}, 100 ${crest - 14}, 150 ${crest} S 250 ${crest + 14}, 300 ${crest} S 375 ${crest - 10}, 400 ${crest}" fill="none" stroke="rgba(255,255,255,.75)" stroke-width="3" stroke-linecap="round"/>`
                : ""),
        400,
        80
    );
const WAVE_BACK = wave("#5cc4e0", 26);
const WAVE_MID = wave("#2fa6cf", 30, true);
const WAVE_FRONT = wave("#f3dcae", 40, true);

const CLOUD = svg(
    `<g fill="#fff"><ellipse cx="60" cy="42" rx="44" ry="20"/><ellipse cx="95" cy="30" rx="34" ry="24"/><ellipse cx="128" cy="44" rx="36" ry="18"/><rect x="30" y="40" width="130" height="22" rx="11"/></g>`,
    180,
    66
);

const GULL = svg(`<path d="M2 12 Q 10 2 18 10 Q 26 2 34 12" fill="none" stroke="#3d5a6c" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>`, 36, 16);

const PALM = svg(
    `<path d="M70 300 C 74 220 64 150 86 70" fill="none" stroke="#8a5a2b" stroke-width="14" stroke-linecap="round"/>` +
        `<path d="M70 300 C 74 220 64 150 86 70" fill="none" stroke="#a8743d" stroke-width="6" stroke-dasharray="4 10" stroke-linecap="round"/>` +
        `<g fill="#2f9a55" stroke="#1f7a40" stroke-width="2" stroke-linejoin="round">` +
        `<path d="M86 70 C 50 40 20 50 0 80 C 30 62 55 64 86 74 Z"/>` +
        `<path d="M86 70 C 70 30 40 10 14 18 C 44 26 62 44 84 74 Z"/>` +
        `<path d="M86 70 C 100 30 130 16 160 24 C 130 32 110 48 90 74 Z"/>` +
        `<path d="M86 70 C 120 50 150 60 170 92 C 140 74 116 72 88 76 Z"/>` +
        `<path d="M86 70 C 90 40 84 18 70 0 C 98 18 100 44 90 72 Z"/></g>` +
        `<g fill="#7a4a1f"><circle cx="80" cy="80" r="7"/><circle cx="93" cy="82" r="7"/><circle cx="86" cy="90" r="6"/></g>`,
    170,
    300
);

const drift = keyframes`
    from { transform: translateX(-260px); }
    to { transform: translateX(calc(100vw + 60px)); }
`;
const roll = keyframes`
    from { background-position-x: 0; }
    to { background-position-x: -400px; }
`;
const bob = keyframes`
    0%, 100% { transform: translateY(0); }
    50% { transform: translateY(5px); }
`;
const glow = keyframes`
    0%, 100% { transform: scale(1); opacity: 0.9; }
    50% { transform: scale(1.08); opacity: 1; }
`;
const flap = keyframes`
    0%, 100% { transform: scaleY(1); }
    50% { transform: scaleY(0.55); }
`;
const fly = keyframes`
    from { transform: translate(-60px, 0); }
    50% { transform: translate(50vw, -26px); }
    to { transform: translate(calc(100vw + 60px), 10px); }
`;
const palmSway = keyframes`
    0%, 100% { transform: rotate(-1.5deg); }
    50% { transform: rotate(1.5deg); }
`;

const Scene = styled.div`
    position: fixed;
    inset: 0;
    z-index: 0;
    overflow: hidden;
    pointer-events: none;
    background: linear-gradient(180deg, #7fd0f2 0%, #a9e1f6 38%, #d9f2fb 62%, #f6e6c4 100%);

    @media (prefers-reduced-motion: reduce) {
        *,
        *::before,
        *::after {
            animation: none !important;
        }
    }
`;

const Sun = styled.div`
    position: absolute;
    top: 6vh;
    right: 9vw;
    width: 110px;
    height: 110px;
    border-radius: 50%;
    background: radial-gradient(circle, #fff7c2 0 42%, #ffd75e 43% 58%, rgba(255, 215, 94, 0.35) 60%, transparent 72%);
    animation: ${glow} 5s ease-in-out infinite;

    @media (max-width: 640px) {
        width: 76px;
        height: 76px;
        top: 3vh;
        right: 4vw;
    }
`;

const Cloud = styled.div<{ $top: string; $scale: number; $dur: number; $delay: number }>`
    position: absolute;
    left: 0;
    top: ${({ $top }) => $top};
    width: ${({ $scale }) => 180 * $scale}px;
    height: ${({ $scale }) => 66 * $scale}px;
    background: ${CLOUD} center / contain no-repeat;
    opacity: 0.85;
    animation: ${drift} ${({ $dur }) => $dur}s linear ${({ $delay }) => $delay}s infinite;
`;

const Gull = styled.div<{ $top: string; $dur: number; $delay: number }>`
    position: absolute;
    left: 0;
    top: ${({ $top }) => $top};
    animation: ${fly} ${({ $dur }) => $dur}s linear ${({ $delay }) => $delay}s infinite;

    &::before {
        content: "";
        display: block;
        width: 30px;
        height: 14px;
        background: ${GULL} center / contain no-repeat;
        animation: ${flap} 0.7s ease-in-out infinite;
    }
`;

// Море: три шари хвиль різної швидкості, передній - мокрий пісок із піною.
const Sea = styled.div`
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: 24vh;
    min-height: 130px;
`;

const Wave = styled.div<{ $img: string; $bottom: string; $height: string; $dur: number; $reverse?: boolean }>`
    position: absolute;
    left: 0;
    right: 0;
    bottom: ${({ $bottom }) => $bottom};
    height: ${({ $height }) => $height};
    background: ${({ $img }) => $img} 0 0 / 400px 100% repeat-x;
    animation:
        ${roll} ${({ $dur }) => $dur}s linear infinite ${({ $reverse }) => ($reverse ? "reverse" : "normal")},
        ${bob} ${({ $dur }) => $dur / 3}s ease-in-out infinite;
`;

const Sand = styled.div`
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: 9vh;
    min-height: 46px;
    background:
        radial-gradient(circle, rgba(160, 110, 50, 0.22) 1.2px, transparent 2px) 0 0 / 26px 18px,
        linear-gradient(180deg, #f3dcae, #e9c88c);
`;

const Palm = styled.div<{ $side: "left" | "right" }>`
    position: absolute;
    bottom: 3vh;
    ${({ $side }) => $side}: -10px;
    /* Висота - від екрана: крона лишається нижче кнопок режимів збоку від поля. */
    height: min(300px, 27vh);
    aspect-ratio: 170 / 300;
    background: ${PALM} center / contain no-repeat;
    transform-origin: 40% 100%;
    animation: ${palmSway} 6s ease-in-out infinite;
    ${({ $side }) => ($side === "right" ? "scale: -1 1;" : "")}

    /* Пальми - лише там, де по боках є вільне місце, щоб не лізти під поле й кнопки. */
    @media (max-width: 1100px), (max-height: 560px) {
        display: none;
    }
`;

// Ігровий контейнер - прозорий і над сценою (подвійний клас - сильніше за його власний фон).
const SceneLayering = createGlobalStyle`
    ${Container}${Container} {
        position: relative;
        z-index: 1;
        background: transparent;
    }
`;

const BeachSceneInner: React.FC = () => {
    // Перемога - конфеті з обох боків екрана і святковий звук (поверх звичайних фанфар).
    useEffect(
        () =>
            addGameEventListener((name, params) => {
                if ((name === "game_finished" || name === "online_game_finished") && params?.result === "win") {
                    confetti();
                    playSound("cheer", 0.35);
                }
            }),
        []
    );
    return (
        <>
            <SceneLayering />
            <Scene aria-hidden="true">
                <Sun />
                <Cloud $top="7vh" $scale={1} $dur={70} $delay={-20} />
                <Cloud $top="18vh" $scale={0.7} $dur={95} $delay={-60} />
                <Cloud $top="30vh" $scale={0.55} $dur={120} $delay={-10} />
                <Gull $top="14vh" $dur={26} $delay={-8} />
                <Gull $top="20vh" $dur={34} $delay={-22} />
                <Sea>
                    <Wave $img={WAVE_BACK} $bottom="9vh" $height="15vh" $dur={18} $reverse />
                    <Wave $img={WAVE_MID} $bottom="6vh" $height="13vh" $dur={11} />
                    <Sand />
                    <Wave $img={WAVE_FRONT} $bottom="5vh" $height="7vh" $dur={7} $reverse />
                </Sea>
                <Palm $side="left" />
                <Palm $side="right" />
            </Scene>
        </>
    );
};

export const BeachScene: React.FC = () => (BEACH_FX ? <BeachSceneInner /> : null);
