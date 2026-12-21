/**
 * «Тегирование» через HTTP: схемы, публикация, стенд, исключения, счётчики,
 * миграция с решениями, откат, перенос, права. Нужен поднятый сервер.
 *
 *   FLUX_API=http://localhost:3101 FLUX_USER=… FLUX_PASS=… npx tsx scripts/test-tagging-live.ts
 * Если логина нет, а база пуста, набор сам создаёт владельца (FLUX_SETUP_CODE).
 */
const API = process.env.FLUX_API || 'http://localhost:3000';
let failed = 0;
const check = (name: string, cond: boolean, got?: unknown) => {
  if (cond) return;
  failed++;
  console.error(`  ✗ ${name}${got === undefined ? '' : ` — получили ${JSON.stringify(got).slice(0, 300)}`}`);
};
let token = '';
async function call(method: string, path: string, body?: unknown): Promise<{ status: number; data: any }> {
  const r = await fetch(`${API}${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text();
  let data: any = null;
  try { data = JSON.parse(t); } catch { data = t; }
  return { status: r.status, data };
}

async function login(): Promise<void> {
  const symbol = process.env.FLUX_USER || 'owner-test', password = process.env.FLUX_PASS || 'owner-test-password-1';
  let r = await call('POST', '/api/login', { symbol, password });
  if (!r.data?.token && process.env.FLUX_SETUP_CODE) {
    await call('POST', '/api/owner/setup', { code: process.env.FLUX_SETUP_CODE, symbol, name: 'Владелец', password });
    r = await call('POST', '/api/login', { symbol, password });
  }
  token = r.data?.token || '';
  if (!token) { console.error('нет входа', r.status, r.data); process.exit(2); }
}

async function main() {
  await login();
  const projects = (await call('GET', '/api/projects')).data;
  const demo = (Array.isArray(projects) ? projects : projects.projects || []).find((p: any) => p.code === 'PDH2');
  check('демо-проект PDH2 заведён при запуске', !!demo, projects);
  const P = `/api/projects/${demo.id}/tagging`;

  const ov = (await call('GET', `${P}/overview`)).data;
  check('обзор: контракт и 12 схем', ov.contract === 'tagging.contract/1' && ov.schemes.length >= 12, ov.contract);
  check('обзор: привязки и справочники', ov.bindings.length >= 12 && ov.dictionaries.length >= 10);
  const mech = ov.schemes.find((s: any) => s.code === 'mech_equipment');
  const v10 = mech.versions.find((v: any) => v.version === '1.0.0');
  const draft = mech.versions.find((v: any) => v.status === 'draft');
  check('у схемы есть опубликованная 1.0.0 и черновик 1.1.0', v10?.status === 'published' && !!draft);

  console.log('Версии и публикация');
  const full = (await call('GET', `${P}/schemes/${mech.id}`)).data;
  const dv = full.versions.find((v: any) => v.id === draft.id);
  const noLog = await call('POST', `${P}/schemes/${mech.id}/versions/${draft.id}/publish`, { version: '1.1.0' });
  check('публикация без списка изменений отклонена', noLog.status === 422, noLog);
  const badVer = await call('POST', `${P}/schemes/${mech.id}/versions/${draft.id}/publish`, { version: '1.0.0', changelog: 'x' });
  check('публикация версии не выше последней отклонена', badVer.status === 422, badVer);
  const edit = JSON.parse(JSON.stringify(dv.definition));
  edit.segments = edit.segments.concat([{ key: 'zone', label: 'Зона', kind: 'text', optional: true, sep: '-', pattern: '[A-Z]{2}' }]);
  const put = await call('PUT', `${P}/schemes/${mech.id}/versions/${draft.id}`, { def: edit, rev: dv.rev, version: '1.1.0' });
  check('черновик сохранён с проверкой', put.status === 200 && Array.isArray(put.data.issues), put);
  const stale = await call('PUT', `${P}/schemes/${mech.id}/versions/${draft.id}`, { def: edit, rev: dv.rev });
  check('сохранение по устаревшей версии записи — 409', stale.status === 409, stale);

  console.log('Стенд и номера');
  const items0 = (await call('GET', `${P}/items`)).data;
  check('стенд заполнен примерами процедуры', items0.total >= 50, items0.total);
  const gen = await call('POST', `${P}/generate`, { objectType: 'mech', attrs: {}, values: { eq: 'P', wbs: '777' }, count: 3 });
  check('выдача трёх номеров подряд', gen.data.tags?.map((t: any) => t.tag).join() === 'P-77701,P-77702,P-77703', gen.data);
  const gen2 = await call('POST', `${P}/generate`, { objectType: 'mech', attrs: {}, values: { eq: 'P', wbs: '777' }, count: 1 });
  check('счётчик не возвращает выданное', gen2.data.tags?.[0]?.tag === 'P-77704', gen2.data);
  const par = await Promise.all([1, 2, 3, 4, 5].map(() => call('POST', `${P}/generate`, { objectType: 'mech', attrs: {}, values: { eq: 'C', wbs: '888' }, count: 1, persist: true })));
  const tags = par.map((r) => r.data?.tags?.[0]?.tag).sort();
  check('параллельные выдачи не дают одинаковых номеров', new Set(tags).size === 5, tags);
  const none = await call('POST', `${P}/generate`, { objectType: 'zzz', attrs: {}, values: {} });
  check('нет схемы для типа — 422', none.status === 422);

  console.log('Исключения');
  const first = (await call('GET', `${P}/items?q=P-21301A`)).data.items[0];
  const noReason = await call('POST', `${P}/items/${first.id}/override`, { mode: 'tag', tag: 'P-21301A-X' });
  check('исключение без причины отклонено', noReason.status === 422);
  const okOv = await call('POST', `${P}/items/${first.id}/override`, { mode: 'tag', tag: 'LEGACY-PUMP-1', reason: 'Совпадает с документом заказчика', scope: 'locked' });
  check('исключение записано', okOv.status === 200 && okOv.data.tag === 'LEGACY-PUMP-1', okOv);
  const hist = (await call('GET', `${P}/items/${first.id}/history`)).data;
  check('история фиксирует исключение', hist.history[0]?.kind === 'override');
  const rm = await call('DELETE', `${P}/items/${first.id}/override`);
  check('исключение снято, тег вернулся', rm.data.tag === 'P-21301A', rm.data);

  console.log('Миграция');
  const pubv = await call('POST', `${P}/schemes/${mech.id}/versions/${draft.id}/publish`, { version: '1.1.0', changelog: 'Добавлена необязательная зона' });
  check('публикация 1.1.0', pubv.status === 200, pubv);
  const mg = await call('POST', `${P}/migrations`, { fromVersionId: v10.id, toVersionId: draft.id, source: 'sandbox' });
  check('план рассчитан', mg.status === 200 && mg.data.summary.total > 0 && mg.data.ready === true, mg.data?.summary);
  const apply = await call('POST', `${P}/migrations/${mg.data.id}/apply`);
  check('применение миграции', apply.status === 200, apply);
  const after = (await call('GET', `${P}/items?q=P-21301A`)).data.items[0];
  check('версия схемы позиции обновлена', after.schemeVersion === '1.1.0', after.schemeVersion);
  const apply2 = await call('POST', `${P}/migrations/${mg.data.id}/apply`);
  check('повторное применение отклонено', apply2.status === 409);
  const rb = await call('POST', `${P}/migrations/${mg.data.id}/rollback`);
  check('откат миграции', rb.status === 200 && rb.data.restored > 0, rb);
  const regSum = (await call('GET', `${P}/registry/summary`)).data;
  check('чтение настоящих тегов доступно', typeof regSum.total === 'number' && regSum.applyEnabled === false, regSum);
  const ap = await call('POST', `${P}/migrations/${mg.data.id}/apply-registry`);
  check('применение к настоящим тегам выключено флагом', ap.status === 403, ap);

  console.log('Пакеты и перенос');
  const pkg = (await call('GET', `${P}/packages/export`)).data;
  check('пакет выгружен с отпечатком', pkg.format === 'lk.tagging.package/1' && pkg.schemes.length >= 12 && !!pkg.checksum);
  const pv = await call('POST', `${P}/packages/preview`, { package: pkg });
  check('предпросмотр: всё совпадает с проектом', pv.data.plan.schemes.every((s: any) => s.action === 'same'), pv.data.plan?.schemes?.map((s: any) => s.action));
  const badPkg = await call('POST', `${P}/packages/preview`, { package: { format: 'x' } });
  check('чужой формат отклонён', badPkg.status === 422);
  const pr = await call('POST', '/api/projects', { name: 'Приёмник правил', code: 'RCV' });
  const rid = pr.data?.id || pr.data?.project?.id;
  if (rid) {
    const R = `/api/projects/${rid}/tagging`;
    const imp = await call('POST', `${R}/packages/import`, { package: pkg });
    check('импорт пакета в другой проект', imp.status === 200 && imp.data.schemes >= 12, imp);
    const ov2 = (await call('GET', `${R}/overview`)).data;
    check('в приёмнике появились схемы-черновики', ov2.schemes.filter((s: any) => s.projectId === rid).length >= 12);
    const tr = await call('POST', `${R}/transfer/preview`, { sourceProjectId: demo.id });
    check('предпросмотр переноса считает разность', tr.status === 200 && tr.data.plan.schemes.length >= 12, tr.status);
  } else check('проект-приёмник создан', false, pr);

  console.log(failed ? `\nПРОВАЛ: ${failed}` : '\nВсе проверки пройдены');
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
