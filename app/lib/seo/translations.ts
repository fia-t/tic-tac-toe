import type { Locale } from "@game/lib/i18n";
import { SEO_PAGES } from "@/app/lib/seo/pages";
import { siteConfig } from "@/app/lib/seo/site-config";

// SEO-тексти сайту (title/description головної й сторінок) усіма мовами гри - для розділу
// адмінки "Переклади" → SEO. Англійська - ті самі тексти, що в buildMetadata (pages.ts);
// правки з адмінки лежать у Firestore translations/{locale}.seo під тими самими ключами.
// Сайт поки має лише англійські адреси, тож інші мови тут - готовий переклад на майбутні /uk/, /de/...

export const seoKey = (path: string, field: "title" | "description"): string => `page:${path}:${field}`;

export const SEO_EN: Record<string, string> = {
    "site:title": `${siteConfig.name} - Play Free, No Download`,
    "site:description": siteConfig.description,
    ...Object.fromEntries(SEO_PAGES.flatMap((page) => [[seoKey(page.path, "title"), page.title], [seoKey(page.path, "description"), page.description]])),
};

// Підпис рядка в адмінці: шлях сторінки й поле.
export const seoLabel = (key: string): string => {
    if (key === "site:title") return "Сайт · title";
    if (key === "site:description") return "Сайт · description";
    const [, path, field] = key.split(":");
    return `${path} · ${field}`;
};

type PageTexts = Record<string, [string, string]>;

const build = (site: [string, string], pages: PageTexts): Record<string, string> => ({
    "site:title": site[0],
    "site:description": site[1],
    ...Object.fromEntries(Object.entries(pages).flatMap(([path, [title, description]]) => [[seoKey(path, "title"), title], [seoKey(path, "description"), description]])),
});

export const SEO_TRANSLATIONS: Record<Exclude<Locale, "en">, Record<string, string>> = {
    uk: build(
        [
            "Tic Tac Toe Online - грай безкоштовно, без завантаження",
            "Хрестики-нулики онлайн безкоштовно: перевір сили з розумним ботом, зіграй з другом на одному пристрої або змагайся в мультиплеєрі в реальному часі. Без завантаження й реєстрації.",
        ],
        {
            "/": ["Хрестики-нулики онлайн - безкоштовно, без завантаження", "Грай у хрестики-нулики онлайн безкоштовно. Змагайся з розумним ботом, клич друга за посиланням або грай у мультиплеєрі в реальному часі - без завантаження й реєстрації."],
            "/about": ["Про Tic Tac Toe Online", "Tic Tac Toe Online - безкоштовна браузерна гра без завантаження з режимами проти бота, з другом і мультиплеєром у реальному часі. Що ми робимо і навіщо."],
            "/contact": ["Контакти", "Напиши команді Tic Tac Toe Online - відгуки, повідомлення про помилки й питання щодо реклами."],
            "/privacy": ["Політика конфіденційності", "Як Tic Tac Toe Online збирає, використовує й захищає твої дані."],
            "/terms": ["Умови використання", "Умови, за якими ти користуєшся Tic Tac Toe Online."],
        }
    ),
    fr: build(
        [
            "Tic Tac Toe Online - Jouez gratuitement, sans téléchargement",
            "Jouez au morpion en ligne gratuitement : défiez une IA maligne, jouez avec un ami sur le même appareil ou affrontez d'autres joueurs en multijoueur en temps réel. Sans téléchargement ni inscription.",
        ],
        {
            "/": ["Morpion en ligne - Gratuit, sans téléchargement", "Jouez au morpion en ligne gratuitement. Défiez une IA maligne, invitez un ami par lien ou jouez en multijoueur en temps réel - sans téléchargement ni inscription."],
            "/about": ["À propos de Tic Tac Toe Online", "Tic Tac Toe Online est un jeu gratuit dans le navigateur, sans téléchargement, avec des modes contre l'IA, entre amis et multijoueur en temps réel. Ce que nous construisons et pourquoi."],
            "/contact": ["Nous contacter", "Écrivez à l'équipe de Tic Tac Toe Online : avis, signalements de bugs et demandes publicitaires."],
            "/privacy": ["Politique de confidentialité", "Comment Tic Tac Toe Online collecte, utilise et protège vos données."],
            "/terms": ["Conditions d'utilisation", "Les conditions qui encadrent votre utilisation de Tic Tac Toe Online."],
        }
    ),
    de: build(
        [
            "Tic Tac Toe Online - Kostenlos spielen, ohne Download",
            "Spiele Tic Tac Toe online kostenlos: fordere eine clevere KI heraus, spiele mit einem Freund am selben Gerät oder tritt im Echtzeit-Multiplayer an. Kein Download, keine Anmeldung.",
        ],
        {
            "/": ["Tic Tac Toe online spielen - Kostenlos, ohne Download", "Spiele Tic Tac Toe online kostenlos. Fordere eine clevere KI heraus, lade einen Freund per Link ein oder spiele im Echtzeit-Multiplayer - ohne Download und Anmeldung."],
            "/about": ["Über Tic Tac Toe Online", "Tic Tac Toe Online ist ein kostenloses Browserspiel ohne Download, mit Modi gegen die KI, mit Freunden und im Echtzeit-Multiplayer. Was wir bauen und warum."],
            "/contact": ["Kontakt", "Schreib dem Team von Tic Tac Toe Online - Feedback, Fehlermeldungen und Werbeanfragen."],
            "/privacy": ["Datenschutzerklärung", "Wie Tic Tac Toe Online deine Daten erhebt, nutzt und schützt."],
            "/terms": ["Nutzungsbedingungen", "Die Bedingungen für die Nutzung von Tic Tac Toe Online."],
        }
    ),
    pt: build(
        [
            "Tic Tac Toe Online - Jogue grátis, sem download",
            "Jogue jogo da velha online grátis: desafie uma IA esperta, jogue com um amigo no mesmo aparelho ou dispute partidas multijogador em tempo real. Sem download e sem cadastro.",
        ],
        {
            "/": ["Jogo da velha online - Grátis, sem download", "Jogue jogo da velha online grátis. Desafie uma IA esperta, chame um amigo por link ou jogue multijogador em tempo real - sem download e sem cadastro."],
            "/about": ["Sobre o Tic Tac Toe Online", "O Tic Tac Toe Online é um jogo de navegador grátis e sem download, com modos contra a IA, com amigos e multijogador em tempo real. O que estamos construindo e por quê."],
            "/contact": ["Contato", "Fale com a equipe do Tic Tac Toe Online - opiniões, relatos de bugs e propostas de publicidade."],
            "/privacy": ["Política de privacidade", "Como o Tic Tac Toe Online coleta, usa e protege seus dados."],
            "/terms": ["Termos de uso", "Os termos que regem o uso do Tic Tac Toe Online."],
        }
    ),
    it: build(
        [
            "Tic Tac Toe Online - Gioca gratis, senza download",
            "Gioca a tris online gratis: sfida un'IA furba, gioca con un amico sullo stesso dispositivo o affronta altri giocatori in multiplayer in tempo reale. Niente download, niente registrazione.",
        ],
        {
            "/": ["Tris online - Gratis, senza download", "Gioca a tris online gratis. Sfida un'IA furba, invita un amico con un link o gioca in multiplayer in tempo reale - senza download e senza registrazione."],
            "/about": ["Chi siamo - Tic Tac Toe Online", "Tic Tac Toe Online è un gioco per browser gratuito e senza download, con modalità contro l'IA, con amici e multiplayer in tempo reale. Cosa stiamo costruendo e perché."],
            "/contact": ["Contatti", "Scrivi al team di Tic Tac Toe Online: opinioni, segnalazioni di bug e richieste pubblicitarie."],
            "/privacy": ["Informativa sulla privacy", "Come Tic Tac Toe Online raccoglie, usa e protegge i tuoi dati."],
            "/terms": ["Termini di servizio", "I termini che regolano l'uso di Tic Tac Toe Online."],
        }
    ),
    es: build(
        [
            "Tic Tac Toe Online - Juega gratis, sin descargas",
            "Juega al tres en raya online gratis: reta a una IA lista, juega con un amigo en el mismo dispositivo o compite en multijugador en tiempo real. Sin descargas ni registro.",
        ],
        {
            "/": ["Tres en raya online - Gratis, sin descargas", "Juega al tres en raya online gratis. Reta a una IA lista, invita a un amigo con un enlace o juega en multijugador en tiempo real, sin descargas ni registro."],
            "/about": ["Sobre Tic Tac Toe Online", "Tic Tac Toe Online es un juego de navegador gratis y sin descargas, con modos contra la IA, con amigos y multijugador en tiempo real. Qué estamos creando y por qué."],
            "/contact": ["Contacto", "Escribe al equipo de Tic Tac Toe Online: opiniones, avisos de errores y consultas de publicidad."],
            "/privacy": ["Política de privacidad", "Cómo Tic Tac Toe Online recoge, usa y protege tus datos."],
            "/terms": ["Condiciones del servicio", "Las condiciones que rigen el uso de Tic Tac Toe Online."],
        }
    ),
    nl: build(
        [
            "Tic Tac Toe Online - Gratis spelen, zonder download",
            "Speel boter-kaas-en-eieren online en gratis: daag een slimme AI uit, speel met een vriend op hetzelfde apparaat of speel realtime multiplayer. Geen download, geen account.",
        ],
        {
            "/": ["Boter-kaas-en-eieren online - Gratis, zonder download", "Speel boter-kaas-en-eieren online en gratis. Daag een slimme AI uit, nodig een vriend uit via een link of speel realtime multiplayer - zonder download en zonder account."],
            "/about": ["Over Tic Tac Toe Online", "Tic Tac Toe Online is een gratis browsergame zonder download, met modi tegen de AI, met vrienden en realtime multiplayer. Wat we bouwen en waarom."],
            "/contact": ["Contact", "Neem contact op met het team van Tic Tac Toe Online - feedback, bugmeldingen en advertentievragen."],
            "/privacy": ["Privacybeleid", "Hoe Tic Tac Toe Online je gegevens verzamelt, gebruikt en beschermt."],
            "/terms": ["Gebruiksvoorwaarden", "De voorwaarden voor het gebruik van Tic Tac Toe Online."],
        }
    ),
    pl: build(
        [
            "Tic Tac Toe Online - graj za darmo, bez pobierania",
            "Graj w kółko i krzyżyk online za darmo: zmierz się ze sprytną SI, zagraj ze znajomym na jednym urządzeniu albo walcz w multiplayerze w czasie rzeczywistym. Bez pobierania i rejestracji.",
        ],
        {
            "/": ["Kółko i krzyżyk online - za darmo, bez pobierania", "Graj w kółko i krzyżyk online za darmo. Zmierz się ze sprytną SI, zaproś znajomego linkiem albo graj w multiplayerze w czasie rzeczywistym - bez pobierania i rejestracji."],
            "/about": ["O Tic Tac Toe Online", "Tic Tac Toe Online to darmowa gra w przeglądarce bez pobierania, z trybami z SI, ze znajomymi i multiplayerem w czasie rzeczywistym. Co tworzymy i dlaczego."],
            "/contact": ["Kontakt", "Napisz do zespołu Tic Tac Toe Online - opinie, zgłoszenia błędów i zapytania reklamowe."],
            "/privacy": ["Polityka prywatności", "Jak Tic Tac Toe Online zbiera, wykorzystuje i chroni twoje dane."],
            "/terms": ["Warunki korzystania", "Warunki korzystania z Tic Tac Toe Online."],
        }
    ),
};
