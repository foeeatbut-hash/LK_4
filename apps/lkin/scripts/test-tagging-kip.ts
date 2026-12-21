/**
 * Автоподбор КИП по составу установки (specs/tagging-design.md, «Автоподбор КИП»): чистые
 * правила и маршруты «Тегирования» на отдельной SQLite-базе (порт выдаёт система).
 *
 *  • правила из справочника «Шаблоны КИП» (TagKipRule), стартовый набор заполняется сам;
 *  • прибор не предлагается, если у владельца уже есть позиция того же кода и назначения
 *    (реле перепада из XML на фильтре закрывает PDS этого фильтра);
 *  • «обязателен, если есть …»: TT наружного воздуха — при N или R;
 *  • «Принять» — черновики с пометкой «подобрано автоматически», номера по ходу воздуха
 *    (наружный TT01 раньше приточного TT02); «Убрать» запоминается; «Вернуть» снимает;
 *  • без права правки — 403; снятый владелец — прибор в «больше не нужны».
 *
 * Запуск: npx tsx scripts/test-tagging-kip.ts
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
import { STARTER_CLASSES, STARTER_KIP_RULES, proposeKip, type KipPositionLike } from '../src/tagging/internal/index.js';

const require = createRequire(import.meta.url);
const { PrismaClient } = require('../prisma-clients/client-sqlite');
const { PrismaBetterSqlite3 } = require('@prisma/adapter-better-sqlite3');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'flux-tag-kip-'));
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
  eng: { id: 'u1', name: 'Инженер', role: 'ENGINEER', isActive: true, permissions: perms(['tagging.view', 'tagging.edit']) },
  viewer: { id: 'u3', name: 'Зритель', role: 'ENGINEER', isActive: true, permissions: perms(['tagging.view']) },
};

function pure() {
  console.log('── чистые правила');
  const P = (id: string, level: KipPositionLike['level'], classCode: string, parentId: string | null, extra: Partial<KipPositionLike> = {}): KipPositionLike => ({ id, level, classCode, parentId, status: 'draft', code: id, name: '', airOrder: 0, source: 'xml', attrs: {}, ...extra });
  const unit = [
    P('U001', 'unit', '', null),
    P('F01', 'aggregate', 'F', 'U001', { airOrder: 2 }),
    P('F01-PDS01', 'component', 'PDS', 'F01', { airOrder: 3 }),
    P('F02', 'aggregate', 'F', 'U001', { airOrder: 4 }),
    P('V01', 'aggregate', 'V', 'U001', { airOrder: 6 }),
    P('V01-M01', 'component', 'M', 'V01', { airOrder: 7 }),
  ];
  const r1 = proposeKip(unit, STARTER_KIP_RULES, STARTER_CLASSES);
  const keys = r1.proposals.map((p) => p.key);
  check('реле перепада из XML закрывает PDS первого фильтра, у второго — предложено', !keys.includes('F01|F-PDS') && keys.includes('F02|F-PDS'), keys);
  check('PDS фильтра — обязательный', r1.proposals.find((p) => p.key === 'F02|F-PDS')?.required === true);
  check('TT приточного — обязательный, TT наружного без N и R — по выбору', r1.proposals.find((p) => p.key === 'U001|U-TT-SUP')?.required === true && r1.proposals.find((p) => p.key === 'U001|U-TT-OUT')?.required === false);
  check('термоконтакт — у двигателя вентилятора, по выбору', r1.proposals.some((p) => p.key === 'V01-M01|V-M-TS' && !p.required));
  check('PDS вентилятора без EK и парового увлажнителя — по выбору', r1.proposals.find((p) => p.key === 'V01|V-PDS')?.required === false);
  const withHeater = proposeKip([...unit, P('N01', 'aggregate', 'N', 'U001', { airOrder: 5 }), P('N01-EK01', 'component', 'EK', 'N01', { airOrder: 5 })], STARTER_KIP_RULES, STARTER_CLASSES);
  check('при N TT наружного становится обязательным', withHeater.proposals.find((p) => p.key === 'U001|U-TT-OUT')?.required === true);
  check('при EK PDS вентилятора обязателен; у EK два TS с разным назначением и PDS потока', withHeater.proposals.find((p) => p.key === 'V01|V-PDS')?.required === true && ['N01-EK01|EK-TS-AUTO', 'N01-EK01|EK-TS-MAN', 'N01-EK01|EK-PDS'].every((k) => withHeater.proposals.some((p) => p.key === k)));
  const order = r1.proposals.filter((p) => p.ownerId === 'U001' && p.kipCode === 'TT').map((p) => p.rule);
  check('по ходу воздуха: наружный TT раньше приточного', order[0] === 'U-TT-OUT' && order[1] === 'U-TT-SUP', order);
  const rec = proposeKip([P('U2', 'unit', '', null), P('R01', 'aggregate', 'R', 'U2', { name: 'Рекуператор роторный' })], STARTER_KIP_RULES, STARTER_CLASSES);
  check('вид агрегата из названия: роторный рекуператор — ST вращения, без пластинчатых правил', rec.proposals.some((p) => p.rule === 'R-ROT-ST') && !rec.proposals.some((p) => p.rule.startsWith('R-PL')), rec.proposals.map((p) => p.rule));
  const done = proposeKip([...unit, P('TT1', 'component', 'TT', 'U001', { attrs: { purpose: 'приточный воздух' } })], STARTER_KIP_RULES, STARTER_CLASSES);
  check('есть TT с тем же назначением (вручную или из опросного листа) — не предлагается, другой TT остаётся', !done.proposals.some((p) => p.rule === 'U-TT-SUP') && done.proposals.some((p) => p.rule === 'U-TT-OUT'));
  const hidden = proposeKip(unit, STARTER_KIP_RULES, STARTER_CLASSES, new Set(['F02|F-PDS']));
  check('убранное не предлагается снова', !hidden.proposals.some((p) => p.key === 'F02|F-PDS'));
  const noClass = proposeKip(unit, STARTER_KIP_RULES, STARTER_CLASSES.filter((c) => c.code !== 'PDS'));
  check('кода прибора нет в справочнике — правило молчит', !noClass.proposals.some((p) => p.kipCode === 'PDS'));
  const obs = proposeKip([P('U001', 'unit', '', null), P('F09', 'aggregate', 'F', 'U001', { status: 'void' }), P('F09-PDS01', 'component', 'PDS', 'F09', { source: 'kip-auto', attrs: { rule: 'F-PDS', purpose: 'перепад на фильтре' } })], STARTER_KIP_RULES, STARTER_CLASSES);
  check('владелец снят — подобранный прибор в «больше не нужны»', obs.obsolete.some((o) => o.positionId === 'F09-PDS01'), obs.obsolete);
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
    await raw.equipmentSystem.create({ data: { id: 's1', name: 'П1', projectId: 'p1' } });
    await raw.monoblock.create({ data: { id: 'm1', name: 'мн1', systemId: 's1' } });
    const el = (id: string, name: string, role: string, extra: Record<string, unknown> = {}) => raw.componentElement.create({ data: { id, name, itemCode: id, monoblockId: 'm1', role, ...extra } });
    await el('b2', 'Блок 1.2, фильтр G4', 'БЛОК', { equipType: 'ФИЛЬТР', sourceOrder: 4 });
    await el('pds', 'Реле перепада ВЕДО-200', 'ДАТЧИК', { parentElementId: 'b2', sourceOrder: 5, sourceKind: 'cadPressureDropSensor' });
    await el('b3', 'Блок 1.3, нагреватель', 'БЛОК', { equipType: 'НАГРЕВАТЕЛЬ', sourceOrder: 6 });
    await el('h1', 'Нагреватель ВНВ', 'НАГРЕВАТЕЛЬ', { parentElementId: 'b3', sourceOrder: 7, sourceKind: 'cadHeater' });
    await el('b4', 'Блок 2.1, второй фильтр', 'БЛОК', { equipType: 'ФИЛЬТР', sourceOrder: 9 });
    await el('b5', 'Блок 2.2, вентилятор', 'БЛОК', { equipType: 'ВЕНТИЛЯТОР', sourceOrder: 10 });
    await el('v1', 'Вентилятор ВОСК72Б', 'ВЕНТИЛЯТОР', { parentElementId: 'b5', sourceOrder: 11, sourceKind: 'cadFanFreeAssem' });
    await el('mot', 'Двигатель АИР63B2', 'ДВИГАТЕЛЬ', { parentElementId: 'v1', sourceOrder: 12, sourceKind: 'cadEMotor' });
    await el('box', 'Клеммная коробка', 'КОРОБКА', { parentElementId: 'v1', sourceOrder: 13, sourceKind: 'cadConnectionBoxKit' });

    const app = express();
    app.use(express.json({ limit: '5mb' }));
    app.use((req, _res, next) => { (req as any).authUser = USERS[String(req.headers['x-user'] || 'eng')]; next(); });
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

    console.log('── маршруты');
    const a = await send('eng', 'POST', '/assign', { systemId: 's1' });
    check('теги установке присвоены', a.status === 200 && a.body.unit?.code === 'U001', a.body);
    check('клеммная коробка без флага проекта тега не получает', !a.body.created.some((p: any) => p.classCode === 'XT'), a.body.created.map((p: any) => p.code));
    const flagDenied = await send('eng', 'PUT', '/project-flags', { tagBoxes: true });
    check('флаг проекта меняет только тот, у кого «Схемы и справочники» — 403', flagDenied.status === 403, flagDenied);
    USERS.eng.permissions = perms(['tagging.view', 'tagging.edit', 'tagging.scheme']);
    const flagOn = await send('eng', 'PUT', '/project-flags', { tagBoxes: true });
    check('флаг «клеммные коробки» включён', flagOn.status === 200 && flagOn.body.tagBoxes === true && flagOn.body.tagLights === false, flagOn.body);
    const xml = await send('eng', 'GET', '/xml-changes');
    check('после флага коробка видна как позиция XML без тега', xml.body.fresh.some((f: any) => f.classCode === 'XT'), xml.body.fresh);
    const a2 = await send('eng', 'POST', '/assign', { systemId: 's1' });
    check('повторное «Присвоить» даёт коробке черновой тег U001-V01-XT01', a2.body.created.some((p: any) => p.code === 'U001-V01-XT01'), a2.body.created.map((p: any) => p.code));
    USERS.eng.permissions = perms(['tagging.view', 'tagging.edit']);
    const unitId = a.body.unit.id;
    const rules = await send('viewer', 'GET', '/kip/rules');
    check('справочник «Шаблоны КИП» заполнен стартовым набором и читается всем', rules.status === 200 && rules.body.rules.length === STARTER_KIP_RULES.length, rules.body.rules?.length);
    const k1 = await send('eng', 'GET', `/kip?unitId=${unitId}`);
    const keys = k1.body.proposals.map((p: any) => p.rule);
    check('предложения по составу: TT приточного и наружного, PDS второго фильтра, TS и TT нагревателя', ['U-TT-SUP', 'U-TT-OUT', 'F-PDS', 'N-TS', 'N-TT'].every((r) => keys.includes(r)), keys);
    check('у первого фильтра реле из XML — PDS ему не предлагается', k1.body.proposals.filter((p: any) => p.rule === 'F-PDS').length === 1, k1.body.proposals.filter((p: any) => p.rule === 'F-PDS'));
    check('при водяном нагревателе TT наружного обязателен', k1.body.proposals.find((p: any) => p.rule === 'U-TT-OUT')?.required === true);
    const want = k1.body.proposals.filter((p: any) => ['U-TT-SUP', 'U-TT-OUT', 'F-PDS'].includes(p.rule)).map((p: any) => p.key);
    const denied = await send('viewer', 'POST', '/kip/accept', { unitId, keys: want });
    check('без права правки «Принять» — 403', denied.status === 403, denied);
    const acc = await send('eng', 'POST', '/kip/accept', { unitId, keys: want });
    const made = acc.body.created || [];
    check('принятые — черновики «подобрано автоматически»', acc.status === 200 && made.length === 3 && made.every((p: any) => p.status === 'draft' && p.source === 'kip-auto'), acc.body);
    check('номера по ходу воздуха: наружный U001-TT01, приточный U001-TT02', made.find((p: any) => p.attrs.rule === 'U-TT-OUT')?.code === 'U001-TT01' && made.find((p: any) => p.attrs.rule === 'U-TT-SUP')?.code === 'U001-TT02', made.map((p: any) => [p.code, p.attrs.rule]));
    check('PDS второго фильтра — U001-F02-PDS01 с назначением', made.some((p: any) => p.code === 'U001-F02-PDS01' && p.attrs.purpose === 'перепад на фильтре'));
    const again = await send('eng', 'POST', '/kip/accept', { unitId, keys: want });
    check('повторное «Принять» тех же — 409, ничего не задвоено', again.status === 409, again);
    const k2 = await send('eng', 'GET', `/kip?unitId=${unitId}`);
    check('принятое больше не предлагается', !k2.body.proposals.some((p: any) => want.includes(p.key)));
    const nts = k2.body.proposals.find((p: any) => p.rule === 'N-TT');
    const dis = await send('eng', 'POST', '/kip/dismiss', { keys: [nts.key], comment: 'обратную воду меряет узел обвязки' });
    const k3 = await send('eng', 'GET', `/kip?unitId=${unitId}`);
    check('«Убрать» запоминается: строки нет в предложениях, она среди убранных', dis.body.dismissed === 1 && !k3.body.proposals.some((p: any) => p.key === nts.key) && k3.body.dismissed.some((p: any) => p.key === nts.key), k3.body.dismissed);
    await send('eng', 'POST', '/kip/restore', { keys: [nts.key] });
    const k4 = await send('eng', 'GET', `/kip?unitId=${unitId}`);
    check('«Вернуть» снова показывает строку', k4.body.proposals.some((p: any) => p.key === nts.key));
    const inbox = await send('eng', 'GET', '/inbox');
    check('во «Входящих» — предложения КИП по установке', inbox.body.kip?.some((k: any) => k.unitId === unitId && k.required >= 1), inbox.body.kip);
    const st = await send('eng', 'GET', '/state');
    const f2 = st.body.positions.find((p: any) => p.code === 'U001-F02');
    check('проверка: у второго фильтра больше нет предупреждения «нет PDS»', !st.body.issues.some((i: any) => i.positionId === f2.id && i.code === 'kip-missing'));
    await send('eng', 'DELETE', `/positions/${f2.id}?reason=`);
    const k5 = await send('eng', 'GET', `/kip?unitId=${unitId}`);
    check('черновик фильтра удалён вместе с подобранным PDS — в «больше не нужны» пусто', !k5.body.obsolete.length, k5.body.obsolete);

    console.log(`\nВСЕ ПРОВЕРКИ ПРОЙДЕНЫ (${checks})`);
  } finally {
    if (server) await new Promise<void>((r) => server.close(() => r()));
    await raw.$disconnect().catch(() => {});
    fs.rmSync(root, { recursive: true, force: true });
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
