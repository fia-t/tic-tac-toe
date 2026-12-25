// Заголовки безпеки сайту - спільні для Vercel (next.config.ts headers()) і Cloudflare
// (scripts/build-cloudflare.cjs пише з них _headers статичної збірки).
//
// CSP зібраний під реально підключені інтеграції: Firebase (Firestore/Auth),
// Google Analytics/Tag Manager, AdSense/NitroPay (вимикаються через
// NEXT_PUBLIC_AD_PROVIDER=none - домени лишаються в дозволі, але скрипти не
// вставляються, поки провайдер не увімкнено). 'unsafe-inline' на script-src
// потрібен Next.js для інлайн-даних гідратації; 'unsafe-eval' - лише в dev
// для Fast Refresh. Якщо посилюватимете CSP далі - переходьте на nonce-based
// підхід замість 'unsafe-inline'.

/** @param {boolean} isDev @returns {{ key: string, value: string }[]} */
export const securityHeaders = (isDev) => {
  const contentSecurityPolicy = `
  default-src 'self';
  script-src 'self' 'unsafe-inline' ${isDev ? "'unsafe-eval'" : ""} https://www.googletagmanager.com https://www.google-analytics.com https://pagead2.googlesyndication.com https://googleads.g.doubleclick.net https://s.nitropay.com https://apis.google.com;
  style-src 'self' 'unsafe-inline';
  img-src 'self' data: blob: https:;
  font-src 'self' data:;
  connect-src 'self' https://*.googleapis.com https://*.firebaseio.com wss://*.firebaseio.com https://firestore.googleapis.com https://www.google-analytics.com https://region1.google-analytics.com https://www.googletagmanager.com https://api.gameanalytics.com;
  frame-src 'self' https://*.firebaseapp.com https://accounts.google.com https://www.googletagmanager.com https://googleads.g.doubleclick.net;
  object-src 'none';
  base-uri 'self';
  form-action 'self';
  frame-ancestors 'self' https://play.quartsoft.com https://play-dev.quartsoft.com;
`.replace(/\s{2,}/g, " ").trim();
  return [
    { key: "Content-Security-Policy", value: contentSecurityPolicy },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    { key: "Strict-Transport-Security", value: "max-age=31536000" },
    { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  ];
};
