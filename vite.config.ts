import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { crx } from '@crxjs/vite-plugin';
import { resolve } from 'path';
import fs from 'fs';
import manifest from './manifest.json';

function copyOrtWasmAssets() {
  const ortFiles = [
    'ort-wasm-simd-threaded.asyncify.mjs',
    'ort-wasm-simd-threaded.asyncify.wasm',
    'ort-wasm-simd-threaded.jsep.mjs',
    'ort-wasm-simd-threaded.jsep.wasm',
  ];

  const syncOrtAssetsToDist = () => {
    const targetDir = resolve(__dirname, 'dist/assets/ort');
    fs.mkdirSync(targetDir, { recursive: true });
    for (const file of ortFiles) {
      const src = resolve(__dirname, 'node_modules/onnxruntime-web/dist', file);
      if (fs.existsSync(src)) {
        fs.copyFileSync(src, resolve(targetDir, file));
      }
    }
  };

  return {
    name: 'copy-ort-wasm-assets',
    configureServer(server: any) {
      // Ensure dist/assets/ort/* exists on disk immediately for chrome-extension:// worker imports in dev mode
      syncOrtAssetsToDist();

      server.middlewares.use('/assets/ort/', (req: any, res: any, next: any) => {
        const cleanName = (req.url || '').split('?')[0].replace(/^\/+/, '');
        if (!ortFiles.includes(cleanName)) {
          return next();
        }
        const filePath = resolve(__dirname, 'node_modules/onnxruntime-web/dist', cleanName);
        if (!fs.existsSync(filePath)) {
          return next();
        }
        const reqOrigin = req.headers?.origin;
        if (typeof reqOrigin === 'string' && /^chrome-extension:\/\//.test(reqOrigin)) {
          res.setHeader('Access-Control-Allow-Origin', reqOrigin);
          res.setHeader('Vary', 'Origin');
        }
        res.setHeader(
          'Content-Type',
          cleanName.endsWith('.wasm') ? 'application/wasm' : 'application/javascript; charset=utf-8'
        );
        fs.createReadStream(filePath).pipe(res);
      });

      // Dev-only safeguard: CRXJS beta writes dist/vendor/crx-client-port.js without clearing
      // `this.port` on disconnect, causing "Attempting to use a disconnected port object" on reload.
      const patchDevClientPort = () => {
        const portFile = resolve(__dirname, 'dist/vendor/crx-client-port.js');
        if (!fs.existsSync(portFile)) return false;
        let code = fs.readFileSync(portFile, 'utf8');
        if (code.includes('/* clipki-crx-port-guard-v2 */')) return true;
        code = code.replace(
          /handleDisconnect\s*=\s*\(\)\s*=>\s*\{/,
          '/* clipki-crx-port-guard-v2 */\n  handleDisconnect = () => {\n    this.port = void 0;'
        );
        code = code.replace(
          /if\s*\(this\.port\)\s*this\.port\.postMessage\(\{\s*data\s*\}\);\s*else\s*throw\s+new\s+Error\("HMRPort is not initialized"\);/,
          'if (this.port) {\n      try {\n        this.port.postMessage({ data });\n      } catch {\n        this.port = void 0;\n      }\n    }'
        );
        fs.writeFileSync(portFile, code, 'utf8');
        return true;
      };

      server.httpServer?.once('listening', () => {
        syncOrtAssetsToDist();
        patchDevClientPort();
        // Keep checking briefly & whenever dist/vendor changes so CRXJS dev regenerations stay patched
        const timer = setInterval(() => {
          patchDevClientPort();
        }, 1000);
        server.httpServer?.once('close', () => clearInterval(timer));
      });
    },
    closeBundle() {
      syncOrtAssetsToDist();
    },
  };
}

function prependProcessPolyfill() {
  return {
    name: 'prepend-process-polyfill',
    closeBundle() {
      const filePath = resolve(__dirname, 'dist/src/content/index.js');
      if (fs.existsSync(filePath)) {
        const polyfill = 'if(typeof globalThis.process==="undefined"){globalThis.process={env:{NODE_ENV:"production"}};}var process=globalThis.process;\n';
        const content = fs.readFileSync(filePath, 'utf8');
        if (!content.startsWith(polyfill)) {
          fs.writeFileSync(filePath, polyfill + content, 'utf8');
          console.log('[plugin] Prepended process polyfill to dist/src/content/index.js');
        }
      }
    },
  };
}

// https://vitejs.dev/config/
export default defineConfig({
  define: {
    'process.env.NODE_ENV': JSON.stringify('production'),
    'process.env': JSON.stringify({ NODE_ENV: 'production' }),
    global: 'globalThis',
  },
  plugins: [
    react(),
    crx({
      manifest,
      contentScripts: {
        injectCss: true,
        standaloneFiles: ['src/content/index.tsx'],
      },
    }),
    prependProcessPolyfill(),
    copyOrtWasmAssets(),
  ],
  build: {
    rollupOptions: {
      input: {
        offscreen: resolve(__dirname, 'src/offscreen/index.html'),
      },
    },
  },
  server: {
    port: 5173,
    strictPort: true,
    hmr: {
      port: 5173,
    },
  },
});
