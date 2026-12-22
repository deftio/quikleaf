import { defineConfig, Plugin } from "vite";
import path from "path";
import fs from "fs";

const QUIKDOWN_DIST = path.resolve(__dirname, "node_modules/quikdown/dist");
const PKG_VERSION: string = JSON.parse(fs.readFileSync(path.resolve(__dirname, "package.json"), "utf8")).version;
/** Installed version of a dependency, for the About dialog. */
function depVersion(name: string): string {
  return JSON.parse(fs.readFileSync(path.resolve(__dirname, "node_modules", name, "package.json"), "utf8")).version;
}

// quikdown's standalone bundle lazily fetches its offline Natural Earth basemap
// from `new URL('./', import.meta.url)` — i.e. the directory the chunk ships in.
// Rollup emits that chunk into `assets/`, so the topojson has to land there too
// or geojson map fences silently fall back to no basemap.
const BASEMAP_FILES = [
  "basemap_countries_110m.topojson",
  "basemap_admin1_lines.topojson",
];

function quikdownBasemap(): Plugin {
  return {
    name: "quikleaf-quikdown-basemap",
    // The dev server (`npm run dev`, `tauri dev`, the e2e suite) does not serve
    // the chunk from quikdown's dist/, so the basemap URL it derives lands on the
    // SPA fallback (index.html). Serve the two files at whatever folder they are
    // asked for, as the build does from assets/.
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const name = (req.url ?? "").split("?")[0].split("/").pop() ?? "";
        if (!BASEMAP_FILES.includes(name)) return next();
        res.setHeader("Content-Type", "application/json");
        fs.createReadStream(path.join(QUIKDOWN_DIST, name)).pipe(res);
      });
    },
    generateBundle() {
      for (const name of BASEMAP_FILES) {
        const src = path.join(QUIKDOWN_DIST, name);
        if (!fs.existsSync(src)) {
          this.warn(`quikdown basemap asset missing: ${name}`);
          continue;
        }
        this.emitFile({
          type: "asset",
          fileName: `assets/${name}`,
          source: fs.readFileSync(src),
        });
      }
    },
  };
}

export default defineConfig({
  clearScreen: false,
  plugins: [quikdownBasemap()],
  server: {
    port: 1420,
    strictPort: true,
  },
  envPrefix: ["VITE_", "TAURI_"],
  // Surfaced to the About dialog as __APP_VERSION__ etc. (see src/vite-env.d.ts)
  define: {
    __APP_VERSION__: JSON.stringify(PKG_VERSION),
    __QUIKDOWN_VERSION__: JSON.stringify(depVersion("quikdown")),
    __BITWRENCH_VERSION__: JSON.stringify(depVersion("bitwrench")),
    __TAURI_API_VERSION__: JSON.stringify(depVersion("@tauri-apps/api")),
  },
  build: {
    target: "es2021",
    minify: !process.env.TAURI_DEBUG ? "esbuild" : false,
    sourcemap: !!process.env.TAURI_DEBUG,
    rollupOptions: {
      output: {
        manualChunks: {
          // The standalone editor (quikdown 1.3+ exports it, with types, as
          // `quikdown/edit-standalone`) is its own ~8 MB chunk.
          quikdown: ["quikdown/edit-standalone"],
        },
      },
    },
  },
  optimizeDeps: {
    exclude: ["quikdown"],
  },
});
