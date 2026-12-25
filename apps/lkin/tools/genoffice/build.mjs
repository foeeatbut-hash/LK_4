#!/usr/bin/env node
/**
 * Сборка редакторов Flux Office из исходников GenOffice.
 *
 * Редакторы берутся из github.com/genspark-ai/genoffice (Apache-2.0) по
 * закреплённому коммиту — не «последнее, что есть», а ровно то, что проверено
 * на бланках Flux (docs/office-engine-choice.md). Исходники в репозиторий Flux
 * не кладутся: там 96 МБ со шрифтами, а нужен только собранный интерфейс.
 *
 * Что делает:
 *   1. берёт исходники (GENOFFICE_SRC — готовый каталог, иначе клон в
 *      .cache/genoffice) и ставит зависимости без скриптов установки;
 *   2. собирает интерфейс редактора как обычную веб-страницу (--base ./);
 *   3. в index.html добавляет запрет внешних соединений (CSP) и мост Flux
 *      (flux-bridge.js) — ДО скриптов редактора: мост должен стоять раньше,
 *      чем редактор спросит window.desktop;
 *   4. кладёт LICENSE и NOTICE исходного проекта — этого требует Apache-2.0;
 *   5. вносит в исходники немногие правки Flux (patches.mjs) — например,
 *      режим «только просмотр», пока файл правит другой.
 *
 * Итог — public/genoffice/<редактор>/, в репозиторий не идёт (.gitignore).
 *
 *   node tools/genoffice/build.mjs            # Документ
 *   node tools/genoffice/build.mjs docs       # то же явно
 *   node tools/genoffice/build.mjs markdown   # Блокнот
 *   node tools/genoffice/build.mjs all        # все редакторы
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, statSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
// cpSync на Windows молча обрывает Node, если в пути есть русские буквы
import { cp } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyPatches } from './patches.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');

/** Проверенный коммит GenOffice. Менять — только с повтором проверки на бланках */
const COMMIT = '960718a89977ae4a0116eb53945bea574f68a446';
const RELEASE = 'v0.15.259';
const automatic = ['bundle','prepare'].includes(process.argv[2]);
const cache = join(root, '.cache', 'office', COMMIT.slice(0,12));
const output = automatic ? join(cache,'output') : root;
const REPO = 'https://github.com/genspark-ai/genoffice.git';

/** Совместная правка внутри редактора: те же версии, что проверены */
const COLLAB_DEPS = ['yjs@13.6.33', 'y-prosemirror@1.3.7', 'y-protocols@1.0.7'];

/**
 * Редакторы, которые умеет собирать этот скрипт.
 *   bridge — Документ: вызовы оболочки подставляет наш мост (flux-bridge.js);
 *   ipc    — PDF и Таблица: свой preload редактора, собранный для страницы,
 *            и свой главный процесс, собранный для сервера Flux
 *            (shims/electron-renderer.js и shims/electron-main.ts)
 */
const APPS = {
  docs: { dir: 'apps/docs', kind: 'bridge' },
  // Блокнот: редактор Markdown, мост свой (md-bridge.js) — markdownApi
  markdown: { dir: 'apps/markdown', kind: 'bridge', bridge: 'md-bridge.js' },
  pdf: {
    dir: 'apps/pdf', kind: 'ipc', preload: 'src/preload/index.ts', host: 'pdf-host.ts',
    // pdf.js собирает кодеки картинок в wasm — без этого сканы не открылись бы
    script: "'wasm-unsafe-eval'",
    // [откуда, куда в genoffice-server/]: wasm/ — туда смотрит wasm-path.ts
    // главного процесса; корень — туда смотрят сами библиотеки (import.meta.url)
    wasm: [
      ['@embedpdf/pdfium/dist/pdfium.wasm', 'wasm/pdfium.wasm'],
      ['harfbuzzjs/dist/harfbuzz-subset.wasm', 'wasm/hb-subset.wasm'],
      ['harfbuzzjs/dist/harfbuzz-subset.wasm', 'harfbuzz-subset.wasm'],
      ['harfbuzzjs/dist/harfbuzz.wasm', 'harfbuzz.wasm'],
    ],
  },
  sheets: {
    dir: 'apps/sheets', kind: 'ipc', preload: 'src/preload/index.ts', host: 'sheets-host.ts',
    // Движок Excel на Rust: открывает книгу и пишет её по месту, не трогая
    // того, что не правили (docs/office-engine-choice.md: 141 из 146 частей
    // бланка ПДХ — байт в байт)
    sidecar: 'native/xlsx-engine',
  },
};

// На Windows npm и npx — это .cmd, и без оболочки их не запустить: сборка
// выпуска идёт на windows-latest
function run(cmd,args,cwd){
  if(cmd==='npm' && process.env.npm_execpath){
    args=[process.env.npm_execpath,...args];cmd=process.execPath;
  }
  const env={...process.env,GIT_TERMINAL_PROMPT:'0'};
  delete env.DATABASE_URL;
  execFileSync(cmd,args,{cwd,stdio:'inherit',env,shell:cmd==='npm'&&process.platform==='win32'});
}

function source() {
  if (process.env.GENOFFICE_SRC) return resolve(process.env.GENOFFICE_SRC);
  const dir = join(cache,'source');
  if (!existsSync(join(dir, '.git'))) {
    mkdirSync(dir, { recursive: true });
    run('git', ['init', '-q'], dir);
    run('git', ['remote', 'add', 'origin', REPO], dir);
  }
  run('git', ['config','core.autocrlf','false'],dir);
  run('git',['config','core.longpaths','true'],dir);
  try {execFileSync('git',['cat-file','-e',COMMIT+'^{commit}'],{cwd:dir,stdio:'ignore'})}
  catch {run('git', ['fetch', '-q', '--depth', '1', 'origin', 'refs/tags/'+RELEASE], dir)}
  // Only the build-owned source tree is reset; GENOFFICE_SRC is never checked out.

  run('git', ['checkout', '-q', '--force', COMMIT], dir);
  if(execFileSync('git',['rev-parse','HEAD'],{cwd:dir,encoding:'utf8'}).trim()!==COMMIT)throw Error('Unexpected GenOffice revision');
  return dir;
}

/**
 * Запрет внешних соединений. Flux работает без интернета, данные наружу не
 * уходят (flux-data-safety, правило 8). Мост и так глушит вызовы ИИ, а CSP —
 * вторая стена: даже забытый в редакторе запрос наружу браузер не выпустит.
 */
const CSP = "default-src 'self' file: blob: data:; script-src 'self' file:; " +
  "style-src 'self' file: 'unsafe-inline'; img-src 'self' file: blob: data:; font-src 'self' file: blob: data:; " +
  "connect-src 'self' file: blob: data:; worker-src 'self' file: blob:";
// Скрипты — только свои файлы, как в исходном редакторе. file: — портативная
// сборка открывает страницу с диска, и «свой адрес» у неё именно file:;
// наружу это ничего не открывает. blob: в connect-src — мост отдаёт файл
// редактору одноразовой blob-ссылкой. frame-ancestors здесь нет: в <meta>
// браузер его не читает

function inject(html, spec) {
  const csp = spec.script ? CSP.replace("script-src 'self' file:", `script-src 'self' file: ${spec.script}`) : CSP;
  // Мост — раньше скриптов редактора: он должен стоять до того, как редактор
  // спросит свою оболочку
  const bridge = spec.kind === 'bridge' ? `../${spec.bridge || 'flux-bridge.js'}` : './flux-preload.js';
  const head = `<meta http-equiv="Content-Security-Policy" content="${csp}">\n` +
    `<title>Офис</title>\n<script src="${bridge}"></script>\n`;
  // Свой CSP редактора убираем, а не дописываем второй рядом: браузер
  // применяет оба сразу, и чужой запрещал бы то, что нужно мосту
  // (blob-ссылку на открытый файл), а разрешал бы соединения с localhost
  const out = html.replace(/<meta\s+http-equiv="Content-Security-Policy"[^>]*>\s*/gi, '')
    .replace(/<title>[^<]*<\/title>\s*/i, '').replace(/<html lang="[^"]*"/i, '<html lang="ru"').replace(/<head>/i, `<head>\n${head}`);
  if (out === html) throw new Error('в index.html нет <head> — мост вставить некуда');
  return out;
}

async function buildOne(which, src) {
  const spec = APPS[which];
  const app = spec.dir;
  if (!existsSync(join(src,'node_modules','vite','bin','vite.js'))) run('npm', ['ci', '--no-audit', '--no-fund', '--ignore-scripts'], src);

  // Одновременная правка: Yjs внутри редактора — закреплёнными версиями,
  // без записи в lock-файл исходника (он у GenOffice свой)
  if (!existsSync(join(src, 'node_modules', 'y-prosemirror'))) {
    run('npm', ['install', '--no-save', '--no-audit', '--no-fund', '--ignore-scripts', ...COLLAB_DEPS], src);
  }
  // Наш код внутри редактора — рядом с его исходниками (tools/genoffice/inject)
  const injectDir = join(here, 'inject');
  // Правки patches.mjs вносятся во все редакторы разом — и модули совместной
  // правки кладутся во все, чтобы подключённый правкой импорт всегда находился
  for (const [dir, file] of [
    ['apps/docs', 'docs-collab.ts'], ['apps/docs', 'docs-header-merge.ts'], ['apps/docs', 'docs-history-marks.ts'], ['apps/docs', 'editor-readiness.ts'], ['apps/docs', 'flux-ribbon.tsx'], ['apps/docs', 'blank-ribbon.tsx'], ['apps/docs', 'blank-look.ts'], ['apps/docs', 'blank-docs.ts'], ['apps/docs', 'parameter-chip-style.ts'],
    ['apps/sheets', 'sheets-collab.ts'], ['apps/sheets', 'sheets-grid-grow.ts'], ['apps/sheets', 'sheets-collab-policy.ts'], ['apps/sheets', 'sheets-token-overlay.ts'], ['apps/sheets', 'editor-readiness.ts'], ['apps/sheets', 'flux-ribbon.tsx'], ['apps/sheets', 'blank-ribbon.tsx'], ['apps/sheets', 'blank-look.ts'], ['apps/sheets', 'blank-sheets.ts'], ['apps/sheets', 'sheets-idle-chips.ts'], ['apps/sheets', 'sheets-history-marks.ts'], ['apps/sheets', 'parameter-chip-style.ts'], ['apps/sheets', 'sheets-save-checkpoint.ts'],
  ]) {
    mkdirSync(join(src, dir, 'src', 'renderer', 'flux'), { recursive: true });
    await cp(join(injectDir, file), join(src, dir, 'src', 'renderer', 'flux', file));
  }
  if (which === 'sheets') {
    // Главный процесс использует только узкое расширение Electron-заглушки;
    // обычные типы редактора остаются из установленного electron-пакета.
    const typesDir = join(src, 'apps/sheets/src/types');
    mkdirSync(typesDir, { recursive: true });
    await cp(join(injectDir, 'flux-electron.d.ts'), join(typesDir, 'flux-electron.d.ts'));
  }

  // Правки Flux — до сборки (tools/genoffice/patches.mjs)
  for (const line of applyPatches(src)) console.log(`  правка ${line}`);

  const out = join(output, 'public', 'genoffice', which);
  rmSync(out, { recursive: true, force: true });
  run(process.execPath, [join(src,'node_modules','vite','bin','vite.js'), 'build', '--config', 'vite.renderer.config.ts', '--base', './', '--outDir', out, '--emptyOutDir'], join(src, app));

  const index = join(out, 'index.html');
  writeFileSync(index, inject(readFileSync(index, 'utf8'), spec));
  if (spec.kind === 'ipc') await buildIpc(which, spec, src, out);

  const base = join(output, 'public', 'genoffice');
  for (const b of ['flux-bridge.js', 'md-bridge.js']) await cp(join(here, b), join(base, b));
  // Значки Lucide и Lobe встроены в редакторы, на их лицензии ссылается NOTICE
  for (const f of ['LICENSE', 'NOTICE', 'LICENSE-LUCIDE.txt', 'LICENSE-LOBE-ICONS.txt']) if (existsSync(join(src, f))) await cp(join(src, f), join(base, f));
  writeFileSync(join(base, 'SOURCE.txt'), `GenOffice ${RELEASE} ${REPO}\nкоммит ${COMMIT}\nлицензия Apache-2.0 (LICENSE, NOTICE)\n`);
  console.log(`Flux Office: «${which}» собран в ${out}`);
}

/**
 * Редактор со своим preload и главным процессом.
 *   - preload — для страницы: «electron» → shims/electron-renderer.js, его
 *     ipcRenderer ходит к окну Flux, а оно — на сервер;
 *   - главный процесс — для сервера: «electron» → shims/electron-main.ts,
 *     process.resourcesPath → каталог сборки (там wasm/).
 * Серверная часть ложится в genoffice-server/ (в репозиторий не идёт).
 */
async function buildIpc(which, spec, src, out) {
  const { build } = await import('esbuild');
  const appDir = join(src, spec.dir);
  await build({
    entryPoints: [join(appDir, spec.preload)], bundle: true, platform: 'browser', format: 'iife',
    target: 'es2022', outfile: join(out, 'flux-preload.js'), logLevel: 'warning',
    alias: { electron: join(here, 'shims', 'electron-renderer.js') },
    // Браузерный preload не имеет Node process; флаг отладки всегда выключен.
    define: { 'process.env.GENOFFICE_DEBUG_HOOKS': '"0"' },
  });
  await cp(join(here, 'inject', spec.host), join(appDir, 'src', 'flux-host.ts'));
  const server = join(output, 'genoffice-server');
  mkdirSync(join(server, 'wasm'), { recursive: true });
  await build({
    entryPoints: [join(appDir, 'src', 'flux-host.ts')], bundle: true, platform: 'node', format: 'cjs',
    target: 'node20', outfile: join(server, `${which}.cjs`), logLevel: 'warning',
    alias: { electron: join(here, 'shims', 'electron-main.ts') },
    define: { 'process.resourcesPath': 'globalThis.__FLUX_GENOFFICE_RES', 'import.meta.url': '__flux_import_meta_url' },
    // import.meta.url в CommonJS — путь самой сборки: по нему ищутся соседние файлы
    banner: { js: 'const __flux_import_meta_url = require("url").pathToFileURL(__filename).href;' },
    external: ['electron-updater'],
  });
  if (spec.sidecar) {
    const crate = join(appDir, spec.sidecar);
    const exe = process.platform === 'win32' ? 'xlsx-sidecar.exe' : 'xlsx-sidecar';
    const built = join(crate, 'target', 'release', exe);
    if (!existsSync(built) || process.env.GENOFFICE_REBUILD_SIDECAR) run('cargo', ['build', '--release', '--locked'], crate);
    await cp(built, join(server, exe));
  }
  for (const [from, to] of spec.wasm || []) {
    const hit = [join(appDir, 'node_modules', from), join(src, 'node_modules', from)].find((p) => existsSync(p));
    if (!hit) throw new Error(`нет ${from}: без него ${which} на сервере не заработает`);
    await cp(hit, join(server, to));
  }
  console.log(`  ${which}: preload для страницы и главный процесс для сервера собраны`);
}

function fingerprint(){
  const hash=createHash('sha256').update(COMMIT).update(process.platform).update(process.arch);
  for(const name of readdirSync(here,{recursive:true}).sort()){
    const file=join(here,name);
    if(statSync(file).isFile()) hash.update(name).update(readFileSync(file));
  }
  return hash.digest('hex');
}
function verify(dir){
  const base=join(dir,'public','genoffice');
  if(!readFileSync(join(base,'SOURCE.txt'),'utf8').includes(COMMIT))throw Error('Unexpected GenOffice version');
  for(const [name,spec] of Object.entries(APPS)){
    const html=readFileSync(join(base,name,'index.html'),'utf8');
    if(!html.includes('Content-Security-Policy')||!html.includes(spec.kind==='ipc'?'flux-preload.js':spec.bridge||'flux-bridge.js'))throw Error('Flux bridge missing: '+name);
    for(const match of html.matchAll(/(?:src|href)="(\.\/?assets\/[^"?#]+)/g)) statSync(join(base,name,match[1]));
  }
  for(const asset of ['LICENSE','NOTICE','flux-bridge.js','md-bridge.js','pdf/flux-preload.js','sheets/flux-preload.js'])
    if(!statSync(join(base,asset)).size)throw Error('Missing '+asset);
  for(const asset of ['pdf.cjs','sheets.cjs',process.platform==='win32'?'xlsx-sidecar.exe':'xlsx-sidecar',...APPS.pdf.wasm.map(pair=>pair[1])])
    if(!statSync(join(dir,'genoffice-server',asset)).size)throw Error('Missing '+asset);
}
async function main() {
  const arg=process.argv[2]||'docs';
  // Проверка готовой сборки перед упаковкой: `build.mjs verify [папка программы]`
  if(arg==='verify'){
    const dir=resolve(process.argv[3]||root);
    try{verify(dir);console.log('Flux Office '+RELEASE+' на месте: '+dir);}
    catch(e){console.error('Редакторы Офиса собраны не полностью: '+(e?.message||e));process.exitCode=1;}
    return;
  }
  const list=automatic||arg==='all'?Object.keys(APPS):[arg];
  for(const w of list)if(!Object.hasOwn(APPS,w))throw Error('Неизвестный редактор '+w);
  const key=fingerprint(), marker=join(cache,'complete');
  let valid=false;
  if(automatic && !process.env.GENOFFICE_SRC && existsSync(marker) && readFileSync(marker,'utf8')===key){
    try {verify(output);valid=true}catch{}
  }
  if(!valid){
    if(automatic)rmSync(marker,{force:true});
    const src=source();
    for(const w of list)await buildOne(w,src);
    if(list.length===Object.keys(APPS).length)verify(output);
    if(automatic&&!process.env.GENOFFICE_SRC)writeFileSync(marker,key);
  }
  if(automatic){
    for(const name of ['public/genoffice','genoffice-server']){
      await cp(join(output,name),join(root,name),{recursive:true,force:true});
    }
    verify(root);
    console.log('Flux Office '+RELEASE+' ready ('+(valid?'cache':'built')+')');
  }
}

main().catch(e=>{
  console.error('Flux Office '+RELEASE+': '+(e?.message||e));
  // A background update must never replace a running build with a partial office package.
  if(process.argv[2]!=='prepare'||root.split(/[\\/]/).includes('updates-lkin')){
    process.exitCode=1;
  }else{
    console.warn('Редакторы не обновлены. Проверьте доступ к GitHub, npm и Cargo. Повтор: npm run build:office');
  }
});
