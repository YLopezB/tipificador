import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Exportación estática (carpeta "out") para publicar en GitHub Pages.
  output: "export",
  // En GitHub Pages el sitio vive en /<nombre-del-repo>. El workflow define esta variable;
  // en local queda vacía.
  basePath: process.env.PAGES_BASE_PATH ?? "",
  experimental: {
    agentFeedback: true,
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
