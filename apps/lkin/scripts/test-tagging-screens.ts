/**
 * «Тегирование», второй круг (G2): экраны и проверки по specs/tagging-design.md + part2.
 * Чистые правила и маршруты на отдельной SQLite-базе (порт 3520).
 *
 *  • поиск сверху: тег (короткий и полный), тег проекта, прежнее обозначение, GUID, модель, двойники;
 *  • «Оборудование» → плашка «Теги: черновик · N» (system-tags) и адрес «Открыть в Тегировании»;
 *  • код проекта после первой выдачи не меняется (PUT /api/projects/:id — 409), без выдачи — меняется;
 *  • проект АЭС: «у позиции АЭС не заполнено …» (ошибка, наследование от владельца), выдача — 409;
 *  • JSON для Екуба: файл на установку с именем от GUID, zip при нескольких, PreviousTag, Iec81346Class,
 *    EquipmentTag;
 *  • КИП: признаки проекта как условия (дренаж → LS, АЭС → VT/ST обязательны), ограничитель MS
 *    парового увлажнителя, «привод с возвратной пружиной при N»;
 *  • генерация номера по схеме не берёт номер счётчика, если тег не собирается (V3).
 *
 * Запуск: npx tsx scripts/test-tagging-screens.ts
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import express from 'express';
import { bootstrapLocalDatabase } from '../server/databaseBootstrap.js';
import { setPrisma, setBroadcaster } from '../server/context.js';
import { withVersionBump } from '../server/versionBump.js';
import { registerTaggingRoutes } from '../server/routes/tagging.js';
import { registerTaggingItemRoutes } from '../server/routes/taggingItems.js';
import { registerProjectRoutes } from '../server/routes/projects.js';
import {
  STARTER_CLASSES, STARTER_KIP_RULES, checkPositions, ekubUnitFiles, hasSpringReturn, proposeKip, searchPositions, tagSearchKey,
  type KipPositionLike, type PositionLike,
} from '../src/tagging/internal/index.js';
import { systemTagsText, taggingHrefOf } from '../src/components/tagging/lk/systemTags.js';

const require = createRequire(import.meta.url);
const { PrismaClient } = require('../prisma-clients/client-sqlite');
const { PrismaBetterSqlite3 } = require('@prisma/adapter-better-sqlite3');
const JSZip = require('jszip');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'flux-tag-g2-'));
const dbPath = path.join(root, 'fixture.sqlite');
const raw = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: `file:${dbPath}` }) });
const db = withVersionBump(raw);
const PORT = Number(process.env.G2_PORT || 3520);
let checks = 0;
const check = (label: string, condition: unknown, detail?: unknown) => {
  assert.ok(condition, `${label}${detail === undefined ? '' : `: ${JSON.stringify(detail).slice(0, 900)}`}`);
  checks++;
  console.log(`✓ ${label}`);
};
const perms = (list: string[]) => JSON.stringify(Object.fromEntries(list.map((p) => [p, { enabled: true, until: null }])));
const USERS: Record<string, any> = {
  eng: { id: 'u1', name: 'Инженер', role: 'ENGINEER', isActive: true, permissions: perms(['tagging.view', 'tagging.edit', 'tagging.scheme', 'project.manage']) },
  viewer: { id: 'u3', name: 'Зритель', role: 'ENGINEER', isActive: true, permissions: perms(['tagging.view']) },
};

function pure() {
  console.log('── чистые правила');
  // Поиск
  const positions = [
    { id: 'aaaa1111-0000-4000-8000-000000000001', level: 'unit', unitNo: 1, code: 'U001', status: 'draft', name: 'П1' },
    { id: 'bbbb2222-0000-4000-8000-000000000002', level: 'aggregate', unitNo: 1, code: 'U001-V01', status: 'approved', name: 'Вентилятор', elementId: 'el-v1', projectTag: '10SAT60AH001_KN01', params: { 'Вентилятор / Модель': 'ВОСК72Б' } },
    { id: 'cccc3333-0000-4000-8000-000000000003', level: 'aggregate', unitNo: 1, code: 'U001-F01', status: 'draft', name: 'Фильтр G4' },
  ];
  const des = [{ positionId: 'cccc3333-0000-4000-8000-000000000003', scheme: 'PROJECT', value: '10SAT60AH001_KT07', status: 'superseded' }];
  const s = (q: string) => searchPositions(q, positions, des, '25017');
  check('поиск: короткий тег', s('U001-V01')[0]?.positionId === positions[1].id && s('U001-V01')[0]?.why === 'tag', s('U001-V01'));
  check('поиск: полный тег с кодом проекта, без регистра и пробелов', s(' 25017-u001-f01 ')[0]?.positionId === positions[2].id);
  check('поиск: тег проекта', s('AH001_KN01')[0]?.why === 'project');
  check('поиск: прежнее обозначение (заменённый тег проекта)', s('KT07')[0]?.positionId === positions[2].id && s('KT07')[0]?.why === 'alias');
  check('поиск: GUID позиции и узла «Оборудования»', s('bbbb2222')[0]?.why === 'guid' && s('el-v1')[0]?.positionId === positions[1].id, s('bbbb2222'));
  check('поиск: модель из XML', s('воск72')[0]?.why === 'model' && s('воск72')[0]?.value === 'ВОСК72Б');
  check('поиск: кириллица-двойник в теге находится как латиница', tagSearchKey('U001-К01') === 'U001-K01' && s('АН001_КN01')[0]?.why === 'project' && s('U001-Ф').length === 0);
  check('поиск: одна буква — ничего', s('V').length === 0);

  // Плашка в «Оборудовании»
  check('плашка: черновики — жёлтая «Теги: черновик · N»', systemTagsText({ unit: { id: 'u', fullCode: '25017-U001' }, total: 5, drafts: 3 }).text === 'Теги: черновик · 3' && systemTagsText({ unit: { id: 'u', fullCode: '' }, total: 5, drafts: 3 }).warn);
  check('плашка: без черновиков и без тегов — спокойный текст', !systemTagsText({ unit: { id: 'u', fullCode: '' }, total: 5, drafts: 0 }).warn && /ещё нет/.test(systemTagsText({ unit: null, total: 0, drafts: 0 }).text));
  check('«Открыть в Тегировании» ведёт на вкладку «Установки» к этой установке', taggingHrefOf('abc') === '/tagging?tab=units&position=abc' && taggingHrefOf(null) === '/tagging?tab=units');

  // КИП: признаки проекта
  const P = (id: string, level: KipPositionLike['level'], classCode: string, parentId: string | null, extra: Partial<KipPositionLike> = {}): KipPositionLike => ({ id, level, classCode, parentId, status: 'draft', code: id, name: '', airOrder: 0, source: 'xml', attrs: {}, ...extra });
  const unit = [P('U1', 'unit', '', null), P('X01', 'aggregate', 'X', 'U1', { airOrder: 2 }), P('V01', 'aggregate', 'V', 'U1', { airOrder: 3 }), P('Y01', 'aggregate', 'Y', 'U1', { airOrder: 4, name: 'Увлажнитель паровой' })];
  const plain = proposeKip(unit, STARTER_KIP_RULES, STARTER_CLASSES);
  const drain = proposeKip(unit, STARTER_KIP_RULES, STARTER_CLASSES, new Set(), { drainage: true });
  check('без признака «есть дренаж» реле уровня в поддоне не предлагается, с признаком — предлагается', !plain.proposals.some((p) => p.rule === 'X-LS') && drain.proposals.some((p) => p.rule === 'X-LS'));
  const npp = proposeKip(unit, STARTER_KIP_RULES, STARTER_CLASSES, new Set(), { nuclear: true });
  check('VT и ST вентилятора: по выбору, у проекта АЭС — обязательны', plain.proposals.find((p) => p.rule === 'V-VT')?.required === false && npp.proposals.find((p) => p.rule === 'V-VT')?.required === true && npp.proposals.find((p) => p.rule === 'V-ST')?.required === true);
  check('паровой увлажнитель: ограничитель максимальной влажности MS обязателен', plain.proposals.find((p) => p.rule === 'Y-STEAM-MS')?.required === true && plain.proposals.find((p) => p.rule === 'Y-STEAM-MS')?.kipCode === 'MS');
  check('сотовый увлажнитель — без ограничителя', !proposeKip([P('U1', 'unit', '', null), P('Y01', 'aggregate', 'Y', 'U1', { name: 'Увлажнитель сотовый' })], STARTER_KIP_RULES, STARTER_CLASSES).proposals.some((p) => p.rule === 'Y-STEAM-MS'));
  check('код MS есть в стартовом справочнике кодов (ГОСТ 21.208, КИП)', STARTER_CLASSES.some((c) => c.code === 'MS' && c.rule === 'kip'));
  const gone = proposeKip([...unit, P('X01-LS01', 'component', 'LS', 'X01', { source: 'kip-auto', attrs: { rule: 'X-LS', purpose: 'уровень в поддоне' } })], STARTER_KIP_RULES, STARTER_CLASSES, new Set(), {});
  check('признак проекта снят — подобранный LS в «больше не нужны»', gone.obsolete.some((o) => o.positionId === 'X01-LS01'), gone.obsolete);

  // Проверки: возвратная пружина, атрибуты АЭС
  const L = (id: string, level: PositionLike['level'], classCode: string, parentId: string | null, seq: number, code: string, extra: Partial<PositionLike> = {}): PositionLike => ({ id, level, unitNo: 1, classCode, seq, parentId, code, status: 'draft', source: 'xml', attrs: {}, ...extra });
  const base = [
    L('u', 'unit', '', null, 0, 'U001', { attrs: { safetyClass: '3', seismic: 'II', channel: 'нет', building: '10UKA', room: 'A101' } }),
    L('k', 'aggregate', 'K', 'u', 1, 'U001-K01', { name: 'Клапан наружный' }),
    L('km', 'component', 'M', 'k', 1, 'U001-K01-M01', { name: 'Электропривод LM24A' }),
    L('n', 'aggregate', 'N', 'u', 1, 'U001-N01', { name: 'Нагреватель водяной' }),
  ];
  const ctx = { classes: STARTER_CLASSES, projectCode: '25017' };
  const spring = (list: PositionLike[]) => checkPositions(list, ctx).filter((i) => i.code === 'spring-return');
  check('наружный клапан при водяном нагревателе, привод без пружины — предупреждение у привода', spring(base).length === 1 && spring(base)[0].positionId === 'km' && spring(base)[0].severity === 'warning');
  check('привод с пружиной по модели (LF24-S) или по атрибуту — без предупреждения', !spring(base.map((p) => (p.id === 'km' ? { ...p, name: 'Электропривод LF24-S' } : p))).length && !spring(base.map((p) => (p.id === 'km' ? { ...p, attrs: { spring: 'да' } } : p))).length && hasSpringReturn({ ...base[2], text: 'Возвратная пружина: есть' }));
  check('без водяного нагревателя (только электрический) — без предупреждения', !spring([...base.filter((p) => p.id !== 'n'), L('n2', 'aggregate', 'N', 'u', 2, 'U001-N02'), L('ek', 'component', 'EK', 'n2', 1, 'U001-N02-EK01')]).length);
  const npc = (list: PositionLike[]) => checkPositions(list, { ...ctx, project: { nuclear: true } }).filter((i) => i.code === 'nuclear-attrs');
  check('проект не АЭС — атрибуты АЭС не проверяются', !checkPositions(base.map((p) => ({ ...p, attrs: {} })), ctx).some((i) => i.code === 'nuclear-attrs'));
  check('АЭС: атрибуты установки наследуются агрегатами и компонентами', npc(base).length === 0, npc(base));
  const bare = npc(base.map((p) => (p.id === 'u' ? { ...p, attrs: { safetyClass: '3' } } : p)));
  check('АЭС: «у позиции АЭС не заполнено …» — ошибка с перечнем', bare.length === 4 && bare.every((i) => i.severity === 'error') && /не заполнено: категория сейсмостойкости, канал, здание, помещение/.test(bare[0].message), bare[0]);

  // JSON для Екуба
  const ek = [
    { id: 'U-1', level: 'unit' as const, unitNo: 1, classCode: '', parentId: null, code: 'U001', status: 'draft', projectTag: '10SAT60AH001' },
    { id: 'F-1', level: 'aggregate' as const, unitNo: 1, classCode: 'F', parentId: 'U-1', code: 'U001-F01', status: 'draft', airOrder: 1, projectTag: '10SAT60AH001_KT02', approvedAt: '2026-12-20' },
    { id: 'F-2', level: 'aggregate' as const, unitNo: 1, classCode: 'F', parentId: 'U-1', code: 'U001-F02', status: 'draft', airOrder: 3 },
    { id: 'V-1', level: 'aggregate' as const, unitNo: 1, classCode: 'V', parentId: 'U-1', code: 'U001-V01', status: 'draft', airOrder: 4 },
    { id: 'M-1', level: 'component' as const, unitNo: 1, classCode: 'M', parentId: 'V-1', code: 'U001-V01-M01', status: 'draft', airOrder: 5 },
    { id: 'N-1', level: 'aggregate' as const, unitNo: 1, classCode: 'N', parentId: 'U-1', code: 'U001-N01', status: 'draft', airOrder: 2 },
    { id: 'EK-1', level: 'component' as const, unitNo: 1, classCode: 'EK', parentId: 'N-1', code: 'U001-N01-EK01', status: 'draft', airOrder: 2 },
    { id: 'U-2', level: 'unit' as const, unitNo: 2, classCode: '', parentId: null, code: 'U002', status: 'draft' },
  ];
  const files = ekubUnitFiles(ek, STARTER_CLASSES, [
    { positionId: 'F-1', scheme: 'PROJECT', value: '10SAT60AH001_KT01', valueNorm: '10SAT60AH001_KT01', status: 'superseded', validTo: '2026-12-19' },
    { positionId: 'V-1', scheme: 'INTERNAL', value: 'U001-V03', valueNorm: 'U001-V03', status: 'superseded' },
  ], '25017', 4, '2026-12-20T10:00:00.000Z');
  const f1 = files[0].json;
  const el = (id: string) => f1.Elements.find((e: any) => e.ElementUid === id);
  check('Екуб: файл на установку, имя от GUID установки', files.length === 2 && files[0].name === 'U-1.json' && files[1].name === 'U-2.json' && f1.SchemaVersion === 'lk.e3.unit/1' && f1.ExportRevision === 4);
  check('Екуб: PreviousTag — заменённый тег проекта; без прежнего — внутренний; псевдоним — у позиции без тега проекта', el('F-1').PreviousTag === '10SAT60AH001_KT01' && f1.PreviousTag === '25017-U001' && el('V-1').PreviousTag === '25017-U001-V03' && el('F-2').PreviousTag === '');
  check('Екуб: Iec81346Class из справочника (V — GQ, M — MA)', el('V-1').Iec81346Class === 'GQ' && el('M-1').Iec81346Class === 'MA' && el('F-1').Iec81346Class === '');
  check('Екуб: EquipmentTag — подпись плагина (Fp1, Fp2, В, Э), у двигателя нет', el('F-1').EquipmentTag === 'Fp1' && el('F-2').EquipmentTag === 'Fp2' && el('V-1').EquipmentTag === 'В' && el('N-1').EquipmentTag === 'Э' && el('M-1').EquipmentTag === null);
  check('Екуб: InternalStatus черновика и утверждённого', el('F-1').InternalStatus === 'approved' && el('F-2').InternalStatus === 'draft' && el('F-1').TagStatus === 'confirmed');
}

async function main() {
  pure();
  let server: any;
  try {
    const schema = fs.readFileSync(path.join(process.cwd(), 'prisma/schema.prisma'), 'utf8');
    await bootstrapLocalDatabase(dbPath, raw, schema, () => {});
    setPrisma(db);
    setBroadcaster(() => {});
    await raw.project.create({ data: { id: 'p1', name: 'Атом', code: '25017' } });
    await raw.project.create({ data: { id: 'p3', name: 'Без выдач', code: '30001' } });
    await raw.equipmentSystem.create({ data: { id: 's1', name: 'П1', projectId: 'p1' } });
    await raw.equipmentSystem.create({ data: { id: 's2', name: 'В1', projectId: 'p1' } });
    await raw.equipmentSystem.create({ data: { id: 's3', name: 'П3 без тегов', projectId: 'p1' } });
    await raw.monoblock.create({ data: { id: 'm1', name: 'мн1', systemId: 's1' } });
    await raw.monoblock.create({ data: { id: 'm2', name: 'мн2', systemId: 's2' } });
    const el = (id: string, mono: string, name: string, role: string, extra: Record<string, unknown> = {}) => raw.componentElement.create({ data: { id, name, itemCode: id, monoblockId: mono, role, ...extra } });
    await el('b1', 'm1', 'Блок 1.1, клапан наружный', 'БЛОК', { equipType: 'КЛАПАН', sourceOrder: 1 });
    await el('act', 'm1', 'Электропривод LM24A', 'ПРИВОД', { parentElementId: 'b1', sourceOrder: 2, sourceKind: 'cadConnAct' });
    await el('b2', 'm1', 'Блок 1.2, фильтр G4', 'БЛОК', { equipType: 'ФИЛЬТР', sourceOrder: 3 });
    await el('b3', 'm1', 'Блок 1.3, нагреватель', 'БЛОК', { equipType: 'НАГРЕВАТЕЛЬ', sourceOrder: 4 });
    await el('h1', 'm1', 'Нагреватель ВНВ', 'НАГРЕВАТЕЛЬ', { parentElementId: 'b3', sourceOrder: 5, sourceKind: 'cadHeater' });
    await el('b5', 'm1', 'Блок 2.2, вентилятор', 'БЛОК', { equipType: 'ВЕНТИЛЯТОР', sourceOrder: 6 });
    await el('v1', 'm1', 'Вентилятор', 'ВЕНТИЛЯТОР', { parentElementId: 'b5', sourceOrder: 7, sourceKind: 'cadFanFreeAssem', specs: JSON.stringify({ groups: [{ title: 'Вентилятор', params: [{ key: 'Модель', value: 'ВОСК72Б' }] }] }) });
    await el('mot', 'm1', 'Двигатель АИР63B2', 'ДВИГАТЕЛЬ', { parentElementId: 'v1', sourceOrder: 8, sourceKind: 'cadEMotor' });
    await el('w1', 'm2', 'Блок вентилятора вытяжки', 'БЛОК', { equipType: 'ВЕНТИЛЯТОР', sourceOrder: 1 });

    const app = express();
    app.use(express.json({ limit: '5mb' }));
    app.use((req, _res, next) => { (req as any).authUser = USERS[String(req.headers['x-user'] || 'eng')]; next(); });
    registerTaggingRoutes(app);
    registerTaggingItemRoutes(app);
    registerProjectRoutes(app, { enforce: async () => true, notifyAll: async () => {} });
    server = await new Promise<any>((resolve, reject) => { const l = app.listen(PORT, '127.0.0.1', () => resolve(l)); l.on('error', reject); });
    const origin = `http://127.0.0.1:${PORT}`;
    const http = async (who: string, method: string, url: string, body?: unknown) => {
      const r = await fetch(`${origin}${url}`, { method, headers: { 'content-type': 'application/json', 'x-user': who }, body: body === undefined ? undefined : JSON.stringify(body) });
      const text = await r.text();
      let json: any = null;
      try { json = JSON.parse(text); } catch { json = { text }; }
      return { status: r.status, body: json };
    };
    const send = (who: string, method: string, url: string, body?: unknown) => http(who, method, `/api/projects/p1/tagging/lk${url}`, body);

    console.log('── «Оборудование» → «Тегирование»');
    const none = await send('eng', 'GET', '/system-tags?systemId=s1');
    check('установка без тегов: unit = null', none.status === 200 && none.body.unit === null && none.body.drafts === 0, none.body);
    const a = await send('eng', 'POST', '/assign', { systemId: 's1' });
    check('теги установке присвоены', a.status === 200 && a.body.unit?.code === 'U001', a.body);
    const st = await send('viewer', 'GET', '/system-tags?systemId=s1');
    check('плашка: черновых номеров столько, сколько позиций без утверждения', st.status === 200 && st.body.unit?.id === a.body.unit.id && st.body.drafts === a.body.created.length && st.body.total === a.body.created.length, st.body);

    console.log('── поиск сверху');
    const v = a.body.created.find((p: any) => p.classCode === 'V');
    const q1 = await send('viewer', 'GET', `/search?q=${encodeURIComponent('25017-U001-V01')}`);
    check('поиск по полному тегу', q1.status === 200 && q1.body.hits[0]?.positionId === v.id && q1.body.hits[0]?.position?.fullCode === '25017-U001-V01', q1.body);
    const q2 = await send('viewer', 'GET', `/search?q=${encodeURIComponent('ВОСК72')}`);
    check('поиск по модели из XML', q2.body.hits.some((h: any) => h.positionId === v.id && h.why === 'model'), q2.body);
    const q3 = await send('viewer', 'GET', `/search?q=${v.id}`);
    check('поиск по GUID', q3.body.hits[0]?.positionId === v.id && q3.body.hits[0]?.why === 'guid', q3.body);

    console.log('── привод с возвратной пружиной при N');
    const chk = await send('eng', 'POST', '/check', {});
    const act = a.body.created.find((p: any) => p.elementId === 'act');
    check('у привода наружного клапана — предупреждение о возвратной пружине', chk.body.issues.some((i: any) => i.code === 'spring-return' && i.positionId === act.id), chk.body.issues.map((i: any) => i.code));

    console.log('── признаки проекта и АЭС');
    const denied = await send('viewer', 'PUT', '/project-flags', { nuclear: true });
    check('без права «Схемы и справочники» признак не меняется (403)', denied.status === 403, denied);
    const on = await send('eng', 'PUT', '/project-flags', { nuclear: true, drainage: true });
    check('признаки «АЭС» и «есть дренаж» включены', on.status === 200 && on.body.nuclear === true && on.body.drainage === true && on.body.tagBoxes === false, on.body);
    const state = await send('eng', 'GET', '/state');
    check('состояние раздела отдаёт признаки', state.body.flags?.nuclear === true && state.body.flags?.drainage === true);
    const nIssues = state.body.issues.filter((i: any) => i.code === 'nuclear-attrs');
    check('АЭС: у каждой позиции ошибка «не заполнено …»', nIssues.length === state.body.positions.length && nIssues.every((i: any) => i.severity === 'error'), nIssues.length);
    const ap = await send('eng', 'POST', '/approve', { ids: [v.id] });
    check('АЭС: без атрибутов утвердить нельзя', ap.status === 200 && ap.body.blocked.some((b: any) => b.id === v.id && b.reasons.some((r: string) => /АЭС/.test(r))), ap.body);
    const iss = await send('eng', 'POST', '/issue', { kind: 'kp', drafts: 'mark' });
    check('АЭС: выдача наружу без атрибутов — 409 с понятным текстом', iss.status === 409 && /АЭС/.test(iss.body.error || ''), iss.body);
    const unitPos = state.body.positions.find((p: any) => p.level === 'unit');
    const patch = await send('eng', 'PATCH', `/positions/${unitPos.id}`, { attrs: { safetyClass: '3', seismic: 'II', channel: 'нет', building: '10UKA', room: 'A101' }, rev: unitPos.rev });
    check('атрибуты АЭС записаны у установки', patch.status === 200 && patch.body.position.attrs.building === '10UKA', patch.body);
    const st2 = await send('eng', 'GET', '/state');
    check('АЭС: атрибуты установки закрыли ошибки у всех её позиций', !st2.body.issues.some((i: any) => i.code === 'nuclear-attrs'), st2.body.issues.filter((i: any) => i.code === 'nuclear-attrs'));
    await raw.tagSettings.update({ where: { projectId: 'p1' }, data: { nuclear: false } });

    console.log('── КИП: шаблоны и признаки проекта');
    const rules = await send('eng', 'GET', '/kip/rules');
    check('шаблоны КИП: X-LS только при дренаже, ограничитель MS парового увлажнителя', rules.body.rules.some((r: any) => r.code === 'X-LS' && r.projectWhen === 'drainage') && rules.body.rules.some((r: any) => r.code === 'Y-STEAM-MS' && r.kipCode === 'MS'));
    const cls = await raw.tagClassCode.findUnique({ where: { code: 'MS' } });
    check('код MS в справочнике кодов', !!cls && cls.rule === 'kip');
    // Справочник, заведённый до появления MS: код дописывается сам, прежние записи не трогаются
    await raw.tagClassCode.delete({ where: { code: 'MS' } });
    const tsRow = await raw.tagClassCode.findUnique({ where: { code: 'TS' } });
    await send('eng', 'GET', '/state');
    check('код MS дописан в уже заведённый справочник', !!(await raw.tagClassCode.findUnique({ where: { code: 'MS' } })) && (await raw.tagClassCode.findUnique({ where: { code: 'TS' } })).rev === tsRow.rev);

    console.log('── JSON для Екуба');
    await send('eng', 'POST', '/assign', { systemId: 's2' });
    const js = await send('eng', 'POST', '/export/json', {});
    check('файл на установку с именем от GUID и общий zip', js.status === 200 && js.body.files.length === 2 && js.body.files.every((f: any) => f.name === `${f.json.InstallUid}.json`) && !!js.body.zipBase64 && /\.zip$/.test(js.body.zipName), { n: js.body.files?.length, zip: js.body.zipName });
    const zip = await JSZip.loadAsync(Buffer.from(js.body.zipBase64, 'base64'));
    const names = Object.keys(zip.files).sort();
    check('в zip — файлы установок', names.length === 2 && names.every((n) => js.body.files.some((f: any) => f.name === n)), names);
    const inZip = JSON.parse(await zip.file(js.body.files[0].name).async('string'));
    const vv = inZip.Elements.find((e: any) => e.ElementUid === v.id);
    check('в файле: Iec81346Class, EquipmentTag, PreviousTag, InternalStatus черновика', vv && vv.Iec81346Class === 'GQ' && vv.EquipmentTag === 'В' && vv.PreviousTag === '' && vv.InternalStatus === 'draft' && inZip.SchemaVersion === 'lk.e3.unit/1', vv);
    check('прежний вид ответа (Units одним списком) сохранён', js.body.json.SchemaVersion === 'lk.e3.unit/1' && js.body.json.Units.length === 2 && !('SchemaVersion' in js.body.json.Units[0]));
    const one = await send('eng', 'POST', '/export/json', { unitIds: [a.body.unit.id] });
    check('одна установка — один файл без архива', one.status === 200 && one.body.files.length === 1 && !one.body.zipBase64 && one.body.files[0].name === `${a.body.unit.id}.json`, one.body.files?.map((f: any) => f.name));
    check('JSON для Екуба номера не замораживает', !(await raw.tagPosition.findUnique({ where: { id: v.id } })).issuedAt);

    console.log('── код проекта после первой выдачи');
    const free = await http('eng', 'PUT', '/api/projects/p1', { code: '25018' });
    check('без выданных тегов код проекта меняется', free.status === 200 && free.body.project?.code === '25018', free.body);
    await http('eng', 'PUT', '/api/projects/p1', { code: '25017' });
    const issued = await send('eng', 'POST', '/issue', { kind: 'kp', drafts: 'mark', target: 'Заказчик' });
    check('выдача наружу записана (номера заморожены)', issued.status === 200 && issued.body.batch?.total > 0, issued.body);
    const locked = await http('eng', 'PUT', '/api/projects/p1', { code: '25099' });
    check('после выдачи смена кода — 409 с понятным текстом', locked.status === 409 && locked.body.code === 'PROJECT_CODE_LOCKED' && /уже выданы наружу/.test(locked.body.error) && (await raw.project.findUnique({ where: { id: 'p1' } })).code === '25017', locked.body);
    const same = await http('eng', 'PUT', '/api/projects/p1', { code: ' 25017 ', name: 'Атом-2' });
    check('тот же код (пробелы, регистр) и другие поля — можно', same.status === 200 && same.body.project?.name === 'Атом-2', same.body);
    const other = await http('eng', 'PUT', '/api/projects/p3', { code: '30002' });
    check('у другого проекта без выдач код меняется', other.status === 200 && other.body.project?.code === '30002', other.body);

    console.log('── генерация номера по схеме (раздел «Теги»)');
    await raw.project.create({ data: { id: 'p2', name: 'PDH2', code: 'PDH2' } });
    const seed = await http('eng', 'POST', '/api/projects/p2/tagging/seed-demo', {});
    check('демо-схемы заведены', seed.status === 200 && seed.body.schemes > 0, seed.body);
    const counters = async () => { const r = await http('eng', 'GET', '/api/projects/p2/tagging/counters'); if (!Array.isArray(r.body?.counters)) throw new Error(`counters: ${JSON.stringify(r).slice(0, 300)}`); return r.body.counters.map((c: any) => `${c.scopeKey}=${c.next}`).sort().join(';'); };
    const before = await counters();
    const bad = await http('eng', 'POST', '/api/projects/p2/tagging/generate', { objectType: 'mech', attrs: {}, values: { wbs: '777' }, count: 3 });
    check('тег не собирается (нет обязательного сегмента) — отказ с причиной', bad.status === 200 && bad.body.tags.length === 1 && bad.body.tags[0].ok === false && !bad.body.tags[0].tag && bad.body.tags[0].issues.some((i: any) => i.severity === 'error'), bad.body);
    check('и номер счётчика не израсходован', (await counters()) === before, { before, after: await counters() });
    const good = await http('eng', 'POST', '/api/projects/p2/tagging/generate', { objectType: 'mech', attrs: {}, values: { eq: 'P', wbs: '777' }, count: 2 });
    check('полный набор — номера выдаются как раньше', good.status === 200 && good.body.tags.map((t: any) => t.tag).join() === 'P-77701,P-77702', good.body);
  } finally {
    if (server) await new Promise((r) => server.close(r));
    await raw.$disconnect().catch(() => undefined);
    fs.rmSync(root, { recursive: true, force: true });
  }
  console.log(`\nВСЕ ПРОВЕРКИ ПРОЙДЕНЫ (${checks})`);
}

main().catch((e) => { console.error(e); process.exit(1); });
