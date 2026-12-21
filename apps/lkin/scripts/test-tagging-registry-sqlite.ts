/**
 * Внутренний реестр тегов LKIN (задание TAG, часть 3; specs/tagging-design.md) на отдельной
 * SQLite-базе с настоящими маршрутами «Тегирования»:
 *
 *  а) формат тега и коды классов по трём правилам, справочник в SQL, генератор номера;
 *  б) статусы «черновик → утверждён → выдан», «видел» с комментарием, журнал;
 *  в) проверка до выдачи: формат, путь, пропуски, двойники, обязательный КИП, изменения XML;
 *  г) импорт реестра проектировщика (Excel): автосопоставление, пакет, права, откат;
 *  д) сверка ревизий XML «было → стало» с отметкой «видел» и вопросом «это тот же?».
 *
 * Запуск: npx tsx scripts/test-tagging-registry-sqlite.ts
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import express from 'express';
import * as XLSX from 'xlsx';
import { bootstrapLocalDatabase } from '../server/databaseBootstrap.js';
import { setPrisma, setBroadcaster } from '../server/context.js';
import { withVersionBump } from '../server/versionBump.js';
import { registerTaggingRoutes } from '../server/routes/tagging.js';
import {
  STARTER_CLASSES, checkInternalTag, classCodeProblems, matchRegistry, normalizeCell, parseInternalTag, planCompaction, readRegistryRows,
  detectHeader, guessColumns,
} from '../src/tagging/internal/index.js';

const require = createRequire(import.meta.url);
const { PrismaClient } = require('../prisma-clients/client-sqlite');
const { PrismaBetterSqlite3 } = require('@prisma/adapter-better-sqlite3');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'flux-tag-registry-'));
const dbPath = path.join(root, 'fixture.sqlite');
const raw = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: `file:${dbPath}` }) });
const db = withVersionBump(raw);
let checks = 0;
const check = (label: string, condition: unknown, detail?: unknown) => {
  assert.ok(condition, `${label}${detail === undefined ? '' : `: ${JSON.stringify(detail).slice(0, 900)}`}`);
  checks++;
  console.log(`✓ ${label}`);
};
const perms = (list: string[]) => JSON.stringify(Object.fromEntries(list.map((p) => [p, { enabled: true, until: null }])));
const USERS: Record<string, any> = {
  admin: { id: 'u-admin', name: 'Админ', role: 'ADMIN', isActive: true },
  eng1: { id: 'u1', name: 'Инженер 1', role: 'ENGINEER', isActive: true, permissions: perms(['tagging.view', 'tagging.edit']) },
  eng2: { id: 'u2', name: 'Инженер 2', role: 'ENGINEER', isActive: true, permissions: perms(['tagging.view', 'tagging.edit', 'tagging.migrate', 'tagging.scheme']) },
  viewer: { id: 'u3', name: 'Зритель', role: 'ENGINEER', isActive: true, permissions: perms(['tagging.view']) },
};

function pure() {
  console.log('── а) формат и коды (чистые функции)');
  const ok = parseInternalTag('25017-U001-V01-M01', '25017');
  check('25017-U001-V01-M01 разбирается: проект, установка, агрегат, компонент', ok.problems.length === 0 && ok.parsed?.projectCode === '25017' && ok.parsed.unitNo === 1 && ok.parsed.path.map((s) => s.code).join() === 'V,M');
  const dashed = parseInternalTag('094-13110-U001-V01');
  check('код проекта с дефисами разбирается справа налево', dashed.parsed?.projectCode === '094-13110' && dashed.parsed.short === 'U001-V01', dashed);
  const loose = parseInternalTag('25017-U1-V1');
  check('U1-V1 — ошибка с исправлением на U001-V01', loose.problems.some((p) => p.code === 'number-format' && p.fix === '25017-U001-V01'), loose.problems);
  const cyr = parseInternalTag('25017-U001-Р01');
  check('кириллическая «Р» — ошибка, без молчаливой замены', cyr.parsed === null && cyr.problems.some((p) => p.code === 'cyrillic' && p.fix === '25017-U001-P01'), cyr);
  check('буквы I и O в коде — ошибка', parseInternalTag('U001-IO01').problems.some((p) => p.code === 'io'));
  check('строчные — ошибка с исправлением', parseInternalTag('u001-v01').problems.some((p) => p.code === 'case' && p.fix === 'U001-V01'));
  check('часть после кода проекта не длиннее 20 знаков', parseInternalTag('U001-PDT01-PDS01-PDT02').problems.some((p) => p.code === 'too-long' || p.code === 'depth'));
  const sem = checkInternalTag('25017-U001-W01', STARTER_CLASSES, '25017');
  check('кода W нет в справочнике — ошибка', sem.problems.some((p) => p.code === 'unknown-class' && p.severity === 'error'));
  check('агрегат внутри прибора — ошибка уровня', checkInternalTag('U001-TT01-V01', STARTER_CLASSES).problems.some((p) => p.code === 'level'));
  check('код проекта не тот — ошибка', checkInternalTag('99999-U001-V01', STARTER_CLASSES, '25017').problems.some((p) => p.code === 'project-code'));
  check('новый код W по правилу ОВ — принимается', classCodeProblems('W', 'ov', STARTER_CLASSES.map((c) => c.code)).length === 0);
  check('код I — запрещён', classCodeProblems('I', 'ov').some((p) => p.code === 'io'));
  check('код U — занят номером установки', classCodeProblems('U', 'ov').some((p) => p.code === 'u-taken'));
  check('код MAR — похож на месяц Excel', classCodeProblems('MAR', 'kip').some((p) => p.code === 'excel-month'));
  check('код V уже есть', classCodeProblems('V', 'ov', ['V']).some((p) => p.code === 'taken'));
  check('ОВ — одна буква, КИП — две-три', classCodeProblems('VV', 'ov').some((p) => p.code === 'rule-ov') && classCodeProblems('T', 'kip').some((p) => p.code === 'rule-kip'));
  const moves = planCompaction([
    { id: 'a', level: 'aggregate', unitNo: 1, classCode: 'V', seq: 1, parentId: 'u', code: 'U001-V01', status: 'approved', source: 'xml' },
    { id: 'b', level: 'aggregate', unitNo: 1, classCode: 'V', seq: 3, parentId: 'u', code: 'U001-V03', status: 'draft', source: 'xml' },
    { id: 'c', level: 'aggregate', unitNo: 1, classCode: 'V', seq: 4, parentId: 'u', code: 'U001-V04', status: 'void', source: 'xml' },
    { id: 'd', level: 'aggregate', unitNo: 1, classCode: 'V', seq: 5, parentId: 'u', code: 'U001-V05', status: 'draft', source: 'xml' },
  ], new Map([['b', 2], ['d', 1]]));
  check('уплотнение трогает только черновики и по ходу воздуха; снятый номер не занимается', JSON.stringify(moves) === JSON.stringify([{ id: 'd', from: 5, to: 2 }, { id: 'b', from: 3, to: 3 }].filter((m) => m.from !== m.to)), moves);
  console.log('── г) реестр: приведение и сопоставление (чистые функции)');
  const cell = normalizeCell('\u00A0 10SAT60AH001\u200B ');
  check('ячейка приводится: неразрывный пробел, невидимые знаки, края; исходное сохранено', cell.norm === '10SAT60AH001' && cell.raw.startsWith('\u00A0') && cell.fixes.length >= 2, cell);
  check('кириллический двойник — подсказка, а не замена', normalizeCell('10SАT60').twin === '10SAT60' && normalizeCell('10SАT60').norm === '10SАT60');
  const rows = [['Перечень оборудования'], ['Тег', 'Наименование', 'Тег поставщика'], ['1', '2', '3'], ['10UQA01', 'Установка П1', '25017-U001'], ['10UQA01AN001', 'Вентилятор', ''], ['10UQA01AN001', 'Вентилятор другой', ''], ['Итого', '', ''], ['', 'Раздел 2. КИП', '']];
  const h = detectHeader(rows);
  const cols = guessColumns(h.headers, rows.slice(h.headerRows));
  const reg = readRegistryRows(rows, cols, h.headerRows, 'Лист1');
  check('шапка найдена, строка номеров граф пропущена', h.headerRows === 3 && cols.find((c) => c.field === 'tag')?.index === 0 && cols.find((c) => c.field === 'vendorTag')?.index === 2, { h, cols });
  check('повтор тега с разными данными — «повтор в файле», итог — пропущен', reg.filter((r) => r.skip === 'dup').length === 2 && reg.some((r) => r.skip === 'junk'), reg);
  const m = matchRegistry(reg, [{ id: 'P1', level: 'unit', classCode: '', code: 'U001', fullCode: '25017-U001', name: 'П1' }]);
  check('наш тег в колонке поставщика — якорь, зелёный', m.find((x) => x.rowNo === 4)?.color === 'green' && m.find((x) => x.rowNo === 4)?.rule === 'anchor-vendor', m);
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
    // Установка П1: К-Ф-ТО-Ф-В, как в примере документа
    await raw.equipmentSystem.create({ data: { id: 's1', name: 'П1', projectId: 'p1' } });
    await raw.monoblock.create({ data: { id: 'm1', name: 'мн1', systemId: 's1' } });
    const el = (id: string, name: string, role: string, extra: Record<string, unknown> = {}) => raw.componentElement.create({ data: { id, name, itemCode: id, monoblockId: 'm1', role, ...extra } });
    const spec = (flow: string) => JSON.stringify({ groups: [{ title: 'Параметры', params: [{ key: 'Расход', value: flow, unit: 'м³/ч' }] }] });
    await el('b1', 'Блок 1.1', 'БЛОК', { equipType: 'КЛАПАН', sourceOrder: 1 });
    await el('k1', 'Клапан ГЕРМИК-С', 'КЛАПАН', { parentElementId: 'b1', sourceOrder: 2, sourceKind: 'cadConnAssem' });
    await el('a1', 'Электропривод LF24-S', 'ПРИВОД', { parentElementId: 'k1', sourceOrder: 3, sourceKind: 'cadConnAct' });
    await el('b2', 'Блок 1.2, фильтр G4', 'БЛОК', { equipType: 'ФИЛЬТР', sourceOrder: 4 });
    await el('pds', 'Реле перепада ВЕДО-200', 'ДАТЧИК', { parentElementId: 'b2', sourceOrder: 5, sourceKind: 'cadPressureDropSensor' });
    await el('b3', 'Блок 1.3, нагреватель', 'БЛОК', { equipType: 'НАГРЕВАТЕЛЬ', sourceOrder: 6 });
    await el('h1', 'Нагреватель ВНВ', 'НАГРЕВАТЕЛЬ', { parentElementId: 'b3', sourceOrder: 7, sourceKind: 'cadHeater' });
    await el('ts', 'Термостат ВЕДО-201', 'ДАТЧИК', { parentElementId: 'h1', sourceOrder: 8, sourceKind: 'cadCapillaryThermostat' });
    await el('b4', 'Блок 2.1, второй фильтр', 'БЛОК', { equipType: 'ФИЛЬТР', sourceOrder: 9 });
    await el('b5', 'Блок 2.2, вентилятор', 'БЛОК', { equipType: 'ВЕНТИЛЯТОР', sourceOrder: 10 });
    await el('v1', 'Вентилятор ВОСК72Б', 'ВЕНТИЛЯТОР', { parentElementId: 'b5', sourceOrder: 11, sourceKind: 'cadFanFreeAssem', specs: spec('6000') });
    await el('mot', 'Двигатель АИР63B2', 'ДВИГАТЕЛЬ', { parentElementId: 'v1', sourceOrder: 12, sourceKind: 'cadEMotor' });
    await el('ptc', 'Датчик ПТС', 'ДАТЧИК', { parentElementId: 'mot', sourceOrder: 13 });
    await el('b6', 'Камера смешения', 'БЛОК', { equipType: 'КАМЕРА СМЕШЕНИЯ', sourceOrder: 14 });
    await el('b7', 'Сервисная камера', 'БЛОК', { equipType: 'ПРОЧЕЕ', sourceOrder: 15 });

    const app = express();
    app.use(express.json({ limit: '30mb' }));
    app.use((req, _res, next) => { (req as any).authUser = USERS[String(req.headers['x-user'] || 'admin')]; next(); });
    registerTaggingRoutes(app);
    server = await new Promise<any>((resolve) => { const l = app.listen(0, '127.0.0.1', () => resolve(l)); });
    const origin = `http://127.0.0.1:${server.address().port}`;
    const send = async (who: string, method: string, url: string, body?: unknown) => {
      const r = await fetch(`${origin}/api/projects/p1/tagging/lk${url}`, { method, headers: { 'content-type': 'application/json', 'x-user': who }, body: body === undefined ? undefined : JSON.stringify(body) });
      const text = await r.text();
      let json: any = null;
      try { json = JSON.parse(text); } catch { json = { text }; }
      return { status: r.status, body: json };
    };
    const state = async () => (await send('eng1', 'GET', '/state')).body;
    const byCode = async () => new Map<string, any>((await state()).positions.map((p: any) => [p.code, p]));

    console.log('── а) справочник и присвоение');
    const s0 = await state();
    check('справочник кодов заполнен стартовым набором (три правила)', s0.classes.length >= 30 && ['V', 'K', 'F', 'N', 'X', 'R', 'Y', 'G', 'P', 'S', 'M', 'EK', 'TT', 'PDS', 'TS'].every((c) => s0.classes.some((x: any) => x.code === c)), s0.classes.length);
    const noRight = await send('viewer', 'POST', '/assign', { systemId: 's1' });
    check('без права правки «Присвоить теги» — 403', noRight.status === 403, noRight);
    const a = await send('eng1', 'POST', '/assign', { systemId: 's1' });
    const codes = a.body.created.map((p: any) => p.code).sort();
    check('присвоение по составу: установка, агрегаты, компоненты по ходу воздуха', a.status === 200 && JSON.stringify(codes) === JSON.stringify(['U001', 'U001-F01', 'U001-F01-PDS01', 'U001-F02', 'U001-K01', 'U001-K01-M01', 'U001-N01', 'U001-N01-TS01', 'U001-V01', 'U001-V01-M01']), a.body);
    check('полная форма — с кодом проекта', a.body.created.find((p: any) => p.code === 'U001-V01-M01')?.fullCode === '25017-U001-V01-M01');
    check('неизвестные: камера смешения и датчик без кода', a.body.unknown.length === 2 && a.body.unknown.some((u: any) => /Камера смешения/.test(u.reason)), a.body.unknown);
    check('все новые — черновики', a.body.created.every((p: any) => p.status === 'draft'));
    const again = await send('eng1', 'POST', '/assign', { systemId: 's1' });
    check('повторное присвоение ничего не меняет', again.body.created.length === 0 && again.body.already === 9, again.body);
    const unit = (await byCode()).get('U001');
    const [t1, t2] = await Promise.all([
      send('eng1', 'POST', '/positions', { level: 'component', classCode: 'TT', parentId: unit.id, name: 'Датчик наружного воздуха', source: 'questionnaire' }),
      send('eng2', 'POST', '/positions', { level: 'component', classCode: 'TT', parentId: unit.id, name: 'Датчик приточного воздуха', source: 'questionnaire' }),
    ]);
    check('два инженера одновременно — номера не повторяются (TT01, TT02)', [t1.body.position?.code, t2.body.position?.code].sort().join() === 'U001-TT01,U001-TT02', { t1: t1.body, t2: t2.body });
    const board = await send('eng1', 'POST', '/positions', { level: 'aggregate', classCode: 'A', unitNo: 0, name: 'Щит ШСАУ' });
    check('общепроектный щит — U000-A01', board.body.position?.code === 'U000-A01', board.body);
    const badClass = await send('eng1', 'POST', '/positions', { level: 'aggregate', classCode: 'W', parentId: unit.id, name: 'Что-то' });
    check('позиция с неизвестным кодом не заводится — 422', badClass.status === 422, badClass);
    const newClass = await send('eng1', 'POST', '/classes', { code: 'W', rule: 'ov', name: 'Водяной узел' });
    check('справочник правит только тот, у кого «Схемы и справочники» — 403', newClass.status === 403, newClass);
    const newClass2 = await send('eng2', 'POST', '/classes', { code: 'W', rule: 'ov', name: 'Водяной узел' });
    const badCode = await send('eng2', 'POST', '/classes', { code: 'O', rule: 'ov', name: 'Плохой' });
    check('новый код записью в справочник; плохой код отклонён', newClass2.status === 200 && badCode.status === 422, { newClass2, badCode });

    console.log('── в) проверка до выдачи');
    const s1 = await state();
    const has = (code: string, posCode: string) => s1.issues.some((i: any) => i.code === code && s1.positions.find((p: any) => p.id === i.positionId)?.code === posCode);
    check('у второго фильтра нет PDS — предупреждение', has('kip-missing', 'U001-F02'));
    check('у КИП без назначения и сигнала — предупреждение', has('kip-attrs', 'U001-TT01'));
    check('секция без кода — ошибка у установки (пока ошибка, установку не утвердить)', has('no-code', 'U001') && s1.issues.filter((i: any) => i.severity === 'error').every((i: any) => i.code === 'no-code'), s1.issues.filter((i: any) => i.severity === 'error'));
    await raw.componentElement.create({ data: { id: 'x1', name: 'Охладитель', itemCode: 'x1', monoblockId: 'm1', role: 'ОХЛАДИТЕЛЬ', sourceOrder: 20 } });
    const s1b = await state();
    check('новая позиция в XML без тега — предупреждение «пропущена позиция»', s1b.issues.some((i: any) => i.code === 'xml-untagged' && /Охладитель/.test(i.message)));
    await raw.componentElement.delete({ where: { id: 'x1' } });

    console.log('── б) утверждение, «видел», журнал');
    let m = await byCode();
    const f2 = m.get('U001-F02');
    const r1 = await send('eng1', 'POST', '/approve', { ids: [f2.id] });
    check('предупреждение без «видел» не даёт утвердить', r1.body.approved.length === 0 && r1.body.needAck.some((i: any) => i.code === 'kip-missing'), r1.body);
    const fp = r1.body.needAck.find((i: any) => i.code === 'kip-missing').fingerprint;
    const r2 = await send('eng1', 'POST', '/approve', { ids: [f2.id], acks: [{ fingerprint: fp, comment: '' }] });
    check('«видел» без комментария — 422', r2.status === 422, r2);
    const r3 = await send('eng1', 'POST', '/approve', { ids: [f2.id], acks: [{ fingerprint: fp, comment: 'Реле на втором фильтре не нужно: ступень G4 за первым' }] });
    check('«видел» с комментарием — утверждено', r3.body.approved.includes(f2.id), r3.body);
    const hist = await send('eng1', 'GET', `/positions/${f2.id}/history`);
    check('журнал: кто, когда, из какого статуса в какой, комментарий', hist.body.history.some((h: any) => h.kind === 'lk.status' && h.before.status === 'draft' && h.after.status === 'approved' && h.userName === 'Инженер 1') && hist.body.history.some((h: any) => h.kind === 'lk.seen' && /Реле/.test(h.reason)), hist.body.history);
    // Ошибка (путь не совпадает с владельцем) не даёт утвердить
    const k1m = m.get('U001-K01-M01');
    await raw.tagPosition.update({ where: { id: k1m.id }, data: { code: 'U001-K02-M01', codeKey: 'U001-K02-M01' } });
    const r4 = await send('eng1', 'POST', '/approve', { ids: [k1m.id] });
    check('ошибка «путь не совпадает с владельцем» не даёт утвердить', r4.body.blocked.some((b: any) => b.id === k1m.id && b.reasons.some((x: string) => /Путь тега/.test(x))), r4.body);
    await raw.tagPosition.update({ where: { id: k1m.id }, data: { code: 'U001-K01-M01', codeKey: 'U001-K01-M01' } });
    const un = await send('eng1', 'POST', '/unapprove', { ids: [f2.id], reason: 'ещё смотрим' });
    check('снять утверждение до выдачи можно', un.body.done.includes(f2.id), un.body);
    await send('eng1', 'POST', '/approve', { ids: [f2.id] });

    console.log('── снятие, «номер не переиспользуется», уплотнение');
    const rm = await send('eng1', 'DELETE', `/positions/${f2.id}`);
    check('утверждённую снимают только с причиной — 422', rm.status === 422, rm);
    const rm2 = await send('eng1', 'DELETE', `/positions/${f2.id}?reason=${encodeURIComponent('секцию убрали из расчёта')}`);
    check('утверждённая — «снята», номер занят', rm2.body.voided === 1 && (await raw.tagPosition.findUnique({ where: { id: f2.id } })).status === 'void', rm2.body);
    const f3 = await send('eng1', 'POST', '/positions', { level: 'aggregate', classCode: 'F', parentId: unit.id, name: 'Новый фильтр' });
    check('снятый номер не выдаётся снова: новый фильтр — F03', f3.body.position?.code === 'U001-F03', f3.body);
    m = await byCode();
    const del = await send('eng1', 'DELETE', `/positions/${m.get('U001-TT01').id}`);
    check('черновик, который никуда не уходил, удаляется', del.body.deleted === 1, del.body);
    const plan = await send('eng1', 'POST', '/compact', { unitNo: 1 });
    check('уплотнение: «было → станет» только для черновиков', plan.body.changes.some((c: any) => c.from === 'U001-TT02' && c.to === 'U001-TT01') && !plan.body.changes.some((c: any) => c.from === 'U001-F03'), plan.body);
    const done = await send('eng1', 'POST', '/compact', { unitNo: 1, apply: true });
    m = await byCode();
    check('уплотнение применено: TT02 → TT01', done.status === 200 && m.has('U001-TT01') && !m.has('U001-TT02'), done.body);

    console.log('── выдача');
    const iss = await send('eng1', 'POST', '/issue', { kind: 'kp', target: 'Заказчик' });
    check('в выдаче черновики — 409 с числом (окно-предупреждение)', iss.status === 409 && iss.body.code === 'DRAFTS_IN_ISSUE' && iss.body.drafts > 0, iss);
    const iss2 = await send('eng1', 'POST', '/issue', { kind: 'kp', target: 'Заказчик', drafts: 'mark' });
    check('выдача с пометкой «не утверждён» записана', iss2.status === 200 && iss2.body.batch.total > 0 && iss2.body.drafts > 0, iss2.body);
    const frozen = await raw.tagPosition.findMany({ where: { projectId: 'p1', status: { not: 'void' } } });
    check('выдача замораживает номера всех выданных, черновики остаются черновиками', frozen.every((p: any) => p.issuedAt) && frozen.some((p: any) => p.status === 'draft'), frozen.map((p: any) => [p.code, p.status, !!p.issuedAt]));
    const cmp = await send('eng1', 'POST', '/compact', { unitNo: 1 });
    check('после выдачи уплотнять нечего', cmp.status === 200 && cmp.body.changes.length === 0, cmp.body);
    const later = await send('eng1', 'POST', '/positions', { level: 'component', classCode: 'ZS', parentId: m.get('U001-K01').id, name: 'Концевой выключатель' });
    const js = await send('eng1', 'POST', '/export/json', {});
    check('JSON для Екуба: черновик с InternalStatus draft, номер не заморожен', js.status === 200 && js.body.json.SchemaVersion === 'lk.e3.unit/1' && js.body.json.Units.find((u: any) => u.InstallInternalTag === '25017-U001').Elements.some((e: any) => e.InternalTag === 'U001-K01-ZS01' && e.InternalStatus === 'draft') && !(await raw.tagPosition.findUnique({ where: { id: later.body.position.id } })).issuedAt, js.body);
    const unAfter = await send('eng1', 'POST', '/unapprove', { ids: [m.get('U001-K01').id] });
    check('после выдачи утверждение не снять', unAfter.body.done.length === 0, unAfter.body);

    console.log('── д) сверка ревизий XML');
    await raw.componentElement.update({ where: { id: 'v1' }, data: { specs: spec('6300') } });
    const x1 = await send('eng1', 'GET', '/xml-changes');
    const ch = x1.body.changed.find((c: any) => c.position.code === 'U001-V01');
    check('изменение XML: «было → стало», тег тот же', ch && ch.changes.some((c: any) => c.before === '6000 м³/ч' && c.after === '6300 м³/ч'), x1.body);
    const s2 = await state();
    check('несверенное изменение — ошибка, утверждать нельзя', s2.issues.some((i: any) => i.code === 'xml-pending' && i.positionId === ch.position.id));
    const issBlocked = await send('eng1', 'POST', '/issue', { kind: 'kp', target: 'Заказчик', drafts: 'mark' });
    check('XML новее, изменения никто не смотрел — выдать наружу нельзя (409), JSON для Екуба можно', issBlocked.status === 409 && /Изменения XML/.test(issBlocked.body.error || '') && (await send('eng1', 'POST', '/export/json', {})).status === 200, issBlocked);
    const ack0 = await send('eng1', 'POST', '/xml-changes/ack', { positionId: ch.position.id, comment: '' });
    const ack = await send('eng1', 'POST', '/xml-changes/ack', { positionId: ch.position.id, comment: 'Расход 6 300 — по новому опросному листу' });
    const x2 = await send('eng1', 'GET', '/xml-changes');
    check('«видел» — только с комментарием; после отметки изменения нет', ack0.status === 422 && ack.status === 200 && !x2.body.changed.some((c: any) => c.position.id === ch.position.id), { ack0, ack });
    // Вентилятор удалили и выбрали заново: GUID новый
    await raw.componentElement.update({ where: { id: 'v1' }, data: { status: 'REMOVED' } });
    await el('v2', 'Вентилятор RVR 355', 'ВЕНТИЛЯТОР', { parentElementId: 'b5', sourceOrder: 16, sourceKind: 'cadFanFreeAssem', specs: spec('6300') });
    const x3 = await send('eng1', 'GET', '/xml-changes');
    const q = x3.body.questions.find((qq: any) => qq.position.code === 'U001-V01');
    check('«это тот же вентилятор?» — снятая позиция и новый узел того же класса', q && q.candidate.elementId === 'v2', x3.body);
    const rl = await send('eng1', 'POST', '/xml-changes/relink', { positionId: q.position.id, elementId: 'v2' });
    check('«да, тот же» — тег V01 остаётся, позиция на новом узле', rl.status === 200 && (await raw.tagPosition.findUnique({ where: { id: q.position.id } })).elementId === 'v2');

    console.log('── г) реестр проектировщика');
    const aoa = [['Перечень оборудования'], ['Тег', 'Наименование', 'Тег поставщика'], ['10UQA01', 'Установка П1', '25017-U001'], ['10UQA01AA001', 'Клапан', '25017-U001-K01'], ['10UQA01AT001', 'Фильтр', 'U001-F01'], ['10UQA01AN001', 'Вентилятор', 'U001-V01'], ['Итого', '', '']];
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'Реестр');
    const file = Buffer.from(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' })).toString('base64');
    const pl = await send('eng1', 'POST', '/import/plan', { fileName: 'KKS_ОВ_ред2.xlsx', contentBase64: file });
    check('пакет реестра посчитан: якоря по колонке поставщика — зелёные', pl.status === 200 && pl.body.rows.filter((r: any) => r.color === 'green').length === 4, pl.body);
    const lock = await send('eng2', 'POST', '/import/plan', { fileName: 'другой.xlsx', contentBase64: file });
    check('один импорт за раз: второй видит, кто работает', lock.status === 409 && lock.body.lockedBy === 'Инженер 1', lock);
    const pdf = await send('eng1', 'POST', '/import/plan', { fileName: 'реестр.pdf', contentBase64: file });
    check('PDF не принимается — просим Excel', pdf.status === 415, pdf);
    const bid = pl.body.batch.id;
    // пакет пересчитан тем же человеком (pdf-попытка его не отменила)
    // Клапан с классом безопасности 2 (АЭС): «принять все зелёные» его не трогает, по одной — только с комментарием
    const kv = (await byCode()).get('U001-K01');
    await raw.tagPosition.update({ where: { id: kv.id }, data: { attrsJson: JSON.stringify({ safetyClass: '2' }) } });
    const dec0 = await send('eng1', 'POST', `/import/${bid}/decide`, { acceptGreen: true });
    check('«принять все зелёные» — кроме позиции с классом безопасности', dec0.body.rows.filter((r: any) => r.decision === 'accepted').length === 3, dec0.body);
    const kRow = dec0.body.rows.find((r: any) => r.positionId === kv.id);
    const noWhy = await send('eng1', 'POST', `/import/${bid}/decide`, { rows: [{ id: kRow.id, decision: 'accepted' }] });
    check('позицию АЭС подтверждают по одной и только с комментарием — без него 422', noWhy.status === 422 && /комментари/.test(noWhy.body.error || ''), noWhy);
    const dec = await send('eng1', 'POST', `/import/${bid}/decide`, { rows: [{ id: kRow.id, decision: 'accepted', reason: 'Сверено с перечнем АЭС: канал 1' }] });
    check('«принять все зелёные» + позиция АЭС с комментарием — 4 пары', dec.body.rows.filter((r: any) => r.decision === 'accepted').length === 4, dec.body);
    await raw.tagPosition.update({ where: { id: kv.id }, data: { attrsJson: '{}' } });
    const ap0 = await send('eng1', 'POST', `/import/${bid}/apply`, {});
    check('применение пакета — только с правом «Миграция тегов»', ap0.status === 403, ap0);
    const ap = await send('eng2', 'POST', `/import/${bid}/apply`, {});
    m = await byCode();
    check('применено: проектный тег основной, внутренний остаётся', ap.status === 200 && ap.body.applied === 4 && m.get('U001-V01').projectTag === '10UQA01AN001' && m.get('U001').projectTag === '10UQA01', ap.body);
    const des = await raw.tagDesignation.findMany({ where: { projectId: 'p1', scheme: 'PROJECT', status: 'confirmed' } });
    check('обозначения хранят источник: пакет и автора', des.length === 4 && des.every((d: any) => d.batchId === bid && d.createdByName === 'Инженер 2'));
    const s3 = await state();
    check('после применения проверка без ошибок «двойной проектный тег»', !s3.issues.some((i: any) => i.code === 'dup-project-tag'));
    const pl2 = await send('eng1', 'POST', '/import/plan', { fileName: 'KKS_ОВ_ред2.xlsx', contentBase64: file });
    check('тот же файл: «файл уже применён в пакете…», якоря — по уже стоящему тегу', pl2.body.batch.summary.alreadyApplied?.id === bid && pl2.body.rows.filter((r: any) => r.rule === 'anchor-project').length === 4, pl2.body.batch.summary);
    await send('eng1', 'POST', `/import/${pl2.body.batch.id}/cancel`, {});
    const rbNo = await send('eng2', 'POST', `/import/${bid}/rollback`, {});
    check('откат без комментария — 422 (G3: комментарий при откате обязателен)', rbNo.status === 422, rbNo);
    const rb0 = await send('eng2', 'POST', `/import/${bid}/rollback`, { comment: 'проверка отката' });
    check('после пакета была выдача JSON (не наружу) — откат без подтверждения', rb0.status === 200 && rb0.body.removed === 4, rb0);
    m = await byCode();
    check('откат вернул как было: проектных тегов нет', !m.get('U001-V01').projectTag && !m.get('U001').projectTag);

    const j = await send('eng1', 'GET', '/journal');
    check('журнал раздела ведётся', j.body.history.length > 10 && j.body.history.some((h: any) => h.kind === 'lk.import-rolledback'));
    const inbox = await send('eng1', 'GET', '/inbox');
    // второй фильтр сняли с тега вручную, а в XML он остался — входящие напоминают о нём
    check('входящие: ошибки, что ждёт утверждения, узел XML без тега', inbox.status === 200 && inbox.body.toApprove.length >= 1 && inbox.body.errors.every((e: any) => e.code === 'no-code') && inbox.body.xml.fresh === 1, inbox.body);

    console.log(`\nВСЕ ПРОВЕРКИ ПРОЙДЕНЫ (${checks})`);
  } finally {
    if (server) await new Promise<void>((r) => server.close(() => r()));
    await raw.$disconnect().catch(() => {});
    fs.rmSync(root, { recursive: true, force: true });
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
