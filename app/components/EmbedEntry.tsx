"use client";
import { useEffect, useState } from "react";
import { TicTacToe } from "@game/components/tic-tac-toe";
import { setEmbed } from "@game/lib/embed";
import { setDifficulty } from "@game/lib/difficulty";
import { setModifier } from "@game/lib/modifiers";

// Портали, яким дозволено вбудовувати гру (як frame-ancestors у security-headers.mjs).
const PORTAL_ORIGINS = ["https://play.quartsoft.com", "https://play-dev.quartsoft.com"];

// Сигнал порталу "гра завантажилась" (рядок "gameReady" - той самий, що слухає сторінка новини):
// без нього в аналітиці гри з новини Successful loads завжди 0, а Average load time порожній.
// Шлемо лише справжньому батьківському порталу, точно на його origin.
const notifyPortalReady = (): void => {
    if (window.parent === window) return;
    let origin: string | null = window.location.ancestorOrigins?.[0] ?? null;
    if (!origin && document.referrer) {
        try {
            origin = new URL(document.referrer).origin;
        } catch {
            origin = null;
        }
    }
    if (origin && PORTAL_ORIGINS.includes(origin)) window.parent.postMessage("gameReady", origin);
};

// Режим вбудовування вмикається лише в браузері: на сервері модуль спільний для всіх запитів,
// і прапорець "протік" би на звичайні сторінки гри. До того - порожньо (гра й так чекає тем).
export const EmbedEntry = ({ skinId }: { skinId: string }) => {
    const [ready, setReady] = useState(false);
    useEffect(() => {
        setEmbed({ skinId });
        // Відвідувач новини - легкий старт: легкий бот без модифікатора (вибори з сайту не діють).
        setDifficulty("easy");
        setModifier(null);
        setReady(true);
    }, [skinId]);
    // Онлайн-кімнат у вбудованій грі немає - кнопку "Гра з другом" сховано.
    return ready ? <TicTacToe onRoomReady={() => {}} onReady={notifyPortalReady} /> : null;
};

// Статична збірка: скін з ?skin= адреси (сервера, який би його прочитав, немає).
export const EmbedFromLocation = () => {
    const [skin, setSkin] = useState<string | null>(null);
    useEffect(() => setSkin(new URLSearchParams(window.location.search).get("skin") || "classic"), []);
    return skin ? <EmbedEntry skinId={skin} /> : null;
};
