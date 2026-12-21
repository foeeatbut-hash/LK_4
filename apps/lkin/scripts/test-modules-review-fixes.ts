/**
 * Модули Flux: находки проверки LK_3 (M2, M3, M4, M5, M7–M12, M14, M16, R2C-10).
 *
 * Без браузера: Worker WebAssembly подставной (повторяет протокол moduleWasm.worker.ts),
 * модуль .wasm — настоящий (scripts/fixtures/wasmBuilder). Хосты Python и TS в iframe здесь не
 * поднимаются: R2C-10 проверяется по исходнику (см. ниже), браузерные наборы — у владельца.
 */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fluxModule } from './fixtures/wasmBuilder';
import { wasmProblem } from '../modules/engine/wasmInspect';
import { comDenied } from '../modules/connections/model';
import { saveNameProblem } from '../modules/page/model';
import { addressClass, embeddedIPv4 } from '../modules/connections/address';
import { withDeterminism } from '../modules/runtime/deterministic';
import { ModuleCompute, type ComputeDeps } from '../src/services/moduleCompute';
import { ComputeScheduler } from '../modules/engine/scheduler';
import { createWasmRunner } from '../src/services/moduleComputeHost';
import { createProgramStateStore } from '../src/services/moduleStateStorage';
import { bridge } from '../src/services/moduleReleaseService';
import { MEMORY_LIMIT_BYTES } from '../modules/storage/model';
import { csvCell } from '../server/moduleJournal';
import { conflicts, resourceClaim } from '../verification/runner';

let passed = 0;
const ok = (c: unknown, what: string) => { assert.ok(c, what); passed++; console.log(`✓ ${what}`); };

/** Worker WebAssembly по протоколу moduleWasm.worker.ts: помнит не больше `cap` модулей */
class FakeWasmWorker {
  onmessage: ((e: { data: any }) => void) | null = null;
  onerror: (() => void) | null = null;
  loaded: string[] = [];
  received = 0;
  constructor(private cap = 4) {}
  postMessage(data: any) {
    this.received++;
    queueMicrotask(() => {
      let reply: any;
      if (!this.loaded.includes(data.fingerprint)) {
        if (!data.module) reply = { id: data.id, type: 'failed', need: true, code: 'UNAVAILABLE', detail: 'need-module' };
        else { this.loaded.push(data.fingerprint); if (this.loaded.length > this.cap) this.loaded.shift(); }
      }
      reply ||= { id: data.id, type: 'done', output: '{"state":{},"calc":{"out":{}}}' };
      this.onmessage?.({ data: reply });
    });
  }
  terminate() {}
  forget(fp: string) { this.loaded = this.loaded.filter((x) => x !== fp); }
}

async function main() {
  // ── M2: Worker вытеснил модуль — окно присылает его заново ──
  const fw = new FakeWasmWorker();
  const runner = createWasmRunner(() => fw as unknown as Worker);
  const bytes = fluxModule();
  await runner.run('fp-a', bytes, '{}', 0, 5000);
  fw.forget('fp-a');
  const again = await runner.run('fp-a', bytes, '{}', 0, 5000).then(() => 'ok', (e) => e.code);
  ok(again === 'ok', 'M2: модуль вытеснен из Worker — повторный расчёт присылает его заново, а не падает UNAVAILABLE');
  const worker = readFileSync('src/workers/moduleWasm.worker.ts', 'utf8');
  ok(/need: true/.test(worker), 'M2: Worker отвечает отдельным признаком need, а не только текстом');

  // ── M3: импортированная память плюс своя ──
  const twoMem = fluxModule({ extraImports: [{ module: 'env', name: 'memory', memory: { min: 1, max: 4 } } as any], memory: { min: 1, max: 65536 } });
  ok(/Несколько памятей/.test(wasmProblem(twoMem)), 'M3: env.memory и своя вторая память — модуль отвергнут');
  ok(wasmProblem(fluxModule()) === '', 'M3: обычный модуль с одной памятью проходит');

  // ── M4: без главного процесса — предел памяти окна ──
  ok(bridge() === undefined, 'в веб-окне моста нет');
  const store = createProgramStateStore({ moduleId: 'm', version: '1', userId: 'u', channel: 'stable' });
  ok((await store.keep({ big: 'я'.repeat(MEMORY_LIMIT_BYTES) }))?.code === 'LIMIT', 'M4: состояние больше 256 КиБ без главного процесса — LIMIT');
  ok((await store.keep({ small: 1 })) === undefined && (await store.load()).small === 1, 'M4: обычное состояние сохраняется');

  // ── M7, M8 ──
  for (const id of ['MMC20.Application', 'WindowsInstaller.Installer', 'Microsoft.XMLDOM', 'HNetCfg.FwPolicy2', 'Microsoft.Windows.ActCtx', 'Sapi.SpVoice']) ok(comDenied(id), `M7: ${id} — опасный объект`);
  ok(!comDenied('E3.Application') && !comDenied('E3.Job'), 'M7: E3.series не закрыт');
  for (const ext of ['chm', 'iso', 'vhd', 'xll', 'docm', 'xlsm', 'settingcontent-ms', 'appinstaller']) ok(saveNameProblem(`отчёт.${ext}`) !== '', `M8: .${ext} не отдаётся`);
  ok(saveNameProblem('отчёт.xlsx') === '' && saveNameProblem('отчёт.pdf') === '', 'M8: обычные документы отдаются');

  // ── M9: NAT64 и SIIT разворачиваются ──
  ok(embeddedIPv4('64:ff9b::7f00:1') === '127.0.0.1', 'M9: из 64:ff9b::7f00:1 извлекается 127.0.0.1');
  ok(addressClass('64:ff9b::7f00:1') === 'loopback', 'M9: NAT64 к петле — петля, а не «частный»');
  ok(addressClass('64:ff9b::a9fe:a9fe') === 'blocked', 'M9: NAT64 к адресу метаданных облака — закрыт');
  ok(addressClass('::ffff:0:169.254.169.254') === 'blocked', 'M9: SIIT к метаданным — закрыт');
  ok(addressClass('64:ff9b::808:808') === 'public', 'M9: NAT64 к публичному адресу — публичный');
  ok(addressClass('64:ff9b:1::1') === 'blocked', 'M9: NAT64 своей сети — закрыт');
  ok(addressClass('::ffff:10.0.0.1') === 'private' && addressClass('8.8.8.8') === 'public' && addressClass('::1') === 'loopback', 'M9: прежние случаи не сломаны');

  // ── M11: Date() без new ──
  const out = await withDeterminism(1, () => ({ str: (Date as any)(), now: Date.now(), at: new Date().getTime(), given: new Date(5).getTime(), inst: new Date() instanceof Date }));
  ok(typeof out.str === 'string' && out.str === new Date(0).toString(), 'M11: Date() без new возвращает строку замершего времени');
  ok(out.now === 0 && out.at === 0 && out.given === 5 && out.inst, 'M11: new Date(), Date.now() и instanceof работают');
  ok(Date.now() > 0, 'M11: настоящий Date вернулся после расчёта');

  // ── M10, M12: очередь вызова и забытые источники ──
  const fetched: string[] = []; const keys: string[] = [];
  const scheduler = new ComputeScheduler({ slots: 2 });
  const realRun = scheduler.run.bind(scheduler);
  (scheduler as any).run = (p: any, key: string, fn: any) => { keys.push(key); return realRun(p, key, fn); };
  const failures: string[] = [];
  const deps: ComputeDeps = {
    scheduler,
    wasm: { workers: 0, stopAll() {}, keepOnly() {}, async run() { return { output: '{"state":{},"calc":{"out":{}}}', from: 'cache' as const }; } },
    python: { loaded: false, unload() {}, async run() { throw Object.assign(new Error('x'), { code: 'TIMEOUT' }); } },
    fetchFile: async (id, file) => { fetched.push(`${id}/${file}`); return new TextEncoder().encode('x'); },
    sha256: async () => 'f'.repeat(64), pythonIdleMinutes: () => 5,
    onFailure: (id, v, kind) => failures.push(`${id}:${kind}`),
    setTimer: () => null, clearTimer: () => {},
  };
  const c = new ModuleCompute(deps);
  const target = { moduleId: 'm', version: '1.0.0', language: 'wasm' as const };
  await c.compute(target, {}, 'active');
  await c.compute(target, {}, 'active');
  ok(fetched.length === 1, 'M12: в открытом окне логика берётся из кэша');
  c.cancel('m');
  await c.compute(target, {}, 'active');
  ok(fetched.length === 2, 'M12: после закрытия программы файл логики читается заново (новая сборка той же версии)');
  await c.compute(target, {}, 'active', { queueKey: 'call:caller' }, false);
  ok(keys[keys.length - 1] === 'call:caller', 'M10: метод другой программы идёт в очередь вызывающей');
  await c.compute({ moduleId: 'p', version: '1', language: 'python' }, {}, 'active', {}, false).catch(() => undefined);
  ok(failures.length === 0, 'M10: сбой с report=false не пишется в счётчик вызываемой');
  ok(/compute\(target, input, 'active', callerId \? \{ queueKey: `call:\$\{callerId\}` \} : \{\}, false\)/.test(readFileSync('src/services/moduleProgramCall.ts', 'utf8')), 'M10: окно зовёт метод с report=false');

  // ── R2C-10: страховочный таймер — TIMEOUT, а не DENIED ──
  for (const file of ['src/services/moduleComputeHost.ts', 'src/services/moduleComputeTsHost.ts']) {
    ok(/setTimeout\(\(\) => \{ waiting\.delete\(id\); unload\(\); reject\(new ComputeError\('TIMEOUT'\)\)/.test(readFileSync(file, 'utf8')), `R2C-10: ${file} снимает свой расчёт до выгрузки`);
  }

  // ── M14 ──
  for (const v of ['=1+1', ' =1', '\t=1', '\r=1', '  +1', '@x', '-1']) ok(csvCell(v).startsWith(`"'`), `M14: «${JSON.stringify(v)}» экранируется`);
  ok(csvCell('текст =1') === '"текст =1"' && csvCell('a"b') === '"a""b"', 'M14: обычный текст и кавычки — как раньше');

  // ── M16 ──
  ok(JSON.stringify(resourceClaim(['exclusive:db'])) === JSON.stringify({ whole: false, names: ['db'] }), 'M16: exclusive:db занимает только ресурс db');
  ok(!conflicts(['exclusive:db'], new Set(['ui']), false, 1), 'M16: exclusive:db идёт рядом с набором на другом ресурсе');
  ok(conflicts(['exclusive:db'], new Set(['db']), false, 1), 'M16: и не идёт рядом с набором на том же ресурсе');
  ok(conflicts(['exclusive'], new Set(), false, 1), 'M16: полный exclusive ждёт, пока очередь пуста');

  // ── M5: платформа в веб-ревизии выключена, опасного пути раздачи нет ──
  const serverFiles = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? serverFiles(join(dir, e.name)) : e.name.endsWith('.ts') ? [join(dir, e.name)] : []);
  const servesProgramFiles = serverFiles('server').filter((f) => /\/api\/modules\/releases\/[^'"`]*\/file|registerSchemesAsPrivileged|protocol\.handle\(/.test(readFileSync(f, 'utf8')));
  ok(servesProgramFiles.length === 0, 'M5: сервер не раздаёт файлы программ (маршрута нет — без MODULE_CSP/PAGE_CSP и проверки подписи он не появляется)');
  ok(/screenshots: \[\]/.test(readFileSync('server/moduleListings.ts', 'utf8')), 'M5: витрина не даёт ссылок на несуществующий маршрут снимков');
  ok(/src=\{`flux-module:\/\//.test(readFileSync('src/components/modules/ModuleFrame.tsx', 'utf8')), 'M5: кадр программы грузится только по flux-module://, не по http');

  console.log(`✓ Модули Flux, находки проверки: ${passed} проверок пройдено`);
}
main().then(() => process.exit(0), (e) => { console.error('✗', e); process.exit(1); });
