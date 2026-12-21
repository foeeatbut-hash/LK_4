// Сборка снимка каталога `data/catalog-snapshot.json` из исходников LKIN.
//
// Запуск: `npm run build:snapshot` в packages/selection. Результат повторяем:
// JSON руками не правится, любая поправка делается здесь или в исходниках
// каталога. Пакет `@veza/selection` во время работы LKIN не импортирует:
// сценарий читает файлы данных (JSON с текстом PDF и таблицами) и
// описательные модули каталога (`valve/seed*.ts`, `actuator/neman.ts`) —
// они чистые данные, поэтому разбираются так же, как JSON.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type {
  ActuatorRef,
  AirFreeAreaTable,
  CatalogSnapshot,
  HeaterLadderItem,
  OsaCurve,
  OsaSizePoles,
  ValveFamily,
} from '../src/types';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const catalogDir = path.join(root, 'apps/lkin/catalog');
const dataDir = path.join(catalogDir, 'packs/source-data');
const out = path.join(here, '../data/catalog-snapshot.json');

const readJson = <T>(name: string): T => JSON.parse(readFileSync(path.join(dataDir, name), 'utf8')) as T;
const sha = (name: string) => createHash('sha256').update(readFileSync(path.join(dataDir, name))).digest('hex');

interface SourcePage { id: string; title: string; text: string; source: { physicalPage: number } }
interface PageFile { source: { file: string; edition: string; sha256: string }; pages: SourcePage[] }
interface CandidateRow { id: string; values: Record<string, string | null> }
interface Candidate { id: string; title: string; rows: CandidateRow[]; source: { physicalPage: number } }

const osaFile = readJson<PageFile>('osa.json');
const valvesFile = readJson<PageFile>('valves.json');
const hemahFile = readJson<PageFile>('hemah.json');
const candidates = readJson<Candidate[]>('table-candidates.json');

const num = (s: string | null | undefined): number | null => {
  if (s === null || s === undefined) return null;
  // «5202)» — длина со сноской: цифра сноски приклеена к числу в тексте PDF.
  const cleaned = s.trim().replace(/\)$/, '');
  if (cleaned === '-' || cleaned === '') return null;
  const m = cleaned.match(/^\d+(?:,\d+)?/);
  return m ? Number(m[0].replace(',', '.')) : null;
};
// Сноска «2)» после длины: если число оканчивается на «2)», отбрасываем цифру сноски.
const lengthNum = (s: string | null | undefined): number | null => {
  if (!s) return null;
  const t = s.trim();
  if (/^\d{3}\d\)$/.test(t)) return Number(t.slice(0, 3));
  return num(t);
};

/* ------------------------------- ОСА 300/301 ------------------------------ */

// Частоты вращения при 2/4/6 полюсах — паспортные для 50 Гц асинхронных двигателей.
const RPM: Record<string, number> = { '2': 2900, '4': 1450, '6': 960 };

// Опорные точки «Области аэродинамических параметров» (PDF стр. 11–12):
// верхние границы осей Q (тыс. м³/ч) и Pv (Па) для 2, 4 и 6 полюсов.
// Это единственные числа каталога, по которым видно размах областей:
// сами кривые нарисованы и в текст не попадают. Проверяем, что числа
// действительно есть на этих страницах, чтобы правка каталога не прошла молча.
const ANCHORS = [
  { poles: 2, qMaxM3h: 30_000, pMaxPa: 1100, page: 11, needs: ['1100', '30'] },
  { poles: 4, qMaxM3h: 98_000, pMaxPa: 850, page: 11, needs: ['850', '98'] },
  { poles: 6, qMaxM3h: 78_000, pMaxPa: 460, page: 12, needs: ['460', '78'] },
];
for (const a of ANCHORS) {
  const text = osaFile.pages[a.page - 1]?.text ?? '';
  for (const n of a.needs) {
    if (!new RegExp(`(^|\\s)${n}(\\s|$)`).test(text)) throw new Error(`ОСА: на стр. ${a.page} нет числа ${n}`);
  }
}

// Безразмерные коэффициенты: расход φ = Q / (A·u), давление ψ = Pv / (ρu²/2).
// Подобраны так, чтобы расчётные максимумы 063/2 и 125/4 лежали в границах опорных
// точек каталога (см. тесты пакета).
const OSA_PHI = 0.26;
const OSA_PSI = 0.17;
const OSA_ETA_PEAK = 0.6;

const osaSizes: OsaSizePoles[] = [];
for (const c of candidates.filter((t) => t.id.startsWith('osa-performance-'))) {
  const rows = c.rows.map((r) => r.values);
  const first = rows[0];
  if (!first || !first.fanSize || !first.poles) continue;
  const size = String(first.fanSize);
  const poles = Number(first.poles);
  const rpm = RPM[String(poles)] ?? 1450;
  const d = Number(size) * 10; // 040 → 400 мм: типоразмер — диаметр колеса в см
  const dM = d / 1000;
  const area = (Math.PI / 4) * dM * dM;
  const u = (Math.PI * dM * rpm) / 60;
  const anchor = ANCHORS.find((a) => a.poles === poles)!;
  const qMax = Math.min(OSA_PHI * area * u * 3600, anchor.qMaxM3h);
  const pMax = Math.min(OSA_PSI * 0.6 * u * u, anchor.pMaxPa);
  const curves: OsaCurve[] = rows.map((v) => ({
    curve: Number(v.curve),
    wheelMod: String(v.wheelMod),
    wheelIndex: String(v.wheelIndex),
    powerKw: num(v.nominalPower) ?? 0,
    motorIndex: String(v.motorIndex),
    motorFrame: String(v.motorFrame),
    currentA: num(v.current380),
    massKg01: num(v.mass01),
    massKg02: num(v.mass02),
    lengthMm01: lengthNum(v.length01),
    lengthMm02: lengthNum(v.length02),
  }));
  osaSizes.push({
    size, diameterMm: d, poles, rpm, page: c.source.physicalPage,
    envelope: { qMaxM3h: Math.round(qMax), pMaxPa: Math.round(pMax) },
    curves,
  });
}
osaSizes.sort((a, b) => a.size.localeCompare(b.size) || a.poles - b.poles);

/* -------------------------------- Клапаны -------------------------------- */

type AnyFamily = {
  id: string; code: string; title: { ru: string }; kind: string; shapes: Array<'rect' | 'round'>;
  facts?: Record<string, number | string | boolean>;
  rules?: Array<{ then?: { range?: { param: string; min?: number; max?: number; step?: number; series?: number[] } }; source?: string }>;
  match?: { functions?: string[] };
  description?: { ru: string };
  catalog?: { pages?: string };
};

const load = async <T>(rel: string): Promise<T> => (await import(pathToFileURL(path.join(catalogDir, rel)).href)) as T;
const seedAir = await load<{ AIR_FAMILIES: AnyFamily[] }>('valve/seedAir.ts');
const seedFire = await load<{ FIRE_FAMILIES: AnyFamily[] }>('valve/seedFire.ts');
const seedCheck = await load<{ CHECK_FAMILIES: AnyFamily[] }>('valve/seedCheck.ts');
const neman = await load<{ NEMAN_COMPONENTS: Array<{ code: string; kind: string; facts: Record<string, any>; catalog?: { pages?: string }; sourcePdfPage?: number }> }>('actuator/neman.ts');

// Первая страница описания семейства в издании 04.06.2026 (физическая страница PDF).
const INTRO_PAGE: Record<string, number> = {
  'veza-regular': 8, 'veza-regular-l': 13, 'veza-reglan': 19, 'veza-kedr': 22, 'veza-kedr-s': 22,
  'veza-germik-p': 30, 'veza-germik-r': 32, 'veza-germik-s': 34, 'veza-germik-t': 42,
  'veza-germik-x2p': 40, 'veza-germik-x2s': 42, 'veza-nerpa': 47, 'veza-gek': 57,
  'veza-klara': 68, 'veza-klara-kros': 68, 'veza-tulpan-1': 75, 'veza-tulpan-2': 75, 'veza-tulpan-3': 75,
  'veza-kol': 85, 'veza-ukol': 87, 'veza-nerpa-ko': 97,
};

// Страницы таблиц «Живое сечение», по которым есть разобранный текст.
const FREE_AREA_PAGES: Record<string, number[]> = {
  'veza-kedr': [28], 'veza-kedr-s': [28], 'veza-nerpa': [52], 'veza-gek': [61],
  'veza-tulpan-1': [80], 'veza-tulpan-2': [82],
};

const tokens = (line: string) => line.split(/[\s|]+/).filter(Boolean);

function parseFreeAreaBlocks(pageNo: number): AirFreeAreaTable[] {
  const page = valvesFile.pages[pageNo - 1];
  if (!page) return [];
  const blocks: AirFreeAreaTable[] = [];
  let cur: AirFreeAreaTable | null = null;
  for (const line of page.text.split('\n')) {
    const t = tokens(line);
    if (!t.length) continue;
    if (t.length >= 5 && t.every((x) => /^\d+$/.test(x)) && t.every((x, i) => i === 0 || Number(x) > Number(t[i - 1]))) {
      cur = { page: pageNo, cols: t.map(Number), rows: [] };
      blocks.push(cur);
      continue;
    }
    if (
      cur && /^\d+$/.test(t[0]!) && t.length === cur.cols.length + 1 &&
      t.every((x) => /^\d+(,\d+)?$/.test(x)) && t.slice(1).some((x) => x.includes(','))
    ) {
      cur.rows.push({ h: Number(t[0]), areas: t.slice(1).map((x) => Number(x.replace(',', '.'))) });
    }
  }
  // Разборка текста PDF ошибается молча, поэтому таблицу с физически невозможным
  // отношением «живое сечение / габарит» отбрасываем целиком.
  return blocks.filter((b) => {
    if (b.rows.length < 3) return false;
    return b.rows.every((r) => r.areas.every((a, i) => {
      const gross = (r.h / 1000) * (b.cols[i]! / 1000);
      const ratio = a / gross;
      return ratio > 0.02 && ratio < 1.05;
    }));
  });
}

function velocityFromIntro(pageNo: number): { min?: number; max?: number } {
  const text = (valvesFile.pages[pageNo - 1]?.text ?? '').replace(/\s+/g, ' ');
  const upTo = text.match(/Скорость[^.]{0,120}?до\s+(\d+)/);
  if (upTo) return { max: Number(upTo[1]) };
  const range = text.match(/(?:горизонтальных|вертикальных|Скорость|потока)[^.]{0,60}?(\d+)\s*[…–-]\s*(\d+)/)
    ?? text.match(/(\d+)\s*[…–-]\s*(\d+)\s+(?:мости|участках)/);
  if (range) return { min: Number(range[1]), max: Number(range[2]) };
  return {};
}

function rangesOf(f: AnyFamily) {
  const res: Pick<ValveFamily, 'h' | 'w' | 'd' | 'dSeries' | 'step'> = {};
  const widen = (cur: [number, number] | undefined, min?: number, max?: number): [number, number] | undefined => {
    if (min === undefined && max === undefined) return cur;
    const lo = min ?? cur?.[0] ?? 0;
    const hi = max ?? cur?.[1] ?? Number.POSITIVE_INFINITY;
    return cur ? [Math.min(cur[0], lo), Math.max(cur[1], hi)] : [lo, hi];
  };
  for (const r of f.rules ?? []) {
    const g = r.then?.range;
    if (!g) continue;
    if (g.series && g.param === 'D') res.dSeries = g.series;
    if (g.step && g.param === 'H') res.step = g.step;
    if (g.max === undefined && g.min === undefined) continue;
    if (g.param === 'H') res.h = widen(res.h, g.min, g.max);
    if (g.param === 'W') res.w = widen(res.w, g.min, g.max);
    if (g.param === 'D') res.d = widen(res.d, g.min, g.max);
  }
  // Диапазон без верхней границы («от 100 мм») для подбора непригоден: берём верх по ряду.
  for (const k of ['h', 'w', 'd'] as const) {
    const v = res[k];
    if (v && !Number.isFinite(v[1])) delete res[k];
  }
  return res;
}

function family(f: AnyFamily, kind: ValveFamily['kind'], rangesFrom: string): ValveFamily {
  const intro = INTRO_PAGE[f.id];
  const vel = intro ? velocityFromIntro(intro) : {};
  // Скорость в описании противопожарных клапанов («до 5000 Па и 30 м/с»).
  // Только для МЕТРО: у КПУ-2Н «30 м/с» относится к исполнению ВД, а не ко всему семейству.
  const descVel = f.id.includes('metro') ? f.description?.ru.match(/(\d+)\s*м\/с/) : null;
  const maxV = vel.max ?? (descVel ? Number(descVel[1]) : undefined);
  const tables = (FREE_AREA_PAGES[f.id] ?? []).flatMap(parseFreeAreaBlocks);
  const facts = f.facts ?? {};
  const pageMatch = f.catalog?.pages?.match(/\d+/);
  const out: ValveFamily = {
    id: f.id, code: (f as any).code as string,
    title: f.title.ru, kind, shapes: f.shapes,
    // Воздушные и обратные клапаны читаем по изданию 04.06.2026 (его страницы лежат в
    // source-data), противопожарные — по файлу и изданию из описания семейства.
    file: kind === 'fire' ? (f.catalog as any)?.file ?? 'Противопожарные клапаны.pdf' : valvesFile.source.file,
    edition: kind === 'fire' ? (f.catalog as any)?.edition ?? '03.2026' : valvesFile.source.edition,
    ...rangesOf(f),
    velocityExact: maxV !== undefined && vel.max !== undefined,
    introPage: intro ?? (pageMatch ? Number(pageMatch[0]) : 0),
    rangesFrom,
  };
  // Давление: из описания семейства, а если там нет — из текста страницы каталога.
  const pageText = (valvesFile.pages[(intro ?? 1) - 1]?.text ?? '').replace(/\s+/g, ' ');
  const pText = kind === 'fire' ? undefined : pageText.match(/Рабочее давление, Па\s*до\s*(\d+)/);
  if (typeof facts.pressure === 'number') out.pressurePa = facts.pressure;
  else if (pText) out.pressurePa = Number(pText[1]);
  if (typeof facts.leakageClass === 'number') out.leakageClass = facts.leakageClass;
  if (typeof facts.ei === 'number') out.ei = facts.ei;
  if (f.match?.functions) out.functions = f.match.functions;
  if (maxV !== undefined) out.maxVelocityMs = maxV;
  if (vel.min !== undefined) out.minVelocityMs = vel.min;
  if (tables.length) out.freeArea = tables;
  return out;
}

const AIR_IDS = new Set([
  'veza-regular', 'veza-regular-l', 'veza-reglan', 'veza-kedr', 'veza-kedr-s', 'veza-germik-p', 'veza-germik-r',
  'veza-germik-s', 'veza-germik-t', 'veza-germik-x2p', 'veza-germik-x2s', 'veza-nerpa', 'veza-gek',
]);
const FIRE_IDS = new Set([
  'veza-kpu-1n', 'veza-kpu-2n', 'veza-kpu-dd', 'veza-kpu-2n-metro', 'veza-kpu-3', 'veza-kpu-60',
  'veza-germik-du', 'veza-ked', 'veza-prok',
]);
const CHECK_IDS = new Set([
  'veza-klara', 'veza-klara-kros', 'veza-tulpan-1', 'veza-tulpan-2', 'veza-tulpan-3', 'veza-kol', 'veza-ukol', 'veza-nerpa-ko',
]);

const families: ValveFamily[] = [
  ...seedAir.AIR_FAMILIES.filter((f) => AIR_IDS.has(f.id)).map((f) => family(f, 'air', 'описание семейств LKIN по каталогу ред. 17.10.2025')),
  ...seedFire.FIRE_FAMILIES.filter((f) => FIRE_IDS.has(f.id)).map((f) => family(f, 'fire', 'описание семейств LKIN по каталогу ред. 03.2026')),
  ...seedCheck.CHECK_FAMILIES.filter((f) => CHECK_IDS.has(f.id)).map((f) => family(f, 'check', 'описание семейств LKIN по каталогу ред. 17.10.2025')),
];

// Медиана «живое сечение / габарит» по всем разобранным таблицам — для семейств без таблицы.
const ratios: number[] = [];
for (const f of families) {
  for (const t of f.freeArea ?? []) {
    for (const r of t.rows) r.areas.forEach((a, i) => ratios.push(a / ((r.h / 1000) * (t.cols[i]! / 1000))));
  }
}
ratios.sort((a, b) => a - b);
const freeAreaRatio = Math.round(ratios[Math.floor(ratios.length / 2)]! * 1000) / 1000;

const actuators: ActuatorRef[] = neman.NEMAN_COMPONENTS
  .filter((c) => c.kind === 'actuator' && typeof c.facts.torqueNm === 'number' && typeof c.facts.voltage === 'number')
  .map((c) => ({
    code: c.code,
    voltage: c.facts.voltage as number,
    torqueNm: c.facts.torqueNm as number,
    springReturn: Boolean(c.facts.springReturn),
    page: c.sourcePdfPage ?? Number(c.catalog?.pages?.match(/\d+/)?.[0] ?? 0),
  }))
  .sort((a, b) => a.torqueNm - b.torqueNm || a.code.localeCompare(b.code));

/* ------------------------------ Нагреватели ------------------------------ */

// В исходниках каталога воздухонагревателей нет: файл «HEMAH» — это каталог
// электроприводов НЕМАН (hemah-001…047: LM, NM, SM, GM, TF, BLF…). Поэтому ряд
// сечений — условный (по ряду прямоугольных воздуховодов), а теплопроизводительность
// считается по удельным значениям; всё помечается как оценка.
const ladderSizes: Array<[number, number]> = [
  [300, 200], [400, 200], [500, 250], [500, 300], [600, 300], [600, 400], [800, 400], [800, 500],
  [1000, 500], [1000, 600], [1200, 600], [1500, 700], [2000, 800],
];
const ladder: HeaterLadderItem[] = ladderSizes.map(([w, h]) => ({ id: `${w}x${h}`, widthMm: w, heightMm: h }));

const hemahTitles = hemahFile.pages.map((p) => p.title).join(' ');
const heatersAvailable = /воздухонагревател|калорифер/i.test(hemahTitles);
if (heatersAvailable) throw new Error('В источнике HEMAH появились нагреватели: снимок нужно расширить таблицами мощности.');

/* --------------------------------- Итог ---------------------------------- */

const edOsa = osaFile.source.edition;
const edValves = valvesFile.source.edition;
const edFire = '03.2026';
const snapshot: CatalogSnapshot = {
  schema: 1,
  edition: `ОСА 300/301 ${edOsa}; воздушные клапаны ${edValves}; противопожарные клапаны ред. ${edFire}; приводы НЕМАН ${hemahFile.source.edition}`,
  editions: {
    'osa-axial': `ВЕЗА ОСА 300/301, ${edOsa}`,
    'air-valve': `ВЕЗА «Воздушные клапаны», ${edValves}`,
    'fire-valve': `ВЕЗА «Противопожарные клапаны», ред. ${edFire}`,
    'check-valve': `ВЕЗА «Воздушные клапаны», ${edValves}`,
    'hemah-heater': `оценка, каталога воздухонагревателей нет (НЕМАН ${hemahFile.source.edition} — приводы)`,
  },
  sources: [
    { id: 'osa', file: osaFile.source.file, edition: edOsa, sha256: osaFile.source.sha256 },
    { id: 'valves', file: valvesFile.source.file, edition: edValves, sha256: valvesFile.source.sha256 },
    { id: 'hemah', file: hemahFile.source.file, edition: hemahFile.source.edition, sha256: hemahFile.source.sha256 },
    { id: 'table-candidates', file: 'table-candidates.json', edition: 'разбор LKIN', sha256: sha('table-candidates.json') },
  ],
  osa: {
    file: osaFile.source.file,
    edition: edOsa,
    model: {
      phi: OSA_PHI, psi: OSA_PSI, etaPeak: OSA_ETA_PEAK, rpm: RPM,
      anchors: ANCHORS.map(({ poles, qMaxM3h, pMaxPa, page }) => ({ poles, qMaxM3h, pMaxPa, page })),
      note: 'Кривые «Pv—Q» в каталоге — рисунки. Область каждой кривой оценена по подобию вентиляторов (φ, ψ) и ограничена опорными точками каталога; мощность двигателя, габарит, ток, длина и масса — из таблицы каталога.',
    },
    sizes: osaSizes,
  },
  valves: {
    file: valvesFile.source.file,
    fireFile: 'Противопожарные клапаны (ред. 03.2026).pdf',
    edition: edValves,
    fireEdition: edFire,
    freeAreaRatio,
    families,
    actuators,
    actuatorFile: hemahFile.source.file,
    actuatorEdition: hemahFile.source.edition,
  },
  heaters: {
    available: false,
    reason: 'В каталогах нет воздухонагревателей: файл HEMAH — каталог электроприводов НЕМАН. Типоразмер и мощность оценены по удельной теплопроизводительности.',
    ladder,
    rowsDt1K: [18, 33, 45],
  },
};

writeFileSync(out, JSON.stringify(snapshot, null, 1) + '\n');
console.log(`снимок: ОСА ${osaSizes.length} таблиц, семейств клапанов ${families.length}, приводов ${actuators.length}, медиана сечения ${freeAreaRatio}`);
