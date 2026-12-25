// ── Теги ведомости: найти или завести ────────────────────────────────────────
// Приведение написаний к одному виду и разбор «что делать с каждым тегом» до
// записи. Молча тег не создаётся и не перевешивается: решение принимает человек.

import {
  DEFAULT_TAG_POLICY, autoFixTag, identityKeyOf, similarityKeyOf, validateTag, type TagPolicy,
} from '../equipment/tagPolicy.js';

export interface TagCandidate { id: string; identifier: string; why: string }

export interface TagLink {
  /** blockKey позиции, к которой относится тег */
  blockKey: string;
  /** Код так, как он написан в бланке */
  identifier: string;
  /**
   * Что предлагается сделать; инженер может поменять в предпросмотре.
   *
   * `ambiguous` — не отказ, а честное «выберите»: в проекте есть несколько
   * записей, которые после приведения написаний неотличимы. Раньше в этом
   * месте молча брался первый, и предложение выглядело как единственное
   * точное совпадение.
   */
  action: 'link' | 'create' | 'skip' | 'ambiguous' | 'invalid';
  /** Почему запись невозможна — для состояния «Кириллица запрещена» */
  problem?: string;
  /** Предложенное исправление написания; применяет его человек, не программа */
  fix?: string;
  /** Точное совпадение в проекте */
  existingTagId?: string;
  /** Тег занят другим изделием — «один тег — одно изделие» */
  takenBy?: string;
  /** Чем занят: «Чужой бак · установка У1» — для предупреждения в плане */
  takenByWhere?: string;
  /** Похожие теги проекта: другой регистр, латиница/кириллица, дефисы */
  candidates?: TagCandidate[];
  /**
   * Написание исправлено сразу: опечатка раскладки («3700-B01-СС-001A» с
   * кириллическими «С»). Так решил владелец — такие теги читать и заводить, а
   * не отбрасывать. `from` — как было в файле: предпросмотр показывает его и
   * даёт вернуть, если «опечатка» была намеренной.
   */
  corrected?: { from: string; what: string; keepValid: boolean };
}

/**
 * Написание к сравнимому виду — ТОЛЬКО для подсказки «похоже на…».
 *
 * Раньше эта же функция решала, один ли это тег, и потому подменяла
 * кириллические буквы латинскими. Из-за этого запрет кириллицы был невыполним:
 * «В» становилась «B» раньше любой проверки. Теперь идентичность считает
 * `equipment/tagPolicy.ts` и алфавит не трогает, а здесь остаётся похожесть.
 */
const LOOKALIKE: Record<string, string> = {
  а: 'a', в: 'b', с: 'c', е: 'e', н: 'h', к: 'k', м: 'm', о: 'o', р: 'p', т: 't', х: 'x', у: 'y',
};
export function normalizeTag(raw: string): string {
  const s = String(raw ?? '').toLowerCase()
    .replace(/[\s ‐-―]/g, m => (/\s| /.test(m) ? '' : '-'))
    .replace(/[_.]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return [...s].map(ch => LOOKALIKE[ch] ?? ch).join('');
}

export interface ExistingTag { id: string; identifier: string; componentIds?: string[] }

/** Похожесть без учёта разделителей вовсе: «3700C01BL001E» */
const bare = (s: string) => similarityKeyOf(s);

/**
 * Что делать с каждым тегом бланка. Ничего не пишет — только раскладывает
 * решения, которые инженер увидит в предпросмотре.
 */
export function planTagLinks(
  blocks: { key: string; tags?: string[] }[],
  existing: ExistingTag[],
  policy: TagPolicy = DEFAULT_TAG_POLICY,
): TagLink[] {
  // Собираем ВСЕХ, кто сходится после приведения, а не первого. «AB-01» и
  // «AB_01» дают один нормализованный вид, и выбирать между ними за инженера
  // нельзя: это могут быть разные позиции с разными изделиями
  const byNorm = new Map<string, ExistingTag[]>();
  const byBare = new Map<string, ExistingTag[]>();
  for (const t of existing) {
    const n = identityKeyOf(t.identifier);
    (byNorm.get(n) ?? byNorm.set(n, []).get(n)!).push(t);
    const b = bare(t.identifier);
    (byBare.get(b) ?? byBare.set(b, []).get(b)!).push(t);
  }

  const out: TagLink[] = [];
  const seen = new Set<string>();
  for (const blk of blocks) {
    for (const raw of blk.tags || []) {
      const written = String(raw || '').trim();
      if (!written) continue;
      const fix = autoFixTag(written, policy);
      const identifier = fix ? fix.identifier : written;
      const key = `${blk.key}‖${identifier}`;
      if (seen.has(key)) continue;
      seen.add(key);
      // «Оставить как в файле» возможно, только если так писать разрешено:
      // при запрещённой кириллице запись всё равно отказала бы
      const corrected = fix
        ? { corrected: { from: fix.from, what: fix.what, keepValid: validateTag(fix.from, policy).ok } }
        : {};

      /**
       * Сначала проверка правил проекта, и только потом поиск совпадений.
       * Запрещённое написание не ищется в реестре вовсе: найденное «похожее»
       * выглядело бы как разрешение записать то, что записывать нельзя.
       */
      const check = validateTag(identifier, policy);
      if (!check.ok) {
        out.push({
          blockKey: blk.key, identifier, action: 'invalid',
          problem: check.problem, ...(check.fix ? { fix: check.fix } : {}), ...corrected,
        });
        continue;
      }

      const hits = byNorm.get(identityKeyOf(identifier)) || [];

      // Точное совпадение, буква в букву, — единственный случай, когда решать
      // за инженера можно: это тот же самый тег
      const exact = hits.filter(t => t.identifier === identifier);
      if (exact.length === 1) {
        const takenBy = (exact[0].componentIds || [])[0];
        out.push({ blockKey: blk.key, identifier, action: 'link', existingTagId: exact[0].id, takenBy, ...corrected });
        continue;
      }

      if (hits.length === 1) {
        const takenBy = (hits[0].componentIds || [])[0];
        out.push({ blockKey: blk.key, identifier, action: 'link', existingTagId: hits[0].id, takenBy, ...corrected });
        continue;
      }
      if (hits.length > 1) {
        out.push({
          blockKey: blk.key, identifier, action: 'ambiguous', ...corrected,
          candidates: hits.slice(0, 5).map(t => ({
            id: t.id, identifier: t.identifier,
            why: 'после приведения написаний совпадает с этим тегом',
          })),
        });
        continue;
      }

      // Похожие: те же знаки без разделителей — обычно опечатка в дефисах
      const near = (byBare.get(bare(identifier)) || []).slice(0, 5)
        .map(t => ({ id: t.id, identifier: t.identifier, why: 'то же обозначение, другие разделители' }));
      if (near.length > 1) {
        out.push({ blockKey: blk.key, identifier, action: 'ambiguous', candidates: near, ...corrected });
        continue;
      }
      out.push({
        blockKey: blk.key, identifier,
        action: near.length ? 'link' : 'create',
        ...(near.length ? { existingTagId: near[0].id, candidates: near } : {}),
        ...corrected,
      });
    }
  }
  return out;
}
