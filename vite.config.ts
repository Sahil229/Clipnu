import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { crx } from '@crxjs/vite-plugin';
import { resolve } from 'path';
import fs from 'fs';
import manifest from './manifest.json';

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
  ],
  build: {
    rollupOptions: {
      input: {
        offscreen: resolve(__dirname, 'src/offscreen/index.html'),
      },
      output: {
        banner: 'if(typeof globalThis.process==="undefined"){globalThis.process={env:{NODE_ENV:"production"}};}',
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
