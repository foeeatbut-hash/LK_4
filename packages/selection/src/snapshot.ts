function sha256Hex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const K = new Uint32Array([
    0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
    0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
    0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
    0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
    0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
    0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
    0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
    0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2,
  ]);
  const H = new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]);
  const bitLen = bytes.length * 8;
  const padLen = ((bytes.length + 9 + 63) >> 6) << 6;
  const buf = new Uint8Array(padLen);
  buf.set(bytes);
  buf[bytes.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(padLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(padLen - 4, bitLen >>> 0, false);
  const w = new Uint32Array(64);
  for (let off = 0; off < padLen; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const w15 = w[i - 15]!;
      const w2 = w[i - 2]!;
      const s0 = ((w15 >>> 7) | (w15 << 25)) ^ ((w15 >>> 18) | (w15 << 14)) ^ (w15 >>> 3);
      const s1 = ((w2 >>> 17) | (w2 << 15)) ^ ((w2 >>> 19) | (w2 << 13)) ^ (w2 >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }
    let a = H[0]!; let b = H[1]!; let c = H[2]!; let d = H[3]!;
    let e = H[4]!; let f = H[5]!; let g = H[6]!; let h = H[7]!;
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + K[i]! + w[i]!) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    H[0] = (H[0]! + a) >>> 0; H[1] = (H[1]! + b) >>> 0; H[2] = (H[2]! + c) >>> 0; H[3] = (H[3]! + d) >>> 0;
    H[4] = (H[4]! + e) >>> 0; H[5] = (H[5]! + f) >>> 0; H[6] = (H[6]! + g) >>> 0; H[7] = (H[7]! + h) >>> 0;
  }
  return Array.from(H, (x) => x.toString(16).padStart(8, '0')).join('');
}
import type {
  ActuatorRef,
  AirFreeAreaTable,
  CatalogSnapshot,
  HeaterLadderItem,
  OsaCurve,
  OsaSizePoles,
  ProgramId,
  SnapshotSource,
  ValveFamily,
} from './types';

export interface SourcePage { id: string; title: string; text: string; source: { physicalPage: number } }
export interface PageFile { source: { file: string; edition: string; sha256: string }; pages: SourcePage[] }
export interface CandidateRow { id: string; values: Record<string, string | null> }
export interface Candidate { id: string; title: string; rows: CandidateRow[]; source: { physicalPage: number } }

export interface CatalogFamilyRecord {
  id: string;
  code: string;
  title?: { ru?: string } | string;
  kind?: string;
  classId?: string;
  shapes?: Array<'rect' | 'round'>;
  facts?: Record<string, number | string | boolean>;
  rules?: Array<{ then?: { range?: { param: string; min?: number; max?: number; step?: number; series?: number[] } } }>;
  match?: { functions?: string[] };
  description?: { ru?: string };
  catalog?: { pages?: string; file?: string; edition?: string };
}

export interface CatalogComponentRecord {
  code: string;
  kind?: string;
  facts?: Record<string, unknown>;
  catalog?: { pages?: string };
  sourcePdfPage?: number;
}

export interface SnapshotBuildRecords {
  families: CatalogFamilyRecord[];
  components: CatalogComponentRecord[];
  base?: CatalogSnapshot;
  osaFile?: PageFile;
  valvesFile?: PageFile;
  hemahFile?: PageFile;
  candidates?: Candidate[];
  tableCandidatesSha256?: string;
  edition?: string;
  editions?: Partial<Record<ProgramId, string>>;
}

export interface PublishedCatalogSnapshot {
  edition: string;
  hash: string;
  builtAt: string;
  publication?: number;
  snapshot: CatalogSnapshot;
}

const RPM: Record<string, number> = { '2': 2900, '4': 1450, '6': 960 };
const ANCHORS = [
  { poles: 2, qMaxM3h: 30_000, pMaxPa: 1100, page: 11, needs: ['1100', '30'] },
  { poles: 4, qMaxM3h: 98_000, pMaxPa: 850, page: 11, needs: ['850', '98'] },
  { poles: 6, qMaxM3h: 78_000, pMaxPa: 460, page: 12, needs: ['460', '78'] },
];
const OSA_PHI = 0.26;
const OSA_PSI = 0.17;
const OSA_ETA_PEAK = 0.6;

const INTRO_PAGE: Record<string, number> = {
  'veza-regular': 8, 'veza-regular-l': 13, 'veza-reglan': 19, 'veza-kedr': 22, 'veza-kedr-s': 22,
  'veza-germik-p': 30, 'veza-germik-r': 32, 'veza-germik-s': 34, 'veza-germik-t': 42,
  'veza-germik-x2p': 40, 'veza-germik-x2s': 42, 'veza-nerpa': 47, 'veza-gek': 57,
  'veza-klara': 68, 'veza-klara-kros': 68, 'veza-tulpan-1': 75, 'veza-tulpan-2': 75, 'veza-tulpan-3': 75,
  'veza-kol': 85, 'veza-ukol': 87, 'veza-nerpa-ko': 97,
};
const FREE_AREA_PAGES: Record<string, number[]> = {
  'veza-kedr': [28], 'veza-kedr-s': [28], 'veza-nerpa': [52], 'veza-gek': [61], 'veza-tulpan-1': [80], 'veza-tulpan-2': [82],
};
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
const LADDER_SIZES: Array<[number, number]> = [
  [300, 200], [400, 200], [500, 250], [500, 300], [600, 300], [600, 400], [800, 400], [800, 500],
  [1000, 500], [1000, 600], [1200, 600], [1500, 700], [2000, 800],
];

const num = (s: string | null | undefined): number | null => {
  if (s == null) return null;
  const c = s.trim().replace(/\)$/, '');
  if (!c || c === '-') return null;
  const m = c.match(/^\d+(?:,\d+)?/);
  return m ? Number(m[0].replace(',', '.')) : null;
};
const lengthNum = (s: string | null | undefined): number | null => {
  if (!s) return null;
  const t = s.trim();
  return /^\d{3}\d\)$/.test(t) ? Number(t.slice(0, 3)) : num(t);
};

function parseFreeAreaBlocks(valvesFile: PageFile, pageNo: number): AirFreeAreaTable[] {
  const page = valvesFile.pages[pageNo - 1];
  if (!page) return [];
  const blocks: AirFreeAreaTable[] = [];
  let cur: AirFreeAreaTable | null = null;
  for (const line of page.text.split('\n')) {
    const t = line.split(/[\s|]+/).filter(Boolean);
    if (!t.length) continue;
    if (t.length >= 5 && t.every((x) => /^\d+$/.test(x)) && t.every((x, i) => i === 0 || Number(x) > Number(t[i - 1]))) {
      cur = { page: pageNo, cols: t.map(Number), rows: [] };
      blocks.push(cur);
      continue;
    }
    if (cur && /^\d+$/.test(t[0]!) && t.length === cur.cols.length + 1 && t.every((x) => /^\d+(,\d+)?$/.test(x)) && t.slice(1).some((x) => x.includes(','))) {
      cur.rows.push({ h: Number(t[0]), areas: t.slice(1).map((x) => Number(x.replace(',', '.'))) });
    }
  }
  return blocks.filter((b) => b.rows.length >= 3 && b.rows.every((r) => r.areas.every((a, i) => {
    const ratio = a / ((r.h / 1000) * (b.cols[i]! / 1000));
    return ratio > 0.02 && ratio < 1.05;
  })));
}

function velocityFromIntro(valvesFile: PageFile | undefined, pageNo: number): { min?: number; max?: number } {
  if (!valvesFile) return {};
  const text = (valvesFile.pages[pageNo - 1]?.text ?? '').replace(/\s+/g, ' ');
  const upTo = text.match(/Скорость[^.]{0,120}?до\s+(\d+)/);
  if (upTo) return { max: Number(upTo[1]) };
  const range = text.match(/(?:горизонтальных|вертикальных|Скорость|потока)[^.]{0,60}?(\d+)\s*[…–-]\s*(\d+)/)
    ?? text.match(/(\d+)\s*[…–-]\s*(\d+)\s+(?:мости|участках)/);
  return range ? { min: Number(range[1]), max: Number(range[2]) } : {};
}

function rangesOf(f: CatalogFamilyRecord) {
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
    if (g.param === 'H') res.h = widen(res.h, g.min, g.max);
    if (g.param === 'W') res.w = widen(res.w, g.min, g.max);
    if (g.param === 'D') res.d = widen(res.d, g.min, g.max);
  }
  for (const k of ['h', 'w', 'd'] as const) if (res[k] && !Number.isFinite(res[k]![1])) delete res[k];
  return res;
}

function valveKindOf(f: CatalogFamilyRecord): ValveFamily['kind'] | null {
  if (AIR_IDS.has(f.id) || f.kind === 'air') return 'air';
  if (FIRE_IDS.has(f.id) || f.kind === 'fire') return 'fire';
  if (CHECK_IDS.has(f.id) || f.kind === 'check') return 'check';
  return null;
}

export function snapshotHash(snapshot: CatalogSnapshot): string {
  return sha256Hex(JSON.stringify(snapshot));
}

export function buildSnapshot(records: SnapshotBuildRecords): CatalogSnapshot {
  const { osaFile, valvesFile, hemahFile, candidates, base } = records;
  const osaSizes: OsaSizePoles[] = [];
  if (osaFile && candidates) {
    for (const a of ANCHORS) {
      const text = osaFile.pages[a.page - 1]?.text ?? '';
      for (const n of a.needs) if (!new RegExp(`(^|\\s)${n}(\\s|$)`).test(text)) throw new Error(`ОСА: на стр. ${a.page} нет числа ${n}`);
    }
    for (const c of candidates.filter((t) => t.id.startsWith('osa-performance-'))) {
      const rows = c.rows.map((r) => r.values);
      const first = rows[0];
      if (!first?.fanSize || !first.poles) continue;
      const size = String(first.fanSize);
      const poles = Number(first.poles);
      const rpm = RPM[String(poles)] ?? 1450;
      const d = Number(size) * 10;
      const dM = d / 1000;
      const u = (Math.PI * dM * rpm) / 60;
      const anchor = ANCHORS.find((a) => a.poles === poles)!;
      const curves: OsaCurve[] = rows.map((v) => ({
        curve: Number(v.curve), wheelMod: String(v.wheelMod), wheelIndex: String(v.wheelIndex),
        powerKw: num(v.nominalPower) ?? 0, motorIndex: String(v.motorIndex), motorFrame: String(v.motorFrame),
        currentA: num(v.current380), massKg01: num(v.mass01), massKg02: num(v.mass02),
        lengthMm01: lengthNum(v.length01), lengthMm02: lengthNum(v.length02),
      }));
      osaSizes.push({
        size, diameterMm: d, poles, rpm, page: c.source.physicalPage,
        envelope: {
          qMaxM3h: Math.round(Math.min(OSA_PHI * (Math.PI / 4) * dM * dM * u * 3600, anchor.qMaxM3h)),
          pMaxPa: Math.round(Math.min(OSA_PSI * 0.6 * u * u, anchor.pMaxPa)),
        },
        curves,
      });
    }
    osaSizes.sort((a, b) => a.size.localeCompare(b.size) || a.poles - b.poles);
  }

  const baseFamilies = new Map((base?.valves.families ?? []).map((f) => [f.id, f]));
  const edValves = valvesFile?.source.edition ?? base?.valves.edition ?? '04.06.2026';
  const edFire = base?.valves.fireEdition ?? '03.2026';
  const families: ValveFamily[] = [];
  for (const f of records.families) {
    const kind = valveKindOf(f);
    if (!kind) continue;
    const prev = baseFamilies.get(f.id);
    const intro = INTRO_PAGE[f.id] ?? prev?.introPage;
    const vel = intro ? velocityFromIntro(valvesFile, intro) : {};
    const descVel = f.id.includes('metro') ? f.description?.ru?.match(/(\d+)\s*м\/с/) : null;
    const maxV = vel.max ?? (descVel ? Number(descVel[1]) : prev?.maxVelocityMs);
    const tables = valvesFile ? (FREE_AREA_PAGES[f.id] ?? []).flatMap((p) => parseFreeAreaBlocks(valvesFile, p)) : (prev?.freeArea ?? []);
    const facts = f.facts ?? {};
    const pageMatch = f.catalog?.pages?.match(/\d+/);
    const out: ValveFamily = {
      id: f.id,
      code: f.code,
      title: typeof f.title === 'string' ? f.title : (f.title?.ru ?? prev?.title ?? f.code),
      kind,
      shapes: f.shapes?.length ? f.shapes : (prev?.shapes ?? ['rect']),
      file: kind === 'fire' ? (f.catalog?.file ?? prev?.file ?? 'Противопожарные клапаны.pdf') : (valvesFile?.source.file ?? base?.valves.file ?? 'Воздушные клапаны.pdf'),
      edition: kind === 'fire' ? (f.catalog?.edition ?? edFire) : edValves,
      ...rangesOf(f),
      velocityExact: maxV !== undefined && (vel.max !== undefined || Boolean(prev?.velocityExact)),
      introPage: intro ?? (pageMatch ? Number(pageMatch[0]) : 0),
      rangesFrom: prev?.rangesFrom ?? (kind === 'fire' ? 'описание семейств LKIN по каталогу ред. 03.2026' : 'описание семейств LKIN по каталогу ред. 17.10.2025'),
    };
    const pageText = valvesFile ? (valvesFile.pages[(intro ?? 1) - 1]?.text ?? '').replace(/\s+/g, ' ') : '';
    const pText = kind === 'fire' ? undefined : pageText.match(/Рабочее давление, Па\s*до\s*(\d+)/);
    if (typeof facts.pressure === 'number') out.pressurePa = facts.pressure;
    else if (pText) out.pressurePa = Number(pText[1]);
    else if (prev?.pressurePa !== undefined) out.pressurePa = prev.pressurePa;
    if (typeof facts.leakageClass === 'number') out.leakageClass = facts.leakageClass;
    if (typeof facts.ei === 'number') out.ei = facts.ei;
    if (f.match?.functions) out.functions = f.match.functions;
    if (maxV !== undefined) out.maxVelocityMs = maxV;
    if (vel.min !== undefined) out.minVelocityMs = vel.min;
    else if (prev?.minVelocityMs !== undefined) out.minVelocityMs = prev.minVelocityMs;
    if (tables.length) out.freeArea = tables;
    families.push(out);
  }

  const ratios: number[] = [];
  for (const f of families) for (const t of f.freeArea ?? []) for (const r of t.rows) r.areas.forEach((a, i) => ratios.push(a / ((r.h / 1000) * (t.cols[i]! / 1000))));
  ratios.sort((a, b) => a - b);
  const freeAreaRatio = ratios.length ? Math.round(ratios[Math.floor(ratios.length / 2)]! * 1000) / 1000 : (base?.valves.freeAreaRatio ?? 0.65);

  const actuators: ActuatorRef[] = records.components
    .filter((c) => c.kind === 'actuator' && typeof c.facts?.torqueNm === 'number' && typeof c.facts?.voltage === 'number')
    .map((c) => ({
      code: c.code,
      voltage: c.facts!.voltage as number,
      torqueNm: c.facts!.torqueNm as number,
      springReturn: Boolean(c.facts!.springReturn),
      page: c.sourcePdfPage ?? Number(c.catalog?.pages?.match(/\d+/)?.[0] ?? 0),
    }))
    .sort((a, b) => a.torqueNm - b.torqueNm || a.code.localeCompare(b.code));

  if (hemahFile && /воздухонагревател|калорифер/i.test(hemahFile.pages.map((p) => p.title).join(' '))) {
    throw new Error('В источнике HEMAH появились нагреватели: снимок нужно расширить таблицами мощности.');
  }

  const edOsa = osaFile?.source.edition ?? base?.osa.edition ?? 'июнь 2024';
  const edHemah = hemahFile?.source.edition ?? base?.valves.actuatorEdition ?? 'HEMAH';
  const sources: SnapshotSource[] = osaFile && valvesFile && hemahFile ? [
    { id: 'osa', file: osaFile.source.file, edition: edOsa, sha256: osaFile.source.sha256 },
    { id: 'valves', file: valvesFile.source.file, edition: edValves, sha256: valvesFile.source.sha256 },
    { id: 'hemah', file: hemahFile.source.file, edition: edHemah, sha256: hemahFile.source.sha256 },
    { id: 'table-candidates', file: 'table-candidates.json', edition: 'разбор LKIN', sha256: records.tableCandidatesSha256 },
  ] : (base?.sources ?? []);

  const ladder: HeaterLadderItem[] = base?.heaters.ladder ?? LADDER_SIZES.map(([w, h]) => ({ id: `${w}x${h}`, widthMm: w, heightMm: h }));
  const edition = records.edition ?? `ОСА 300/301 ${edOsa}; воздушные клапаны ${edValves}; противопожарные клапаны ред. ${edFire}; приводы НЕМАН ${edHemah}`;
  const defaultEditions: Record<ProgramId, string> = {
    'osa-axial': `ВЕЗА ОСА 300/301, ${edOsa}`,
    'air-valve': `ВЕЗА «Воздушные клапаны», ${edValves}`,
    'fire-valve': `ВЕЗА «Противопожарные клапаны», ред. ${edFire}`,
    'check-valve': `ВЕЗА «Воздушные клапаны», ${edValves}`,
    'hemah-heater': `оценка, каталога воздухонагревателей нет (НЕМАН ${edHemah} — приводы)`,
  };
  const editions: Record<ProgramId, string> = { ...defaultEditions, ...records.editions };

  return {
    schema: 1,
    edition,
    editions,
    sources,
    osa: osaSizes.length ? {
      file: osaFile!.source.file,
      edition: edOsa,
      model: {
        phi: OSA_PHI, psi: OSA_PSI, etaPeak: OSA_ETA_PEAK, rpm: RPM,
        anchors: ANCHORS.map(({ poles, qMaxM3h, pMaxPa, page }) => ({ poles, qMaxM3h, pMaxPa, page })),
        note: 'Кривые «Pv—Q» в каталоге — рисунки. Область каждой кривой оценена по подобию вентиляторов (φ, ψ) и ограничена опорными точками каталога; мощность двигателя, габарит, ток, длина и масса — из таблицы каталога.',
      },
      sizes: osaSizes,
    } : base!.osa,
    valves: {
      file: valvesFile?.source.file ?? base?.valves.file ?? 'Воздушные клапаны.pdf',
      fireFile: base?.valves.fireFile ?? 'Противопожарные клапаны (ред. 03.2026).pdf',
      edition: edValves,
      fireEdition: edFire,
      freeAreaRatio,
      families,
      actuators: actuators.length ? actuators : (base?.valves.actuators ?? []),
      actuatorFile: hemahFile?.source.file ?? base?.valves.actuatorFile ?? 'HEMAH.pdf',
      actuatorEdition: edHemah,
    },
    heaters: base?.heaters ?? {
      available: false,
      reason: 'В каталогах нет воздухонагревателей: файл HEMAH — каталог электроприводов НЕМАН. Типоразмер и мощность оценены по удельной теплопроизводительности.',
      ladder,
      rowsDt1K: [18, 33, 45],
    },
  };
}
