import { readFileSync } from "node:fs";

import { defineConfig, type Plugin } from "vite";

function extensionManifest(): Plugin {
  return {
    name: "studio-extension-manifest",
    generateBundle() {
      this.emitFile({
        type: "asset",
        fileName: "manifest.json",
        source: readFileSync(new URL("./manifest.json", import.meta.url), "utf8"),
      });
    },
  };
}

export default defineConfig({
  base: "./",
  plugins: [extensionManifest()],
  publicDir: false,
  build: {
    outDir: "dist",
    assetsDir: "assets",
    emptyOutDir: true,
    modulePreload: false,
    assetsInlineLimit: 0,
    sourcemap: false,
    rolldownOptions: {
      input: { popup: "popup.html", background: "src/background.ts" },
      output: {
        entryFileNames: (chunk) =>
          chunk.name === "background" ? "background.js" : "assets/[name]-[hash].js",
        chunkFileNames: "assets/chunk-[hash].js",
        assetFileNames: "assets/[name]-[hash][extname]",
        hashCharacters: "hex",
      },
    },
  },
});
