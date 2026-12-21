import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const ROOT_DIR = path.dirname(fileURLToPath(import.meta.url));
const PKG = JSON.parse(fs.readFileSync(path.resolve(ROOT_DIR, 'package.json'), 'utf-8')) as {
  version?: string;
  releaseStage?: string;
};
const APP_VERSION = String(PKG.version || '2.0.0').trim();
const APP_RELEASE_STAGE = String(PKG.releaseStage || '').trim();
const APP_VERSION_LABEL = APP_RELEASE_STAGE ? `${APP_RELEASE_STAGE} ${APP_VERSION}` : APP_VERSION;

function normalizeBasePath(raw?: string): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed || trimmed === '/') return '/';
  const withLeading = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return withLeading.endsWith('/') ? withLeading : `${withLeading}/`;
}

function resolveManualChunk(id: string): string | undefined {
  const p = id.replace(/\\/g, '/');
  if (p.includes('/node_modules/')) {
    if (p.includes('/node_modules/react/') || p.includes('/node_modules/react-dom/') || p.includes('/node_modules/scheduler/')) return 'vendor-react';
    if (p.includes('/node_modules/motion/') || p.includes('/node_modules/framer-motion/')) return 'vendor-motion';
    if (p.includes('/node_modules/lucide-react/')) return 'vendor-icons';
    if (p.includes('/node_modules/exceljs/') || p.includes('/node_modules/pdf-lib/') || p.includes('/node_modules/@pdf-lib/')) return 'vendor-docs';
    return undefined;
  }
  if (p.includes('/packages/selection/') || p.includes('/src/utils/vezaProgramAdapter') || p.includes('/src/data/sp131Climate')) return 'selection-catalog';
  if (p.includes('/src/utils/equipmentDocuments') || p.includes('/src/utils/projectJsonImport')) return 'client-docs';
  if (p.includes('/packages/core/')) return 'veza-core';
  if (p.includes('/src/data/seedData')) return 'seed-data';
  return undefined;
}

export default defineConfig(() => ({
  base: normalizeBasePath(process.env.LKOUT_BASE_PATH),
  define: {
    __APP_VERSION__: JSON.stringify(APP_VERSION),
    __APP_VERSION_LABEL__: JSON.stringify(APP_VERSION_LABEL),
  },
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': ROOT_DIR,
      '@veza/core': path.resolve(ROOT_DIR, '../../packages/core/src/index.ts'),
      '@veza/selection': path.resolve(ROOT_DIR, '../../packages/selection/src/index.ts'),
    },
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 500,
    rollupOptions: { output: { manualChunks: resolveManualChunk } },
  },
  server: { proxy: { '/api': 'http://127.0.0.1:3000' } },
}));
