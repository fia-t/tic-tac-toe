import type { MetadataRoute } from "next";
import { siteConfig } from "@/app/lib/seo/site-config";

// Next.js App Router генерує /sitemap.xml із цього файлу автоматично -
// офіційна заміна ручного static sitemap.xml (MetadataRoute.Sitemap API).
// Статична (і для статичної збірки Cloudflare, output: "export").
export const dynamic = "force-static";

export default function sitemap(): MetadataRoute.Sitemap {
  const now = new Date();
  const staticRoutes = [
    // головна "/" тут не потрібна: її головна адреса для Google - сторінка в каталозі (siteConfig.catalogUrl)
    { path: "/about", changeFrequency: "monthly" as const, priority: 0.5, lastModified: now },
    { path: "/contact", changeFrequency: "yearly" as const, priority: 0.3, lastModified: now },
    { path: "/privacy", changeFrequency: "yearly" as const, priority: 0.2, lastModified: now },
    { path: "/terms", changeFrequency: "yearly" as const, priority: 0.2, lastModified: now },
  ];


  return staticRoutes.map((route) => ({
    url: `${siteConfig.url}${route.path}`,
    lastModified: route.lastModified,
    changeFrequency: route.changeFrequency,
    priority: route.priority,
  }));
}
