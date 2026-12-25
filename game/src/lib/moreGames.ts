// "Інші ігри" → сайт-каталог anytimegames.net. Лише на нашому сайті (Next, без GAME_TARGET) і лише коли гра -
// сама сторінка, не у фреймі (/embed у новині QS): портали забороняють зовнішні посилання. На інші портали не веде.
export const MORE_GAMES_URL = "https://anytimegames.net/";

export const moreGamesShown = (): boolean => {
    if (process.env.GAME_TARGET || typeof window === "undefined") return false;
    try {
        return window.top === window.self;
    } catch {
        return false;
    }
};

const LABEL: Record<string, string> = {
    en: "More games", uk: "Інші ігри", de: "Weitere Spiele", es: "Más juegos", fr: "Plus de jeux", it: "Altri giochi",
    pt: "Mais jogos", nl: "Meer spellen", pl: "Więcej gier", ko: "다른 게임", zh: "更多游戏", ja: "ほかのゲーム",
};
export const moreGamesLabel = (locale: string): string => LABEL[locale] ?? LABEL.en;
