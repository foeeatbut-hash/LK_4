import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { readFileSync } from 'fs';
import {defineConfig} from 'vite';
import { buildModuleAssets } from './modules/build';

const pkg = JSON.parse(readFileSync(path.resolve(__dirname, 'package.json'), 'utf-8'));
const appVersion = String(pkg.version || '2.0.0').trim();
const appReleaseStage = String(pkg.releaseStage || '').trim();
const appVersionLabel = appReleaseStage ? `${appReleaseStage} ${appVersion}` : appVersion;

export default defineConfig(() => {
  return {
    base: './',
    // Версия приложения из package.json — чтобы не хардкодить в UI
    define: {
      __APP_VERSION__: JSON.stringify(appVersion),
      __APP_VERSION_LABEL__: JSON.stringify(appVersionLabel),
      // Подставной мост к E3 (dev): выгрузка в «Схеме» идёт в «проект E3» в памяти, чтобы её можно было увидеть без E3.series
      __FLUX_E3_FAKE__: JSON.stringify(process.env.FLUX_E3_FAKE === '1'),
    },
    plugins: [react(), tailwindcss(), {
      name: 'flux-bundled-modules',
      async generateBundle(_options, bundle) {
        const css = Object.values(bundle).filter(item => item.type === 'asset' && item.fileName.endsWith('.css'))
          .map(item => String((item as { source: string }).source)).join('\n');
        const fonts = Object.fromEntries(Object.values(bundle).filter(item => item.type === 'asset' && item.fileName.endsWith('.woff2'))
          .map(item => [item.fileName, (item as { source: string | Uint8Array }).source]));
        const assets = await buildModuleAssets(css, fonts);
        for (const [fileName, source] of Object.entries(assets)) this.emitFile({ type: 'asset', fileName, source });
      },
    }],
    // Имена функций остаются в сборке: по ним «Ошибки» называют место сбоя и виновника фриза.
    // Сервер стоит на том же компьютере, лишние килобайты ничего не стоят
    esbuild: { minifyIdentifiers: false },
    resolve: {
      alias: {
      '@veza/core': path.resolve(__dirname, '../../packages/core/src/index.ts'),
      '@veza/selection': path.resolve(__dirname, '../../packages/selection/src/index.ts'),
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR выключается переменной DISABLE_HMR=true — вместе со слежением за файлами
      // (стабильный сервер для проверок в браузере).
      hmr: process.env.DISABLE_HMR !== 'true',
      // Папка данных (data/) не отслеживается: запись базы SQLite перезагружала бы страницу.
      watch: process.env.DISABLE_HMR === 'true' ? null : { ignored: ['**/.probe/**', '**/database/**', '**/data/**'] },
      // Интерфейс собирается сразу при старте сервера, а не по первому
      // запросу страницы: иначе первое открытие ждёт сборки больше минуты, и
      // проверки через браузер, запущенные сразу после сервера, падали на входе.
      warmup: { clientFiles: ['./src/main.tsx'] },
    },
    // Зависимости ищутся только от настоящей страницы. По умолчанию Vite
    // сканирует все *.html в корне — образцы docs/stand и стенды проверок, —
    // находит «новые» зависимости уже после открытия
    // страницы и пересобирает их на ходу: страница перезагружается, а до того
    // успевает получить две копии React («Invalid hook call»).
    optimizeDeps: {
      entries: ['index.html'],
    },
  };
});
