import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";

// GitHub Pages base path. Override via ATLAS_BASE_PATH env or vite --base.
const base = process.env.ATLAS_BASE_PATH || "/";

export default defineConfig({
  plugins: [react()],
  base,
  resolve: {
    alias: { "@": path.resolve(import.meta.dirname, "./src") },
  },
  build: {
    outDir: "dist",
    sourcemap: true,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [{ name: "vendor", test: /node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler)[\\/]/ }],
        },
      },
    },
  },
  // The dev server's pre-bundled dependencies (react, d3-*) get source maps that declare no sources; browsers warn about each one on every page.
  optimizeDeps: { rolldownOptions: { output: { sourcemap: false } } },
  server: { port: 5173, open: false },
});
