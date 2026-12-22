// Ответы Помощника LK-out. Те же правила, что у Помощника LK-in: внешней нейросети
// нет, ответ — кусок статьи или данные кабинета, источник назван. Не нашлось —
// так и говорим. Модуль без React и сети: данные приходят на вход.
import { externalRequestLabel } from '@veza/core';
import { resolveCoreStatus, isDesignerTurn } from '../components/sections/DesignerRequestFlow';
import type { HvacProject, ProjectFileRecord, SelectionRequest } from '../types/hvac';
import { scopeRequestsByProject } from '../utils/requestScope';
import { HELPER_ARTICLES, type HelperArticle, type HelperPart } from './articles';

export interface HelperData {
  /** Выбранный проект; `null` — все доступные. */
  project: HvacProject | null;
  projects: HvacProject[];
  requests: SelectionRequest[];
  files: ProjectFileRecord[];
}

export interface HelperAnswer {
  text: string;
  /** Откуда ответ: статья или данные кабинета. У «не знаю» источника нет. */
  source?: string;
  articleId?: string;
  requestId?: string;
}

const SKIP = new Set(
  'где как что это про для чтобы можно нужно если когда мне меня мой моя мои моей все есть или какой какая какие так там тут уже еще надо хочу подскажи скажи покажи расскажи делать сделать'.split(' '),
);

/** Основа слова: «заявку», «заявки», «заявок» должны совпасть. Для сравнения хватает общего начала. */
function stem(word: string): string {
  return word.length <= 4 ? word : word.slice(0, Math.max(4, word.length - 2));
}

export function wordsOf(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/ё/g, 'е')
    .split(/[^a-zа-я0-9]+/)
    .filter((w) => w.length >= 2 && !SKIP.has(w));
}

function same(a: string, b: string): boolean {
  const x = stem(a);
  const y = stem(b);
  return x.length >= 4 && y.length >= 4 ? x.startsWith(y) || y.startsWith(x) : a === b;
}

function hits(question: string[], text: string): number {
  const own = wordsOf(text);
  return question.filter((q) => own.some((w) => same(q, w))).length;
}

function articleText(a: HelperArticle): string {
  return `${a.title} ${a.keywords} ${a.summary} ${a.parts.map((p) => `${p.title} ${p.lines.join(' ')}`).join(' ')}`;
}

function scoreArticle(question: string[], a: HelperArticle): number {
  return hits(question, a.title) * 4 + hits(question, a.keywords) * 3 + hits(question, articleText(a));
}

/** Статьи по строке поиска, лучшая первой. Пустая строка — все по порядку. */
export function searchArticles(query: string): HelperArticle[] {
  const words = wordsOf(query);
  if (!words.length) return query.trim() ? [] : HELPER_ARTICLES;
  return HELPER_ARTICLES.map((a) => ({ a, s: scoreArticle(words, a) }))
    .filter((x) => x.s > 0)
    .sort((x, y) => y.s - x.s)
    .map((x) => x.a);
}

const scopeName = (d: HelperData) => (d.project ? `проект «${d.project.shortName || d.project.name}»` : 'все ваши проекты');

const statusOf = (r: SelectionRequest) => externalRequestLabel(resolveCoreStatus(r));

const requestLine = (r: SelectionRequest) => `• ${r.code} · ${r.title}: ${statusOf(r)}`;

function listAnswer(title: string, list: string[], total: number, source: string): HelperAnswer {
  if (!total) return { text: `${title}: нет.`, source };
  const more = total > list.length ? `\nИ ещё ${total - list.length}.` : '';
  return { text: `${title}: ${total}.${list.length ? `\n${list.join('\n')}` : ''}${more}`, source };
}

/** Вопрос о данных кабинета. `null` — вопрос не о них. */
function dataAnswer(question: string, d: HelperData): HelperAnswer | null {
  const q = question.toLowerCase().replace(/ё/g, 'е');
  const requests = scopeRequestsByProject(d.requests, d.project?.id);

  // Номер заявки: полный код или «№418»
  const code = /[а-яa-z]{1,3}-\d{4}-\d{2,}|(?:№|#з-|заяв(?:к|ок)[а-я]*\s+)\s*0*\d+/i.exec(q)?.[0];
  if (code) {
    const full = /-\d{4}-/.test(code);
    const num = String(Number(code.match(/\d+$/)?.[0]));
    const found = d.requests.filter((r) =>
      full ? r.code.toLowerCase() === code : String(Number(r.code.match(/\d+$/)?.[0])) === num);
    if (!found.length) return { text: `Заявки ${code.trim()} среди доступных вам нет.`, source: 'Заявки кабинета' };
    return {
      text: found.map((r) => {
        const turn = isDesignerTurn(resolveCoreStatus(r)) ? 'Сейчас ход за вами.' : 'Сейчас от вас ничего не требуется.';
        return `${r.code} · ${r.title}\nСтатус: ${statusOf(r)}. Позиций: ${r.items.length}. ${turn}`;
      }).join('\n\n'),
      source: 'Заявки кабинета',
      requestId: found.length === 1 ? found[0].id : undefined,
    };
  }

  // «Как отправить заявку» — вопрос о программе, а не о данных
  if (/(^|\s)(как|зачем|почему|куда|что такое)(\s|$)/.test(q)) return null;

  if (/жд[уе]т|ход за мной|ответить|что от меня/.test(q)) {
    const mine = requests.filter((r) => isDesignerTurn(resolveCoreStatus(r)));
    return listAnswer(`Заявок, где ход за вами (${scopeName(d)})`, mine.slice(0, 10).map(requestLine), mine.length, 'Заявки кабинета');
  }
  const asksList = /скольк|список|какие|покажи|мои|статус/.test(q);
  if (!asksList) return null;
  if (/заяв(к|ок)|черновик/.test(q)) {
    const list = /черновик/.test(q) ? requests.filter((r) => resolveCoreStatus(r) === 'draft') : requests;
    return listAnswer(`${/черновик/.test(q) ? 'Черновиков' : 'Заявок'} (${scopeName(d)})`, list.slice(0, 10).map(requestLine), list.length, 'Заявки кабинета');
  }
  if (/файл|документ|чертеж/.test(q)) {
    const list = d.project ? d.files.filter((f) => f.projectId === d.project?.id) : d.files;
    return listAnswer(`Файлов (${scopeName(d)})`, list.slice(0, 10).map((f) => `• ${f.name}, ревизия ${f.currentRevision}`), list.length, 'Файлы кабинета');
  }
  if (/проект|объект/.test(q)) {
    const list = d.projects.filter((p) => !p.archived);
    return listAnswer('Проектов в работе', list.slice(0, 10).map((p) => `• ${p.shortName || p.name}, ${p.city}, ${p.stage}`), list.length, 'Проекты кабинета');
  }
  return null;
}

function partText(p: HelperPart): string {
  return `${p.title}\n${p.lines.map((l) => `• ${l}`).join('\n')}`;
}

export function answerHelper(question: string, data: HelperData): HelperAnswer {
  const fromData = dataAnswer(question, data);
  if (fromData) return fromData;

  const words = wordsOf(question);
  const best = searchArticles(question)[0];
  // Одного случайного слова мало: нужно совпадение с названием или темой статьи
  // и чтобы статья покрывала хотя бы треть вопроса
  if (best && scoreArticle(words, best) >= 3 && hits(words, articleText(best)) * 3 >= words.length) {
    const part = best.parts
      .map((p) => ({ p, s: hits(words, p.title) * 2 + hits(words, p.lines.join(' ')) }))
      .sort((a, b) => b.s - a.s)[0].p;
    return { text: partText(part), source: `Справочник · ${best.title}`, articleId: best.id };
  }
  return {
    text: 'Ответа на это в справочнике и данных кабинета нет. Спросите иначе или напишите инженеру ВЕЗА: вкладка «Проект» или «Поддержка».',
  };
}
