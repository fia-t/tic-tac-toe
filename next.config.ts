import type { NextConfig } from "next";
import { securityHeaders } from "./security-headers.mjs";

const isDev = process.env.NODE_ENV !== "production";
// Статична збірка для Cloudflare (scripts/build-cloudflare.cjs): лише сторінки, без серверних
// маршрутів; заголовки безпеки там дає _headers, серверні запити - worker.
const cfExport = process.env.CF_EXPORT === "1";

const nextConfig: NextConfig = {
  // окремий distDir - щоб збірка не заважала запущеному next dev (.next)
  ...(cfExport ? { output: "export" as const, distDir: ".next-cf", images: { unoptimized: true } } : {}),

  // Без цього styled-components генерує нестабільні className-хеші окремо
  // для серверного рендеру й клієнтської гідратації - кожен styled-компонент
  // у застосунку тоді провокує React hydration mismatch.
  compiler: {
    styledComponents: true,
  },

  // Офіційний спосіб (Next.js 15.2+) вимкнути індикатор дев-режиму ("N" у
  // нижньому лівому куті) - без CSS-хаків, які б ламались при оновленнях Next.js.
  devIndicators: false,

  poweredByHeader: false,

  ...(cfExport
    ? {}
    : {
        async headers() {
          return [{ source: "/:path*", headers: securityHeaders(isDev) }];
        },
      }),
};

export default nextConfig;
