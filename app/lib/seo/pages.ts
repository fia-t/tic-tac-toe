// Статичний перелік title/description/path існуючих сторінок - для показу в
// адмінському розділі SEO. Значення - той самий текст, що передається в
// buildMetadata() на кожній сторінці (app/**/page.tsx); тут лише його копія
// для читання в адмінці, зміна тут НЕ впливає на фактичні метадані сторінок.
export type SeoPageEntry = {
    title: string;
    description: string;
    path: string;
};

export const SEO_PAGES: SeoPageEntry[] = [
    {
        title: "Tic Tac Toe Online Free - Play with a Friend or vs AI",
        description:
            "Free tic tac toe online: send a friend a link and play together, or beat a bot on 3×3, 5×5 and Ultimate boards. No download, no sign-up.",
        path: "/",
    },
    {
        title: "About the Game and Playing with a Friend",
        description:
            "Tic Tac Toe Online is a free, no-download browser game with AI, friend, and real-time multiplayer modes. Learn what we're building and why.",
        path: "/about",
    },
    {
        title: "Contact Us",
        description: "Get in touch with the Tic Tac Toe Online team - feedback, bug reports, and advertising inquiries.",
        path: "/contact",
    },
    {
        title: "Privacy Policy",
        description: "How Tic Tac Toe Online collects, uses, and protects your data.",
        path: "/privacy",
    },
    {
        title: "Terms of Service",
        description: "The terms that govern your use of Tic Tac Toe Online.",
        path: "/terms",
    },
];
