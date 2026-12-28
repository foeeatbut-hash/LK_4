/**
 * Общий поиск по проекту (Ctrl+K): теги, оборудование, файлы, проекты.
 *
 * Считается на сервере: программы держат в окне только видимую часть своих
 * списков, и найти там то, что сейчас не открыто, не из чего. Срез читается на
 * каждый запрос заново: показать запись, которой уже нет, хуже лишней доли секунды.
 */
import { readSystems } from './equipment/tree.js';

export interface SearchHit {
  kind: 'tag' | 'element' | 'file' | 'project';
  id: string;
  title: string;
  subtitle: string;
  route: string;
  score: number;
}

export interface SearchSlice {
  projectId: string;
  projects: Array<{ id: string; name: string }>;
  tags: Array<{ id: string; identifier: string; name: string; brand: string }>;
  elements: Array<{ id: string; name: string; code: string; type: string; system: string; block: string }>;
  files: Array<{ id: string; name: string; folderId: string; folder: string }>;
}

function mainName(metadata: unknown): string {
  try { return String(JSON.parse(String(metadata || '{}'))?.mainName || ''); } catch { return ''; }
}

export async function searchSlice(prisma: any, projectId: string, userId: string): Promise<SearchSlice> {
  const [projects, tags, systems, files] = await Promise.all([
    prisma.project.findMany({ select: { id: true, name: true } }),
    prisma.tag.findMany({ where: { projectId }, select: { id: true, identifier: true, brand: true, metadata: true } }),
    readSystems(prisma, projectId),
    // Личные файлы видит только их владелец
    prisma.fileNode.findMany({
      where: {
        deletedAt: null, type: { not: 'CHAT_FILE' }, folder: { projectId },
        OR: [{ scope: { not: 'PERSONAL' } }, { ownerId: userId }],
      },
      select: { id: true, name: true, folder: { select: { id: true, name: true } } },
      take: 3000,
    }),
  ]);
  const elements: SearchSlice['elements'] = [];
  for (const system of systems) {
    for (const block of system.monoblocks || []) {
      for (const part of block.components || []) {
        elements.push({
          id: part.id, name: String(part.name || ''), code: String(part.itemCode || part.name || ''),
          type: String(part.equipType || 'ПРОЧЕЕ'), system: String(system.name || ''), block: String(block.name || ''),
        });
      }
    }
  }
  return {
    projectId,
    projects: projects.map((p: any) => ({ id: p.id, name: String(p.name || '') })),
    tags: tags.map((t: any) => ({ id: t.id, identifier: String(t.identifier || ''), name: mainName(t.metadata), brand: String(t.brand || '') })),
    elements,
    files: files.map((f: any) => ({ id: f.id, name: String(f.name || ''), folderId: String(f.folder?.id || ''), folder: String(f.folder?.name || '') })),
  };
}

/** Насколько строка отвечает запросу: начало важнее середины, точное — важнее всего */
function scoreOf(text: string, q: string): number {
  const t = text.toLowerCase();
  if (!t) return 0;
  if (t === q) return 100;
  if (t.startsWith(q)) return 70;
  const at = t.indexOf(q);
  if (at < 0) return 0;
  // Совпадение после разделителя ценнее, чем внутри слова
  return /[\s._\-/]/.test(t[at - 1]) ? 45 : 25;
}

export function searchProject(slice: SearchSlice, query: string, limit = 30): SearchHit[] {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];
  const hits: SearchHit[] = [
    ...slice.tags.map((t): SearchHit => ({
      kind: 'tag', id: t.id, title: t.identifier, subtitle: [t.name, t.brand].filter(Boolean).join(' · ') || 'тег',
      route: `/registry?tag=${encodeURIComponent(t.id)}`,
      score: Math.max(scoreOf(t.identifier, q), scoreOf(t.name, q) - 10, scoreOf(t.brand, q) - 15),
    })),
    ...slice.elements.map((e): SearchHit => ({
      kind: 'element', id: e.id, title: e.code, subtitle: `${e.system} · ${e.block} · ${e.type.toLowerCase()}`,
      route: `/equipment?element=${encodeURIComponent(e.id)}`,
      score: Math.max(scoreOf(e.code, q), scoreOf(e.name, q) - 5, scoreOf(e.system, q) - 20),
    })),
    ...slice.files.map((f): SearchHit => ({
      kind: 'file', id: f.id, title: f.name, subtitle: f.folder || 'корень раздела',
      route: `/explorer?file=${encodeURIComponent(f.id)}${f.folderId ? `&folder=${encodeURIComponent(f.folderId)}` : ''}`, score: scoreOf(f.name, q),
    })),
    ...slice.projects.map((p): SearchHit => ({
      kind: 'project', id: p.id, title: p.name, subtitle: p.id === slice.projectId ? 'текущий проект' : 'проект',
      route: '/projects', score: scoreOf(p.name, q),
    })),
  ];
  return hits.filter((h) => h.score > 0)
    .sort((a, b) => b.score - a.score || a.title.localeCompare(b.title, 'ru'))
    .slice(0, limit);
}
