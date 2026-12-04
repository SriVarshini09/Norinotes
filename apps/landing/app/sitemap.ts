import type { MetadataRoute } from "next";

const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3400";

export default function sitemap(): MetadataRoute.Sitemap {
  return ["/", "/signup", "/signin", "/privacy", "/terms"].map((path) => ({ url: new URL(path, SITE).toString() }));
}
