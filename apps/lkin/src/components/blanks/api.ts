/** Запросы программы «Бланки». Сервер — server/routes/blanks.ts */
import type {
  BlankCheck, BlankData, BlankDocRef, BlankFormat, BlankInspect, BlankLinkOrigin, BlankMadeRow, BlankMadeView, BlankPlanRow, BlankProblem, BlankQuestion, BlankRules, BlankSketch, BlankTemplateView, BlankTried,
} from '../../../office/blank/types';

export class BlankRefusal extends Error { constructor(message: string, public status: number) { super(message); } }

async function call<T>(projectId: string, path: string, method = 'GET', body?: unknown): Promise<T> {
  const raw = body instanceof ArrayBuffer;
  let res: Response;
  try {
    res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/blanks${path}`, {
      method, ...(body === undefined ? {} : { headers: { 'Content-Type': raw ? 'application/octet-stream' : 'application/json' }, body: raw ? body : JSON.stringify(body) }),
    });
  } catch { throw new BlankRefusal('LK-in на этом компьютере не отвечает', 0); }
  const d = await res.json().catch(() => null);
  if (!res.ok) throw new BlankRefusal(String(d?.error || `Сервер ответил ${res.status}`), res.status);
  return d as T;
}
const enc = encodeURIComponent;
export type OnEmpty = 'stop' | 'dash' | 'line';
export type Answers = Record<string, string>;
export interface ScriptAnswer {
  error: string; cut: boolean; notes: string[]; problems: BlankProblem[]; feedback: string; sketch: BlankSketch | null;
  script: { name: string; shelf: string; note: string; format: BlankFormat; rules: BlankRules } | null;
}
export interface Revision { rev: number; at: string; by: string; size: number; current: boolean }
type One = { template: BlankTemplateView };

export const blanksApi = (p: string) => ({
  list: () => call<{ templates: BlankTemplateView[] }>(p, '').then((r) => r.templates),
  data: () => call<BlankData>(p, '/data'),
  one: (id: string) => call<{ template: BlankTemplateView; questions: BlankQuestion[] }>(p, `/${enc(id)}`),
  sketch: (t: BlankTemplateView) => call<BlankSketch>(p, `/${enc(t.id)}/sketch?v=${t.sha.slice(0, 12)}`),
  create: (b: { format?: BlankFormat; name?: string; shelf?: string; rules?: Partial<BlankRules>; script?: string; replace?: string; copyOf?: string }) => call<One>(p, '', 'POST', b).then((r) => r.template),
  importFile: (name: string, bytes: ArrayBuffer) => call<One>(p, `/import?name=${enc(name)}`, 'POST', bytes).then((r) => r.template),
  save: (t: BlankTemplateView, change: { name?: string; note?: string; shelf?: string; rules?: Partial<BlankRules> }) => call<One>(p, `/${enc(t.id)}`, 'PUT', { rulesRev: t.rulesRev, ...change }).then((r) => r.template),
  archive: (id: string) => call(p, `/${enc(id)}`, 'DELETE'),
  restore: (id: string) => call(p, `/${enc(id)}/restore`, 'POST', {}),
  revisions: (id: string) => call<{ revisions: Revision[] }>(p, `/${enc(id)}/revisions`).then((r) => r.revisions),
  takeRevision: (id: string, rev: number) => call<One>(p, `/${enc(id)}/revisions/${rev}`, 'POST', {}),
  inspect: (id: string, b: { keys: string[]; answers?: Answers; rules?: Partial<BlankRules> }) => call<BlankInspect>(p, `/${enc(id)}/inspect`, 'POST', b),
  sample: (id: string, b: { keys: string[]; answers?: Answers; rules?: Partial<BlankRules>; onEmpty?: OnEmpty }) => call<{ ref: BlankDocRef; name: string }>(p, `/${enc(id)}/sample`, 'POST', { ...b, show: true }),
  plan: (id: string, b: { keys: string[]; from: number; total: number; answers: Answers; rules?: Partial<BlankRules> }) => call<{ rows: BlankPlanRow[] }>(p, `/${enc(id)}/plan`, 'POST', b).then((r) => r.rows),
  make: (id: string, b: { keys: string[]; folder: BlankDocRef; answers: Answers; onEmpty: OnEmpty; from: number; total: number; rules?: Partial<BlankRules> }) => call<{ rows: BlankMadeRow[] }>(p, `/${enc(id)}/make`, 'POST', b).then((r) => r.rows),
  prompt: (b: { template?: string; wish: string }) => call<{ text: string }>(p, '/prompt', 'POST', b).then((r) => r.text),
  script: (text: string) => call<ScriptAnswer>(p, '/script', 'POST', { text }),
  tryExprs: (b: { keys: string[]; exprs: string[]; rowMark: string; mode: BlankRules['mode'] }) => call<{ tried: BlankTried[] }>(p, '/try', 'POST', b).then((r) => r.tried),
  links: (key: string) => call<{ links: Array<{ key: string; origin: BlankLinkOrigin }> }>(p, `/links?key=${enc(key)}`).then((r) => r.links),
  /** was — что человек видел: сервер запишет только разницу и не тронет правку соседа */
  setLinks: (from: string, was: string[], to: string[]) => call(p, '/links', 'PUT', { from, was, to }),
  made: () => call<{ made: BlankMadeView[] }>(p, '/made').then((r) => r.made),
  check: (ids: string[]) => call<{ checks: BlankCheck[] }>(p, '/made/check', 'POST', { ids }).then((r) => r.checks),
  update: (id: string) => call<{ ok: boolean; text: string; beside: boolean }>(p, `/made/${enc(id)}/update`, 'POST', {}),
  beside: (id: string) => call<{ row: BlankMadeRow }>(p, `/made/${enc(id)}/beside`, 'POST', {}).then((r) => r.row),
  issued: (id: string, on: boolean) => call(p, `/made/${enc(id)}/issued`, 'PUT', { on }),
  forget: (id: string) => call(p, `/made/${enc(id)}`, 'DELETE'),
});
export type BlanksApi = ReturnType<typeof blanksApi>;

/** Адрес окна редактора для шаблона */
export const templateHref = (t: Pick<BlankTemplateView, 'id' | 'projectId' | 'name' | 'format'>): string =>
  `/blank-template?root=lk-templates&path=${enc(`${t.projectId}/${t.id}/${t.name}${t.format === 'excel' ? '.xlsx' : '.docx'}`)}`;
export const refHref = (ref: BlankDocRef): string => `/blank-template?root=${enc(ref.rootId)}&path=${enc(ref.relativePath)}`;
/** 1 документ, 2 документа, 5 документов */
export const count = (n: number, one: string, few: string, many: string): string => {
  const d = n % 100;
  return `${n} ${d > 10 && d < 20 ? many : n % 10 === 1 ? one : n % 10 > 1 && n % 10 < 5 ? few : many}`;
};
export const docs = (n: number) => count(n, 'документ', 'документа', 'документов');
