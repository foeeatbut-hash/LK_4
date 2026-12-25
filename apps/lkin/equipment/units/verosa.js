// Разбор XML программы ВЕРОСА прямо в окне программы.
// Результат: установка -> линии (приток, вытяжка) -> моноблоки -> секции -> элементы.
// Контакты, заказчик и номер заказа не читаются.
import { DICT } from './verosaDict.js';
import { latin } from './text.js';

const KINDS = {
  cadConnAssem: ['K', 'Клапан воздушный'], cadConnAct: ['Mk', 'Электропривод'],
  cadHeater: ['N', 'Нагреватель жидкостный'], cadEHeater: ['N', 'Нагреватель электрический'],
  cadFrCooler: ['X', 'Охладитель фреоновый'], cadWCooler: ['X', 'Охладитель водяной'],
  cadWaterSupply: ['S', 'Узел регулирующий'], cadFanFreeAssem: ['V', 'Вентилятор'], cadEMotor: ['M', 'Электродвигатель'],
  cadPressureDropSensor: ['PDS', 'Реле перепада давления'], cadPressureDropSensorExtended: ['PDS', 'Реле перепада давления'],
  cadCapillaryThermostat: ['TS', 'Термостат капиллярный'], cadServiceSwitchKit: ['SA', 'Сервисный выключатель'],
  cadLightSwitchKit: ['EL', 'Выключатель светильника'], cadTank: ['B', 'Поддон'],
  cadConnectionBoxKit: ['XT', 'Клеммная коробка'], cadEmergencyStopButtonKit: ['SB', 'Кнопка аварийная'],
};
// Производственные узлы и дубли обозначений: в состав не попадают
const SKIP = /^cad(GroundBus|Noice|Untyped|Material|Innercarcass.*|Qual.*|ReportCollection.*|AddConn.*|CoilsFin|CoilsFlangeKit|SealingRing|FreonCoilsDistribKit|TankTrap|Fan|HeaterDD|FrCoolerDD|[BP]FilterCell|AirMeasuringHatchKit|.*(Hole|Geom).*|Panel.*|Rigel|Ract|Coner.*|Support.*|Carcass.*|Triangl|TimeLine|OriginPoint|CaseJoint|HoleCollection)$/;
const G_ORDER = { K: ['VARCONN', 'VARCONN1', 'VARCONN2'], F: ['FILTER', 'FILTERCELLS'], C: ['Decision', 'AIR', 'WATER', 'FREON', 'COILS', 'DKIN', 'DKOUT'], S: ['WATERSUPP'], V: ['WORKPNT', 'FAN', 'NOICE', 'PARAMETERS'], M: ['MOTOR', 'EMOTORADJUST'] };
const HIDE = /^(ptBlockType|ptPosition|ptFloor|ptName|ptMarking|ptTASK|ptUnitName|ptLFR|ptINDEX0)$/;

export function parseXml(text, file) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.querySelector('parsererror')) throw new Error('Файл не читается: это не XML или он повреждён');
  const root = doc.documentElement, EL = {}, elBox = root.querySelector(':scope > Elements'), st = root.querySelector(':scope > Structure');
  if (!elBox || !st) throw new Error('Это XML другой программы: в нём нет состава установки ВЕРОСА');
  for (const e of elBox.children) EL[e.tagName] = e;
  const kindOf = (n) => (EL[n.tagName] ? EL[n.tagName].getAttribute('cfnElement') || '' : '');
  const at = (n, k) => (EL[n.tagName] && EL[n.tagName].getAttribute(k)) || '';
  const fmt = (v) => (/^-?\d+\.\d+$/.test(v) ? v.replace('.', ',') : v);
  // свои параметры узла: только его собственная коллекция отчёта
  const report = (n) => {
    const G = {}, raw = {};
    for (const c of n.children) if (kindOf(c) === 'cadReportCollection') for (const x of c.children) {
      const g = at(x, 'proReportPropGroup').replace('ptg', ''), t = at(x, 'proReportPropType'), v = at(x, 'proReportPropValue');
      if (!v || /^(ADMINISTRANT|CUSTOMER|ORDER|IN)$/.test(g)) { if (t === 'ptPRJPLACEID2') raw.place = v; continue; }
      if (!((g + '.' + t) in raw)) raw[g + '.' + t] = v;
      if (HIDE.test(t)) continue;
      const base = /^VARCONN\d$/.test(g) ? 'VARCONN' : g, name = DICT.P['ptg' + base + '.' + t];
      if (!name) continue;
      (G[g] = G[g] || []).push([name, fmt(v.replace(/^"|"$/g, '').replace(/","/g, '; ')), DICT.U[at(x, 'proMeasureUnit')] || '']);
    }
    return { G, raw };
  };
  const title = (g) => DICT.G['ptg' + g] || g;
  const groups = (G, list) => list.filter((g) => G[g]).map((g) => [title(g), G[g]]);
  const num = (v) => { const x = parseFloat(String(v || '').replace(',', '.')); return isNaN(x) ? null : x; };
  const find = (n, k, out = []) => { for (const c of n.children) { if (kindOf(c) === k) out.push(c); else find(c, k, out); } return out; };

  const u = { file, name: '', brand: '', type: '', lines: [], unknown: [] }, cnt = {};
  const key = (l, p = '') => { const k = p + '|' + l; cnt[k] = (cnt[k] || 0) + 1; return (p ? p + '-' : '') + (l === 'Mk' ? 'M' : l) + String(cnt[k]).padStart(2, '0'); };
  const units = find(st, 'cadUnitFolder');
  if (!units.length) throw new Error('В файле нет ни одной установки');
  let place = ''; for (const o of find(st, 'cadOrderFolder')) place = place || report(o).raw.place || '';
  for (const un of units) {
    const R = report(un), r = R.raw;
    place = place || r.place || '';
    const line = { dir: r['PARAMETERS.ptAIRDirect'] || 'приток', air: num(r['CHARACTERISTICS.ptAirFlow']), net: num(r['CHARACTERISTICS.ptDPNET']), side: r['PARAMETERS.ptSideType'] || '', mass: num(r['CHARACTERISTICS.ptWeigtTotal'] || r['CHARACTERISTICS.ptWeigtFirst'] || r['CHARACTERISTICS.ptWeigtSecond']), kw: num(r['CHARACTERISTICS.ptTotalInstallPower']), chain: r['CONTROLS.ptMarking'] || '', groups: groups(R.G, ['CHARACTERISTICS', 'UnitDesign', 'UnitDesignSpecial', 'PARAMETERS', 'PANEL', 'CARCASS', 'FRAME', 'ATTENTION', 'MEMOES']), mono: [] };
    u.name = u.name || at(un, 'proUnitName') || r['PARAMETERS.ptUnitName'] || '';
    u.brand = u.brand || at(un, 'proFrontName') || r['PARAMETERS.ptSize'] || '';
    u.type = u.type || r['PARAMETERS.ptHVACSystemType'] || '';
    u.lines.push(line);
    for (const mn of find(un, 'cadMonoblockFolder')) {
      const M = report(mn), m = { pos: at(mn, 'proPosition'), floor: num(M.raw['MONOBLOCK.ptFloor']) || 1, L: num(at(mn, 'proLength')) || num(M.raw['MONOBLOCK.ptBLOCKLENGTH']) || 0, H: num(at(mn, 'proHeight')) || 0, h: num(M.raw['MONOBLOCK.ptBLOCKHEIGHT']) || num(at(mn, 'proHeight')) || 0, W: num(at(mn, 'proWidth')) || 0, mass: num(at(mn, 'proWeigt')), blocks: [] };
      line.mono.push(m);
      for (const bn of find(mn, 'cadBlockFolder')) {
        const B = report(bn), br = B.raw, used = new Set(), els = [], G = B.G;
        const b = { pos: br['BLOCK.ptPosition'] || at(bn, 'cfnNote'), bt: at(bn, 'proBlockType'), name: (br['BLOCK.ptName'] || at(bn, 'cfnName')).replace(/\(/, ' (').replace(/\s+/g, ' '), L: num(br['BLOCK.ptBLOCKLENGTH']) || 0, mass: num(br['BLOCK.ptMASS']), dpa: num(br['BLOCK.ptDPA']), t1: num(br['AIR.ptT1']), t2: num(br['AIR.ptT2']), els };
        m.blocks.push(b);
        const take = (list) => { list.forEach((g) => used.add(g)); return groups(G, list); };
        const add = (l, name, brand, up, gs) => { const e = { k: key(l, up ? up.k : ''), l, name, brand: brand || '', up: up ? up.k : '', g: gs || [] }; els.push(e); return e; };
        const brandOf = (n) => at(n, 'proMarking') || at(n, 'cfnName').replace(/^(Клапан|Электропривод|Теплообменник|Электрокалорифер|Вентилятор|Электродвигатель|Узел регулирующий|Реле перепада давления|Капиллярный термостат|Сервисный выключатель|Выключатель светильника|Бак)\s+/, '');
        if (G.FILTER || G.FILTERCELLS || find(bn, 'cadBFilterCell').length || find(bn, 'cadPFilterCell').length)
          add('F', b.name.split(' (')[0], br['FILTERCELLS.ptFilterCellName1'] || '', null, take(G_ORDER.F));
        let vi = 0; const main = {};
        const walk = (n, up) => {
          for (const c of n.children) {
            const k = kindOf(c), q = Math.min(24, Math.max(1, Math.round(num(c.getAttribute('cfnAmount')) || 1)));
            if (KINDS[k]) {
              const [l, nm] = KINDS[k];
              for (let i = 0; i < q; i++) {
                let gs = [], own = null, name = nm;
                if (l === 'K') { const g = G.VARCONN ? 'VARCONN' : 'VARCONN' + ++vi; gs = take([g]); b.dpos = (b.dpos || []).concat(br[g + '.ptVarConnPos'] || ''); }
                else if (l === 'Mk') { own = up; gs = [['Привод', [['Модель', brandOf(c), ''], ...(/24/.test(brandOf(c)) ? [['Напряжение', '24', 'В']] : [])]]]; }
                else if (l === 'N' || l === 'X') gs = take(G_ORDER.C);
                else if (l === 'S') gs = take(G_ORDER.S);
                else if (l === 'V') { gs = take(G_ORDER.V); b.wheel = num(br['FAN.ptWheelDiam']); }
                else if (l === 'M') { own = up; gs = take(G_ORDER.M); }
                else if (l === 'PDS') own = els.find((e) => e.l === 'F') || null;
                else if (l === 'TS') own = main.N || null;
                else if (l === 'SA' || l === 'XT' || l === 'SB') own = main.V || null;
                const e = add(l, name, brandOf(c), own, gs);
                if (!main[l]) main[l] = e;
                walk(c, e);
              }
            } else if (!SKIP.test(k)) {
              if (k && !EL[c.tagName].getAttribute('cfnElement').endsWith('Folder')) u.unknown.push(at(c, 'cfnName') || k);
              walk(c, up);
            }
          }
        };
        walk(bn, null);
        // параметры, которых не забрал ни один элемент, остаются у секции
        b.g = Object.keys(G).filter((g) => !used.has(g)).sort((a, c) => (c === 'BLOCK') - (a === 'BLOCK')).map((g) => [title(g), G[g]]);
      }
    }
  }
  if (!u.name) u.name = place;
  u.name = latin(u.name || file.replace(/\.xml$/i, ''));
  u.brand = u.brand || 'без марки';
  u.unknown = [...new Set(u.unknown)];
  return u;
}
