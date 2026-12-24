import type { Project } from '../../services/dataService';

const byName = (a: Project, b: Project) => a.name.localeCompare(b.name, 'ru', { numeric: true });
const isArchived = (p: Project) => p.status === 'ARCHIVED';

/** Все слова запроса есть в названии, коде, заказчике или описании */
export function matchesProject(p: Project, query: string): boolean {
  const text = [p.name, p.code, p.customer, p.description].join(' ').toLowerCase();
  return query.toLowerCase().split(/\s+/).every((word) => text.includes(word));
}

/** Список выбора: недавние первыми, дальше по названию. Архив — только когда его ищут, и последним */
export function orderProjects(projects: Project[], query: string, recent: string[]): Project[] {
  const place = (p: Project) => { const i = recent.indexOf(p.id); return i < 0 ? recent.length : i; };
  return projects.filter((p) => (query.trim() ? matchesProject(p, query) : !isArchived(p)))
    .sort((a, b) => Number(isArchived(a)) - Number(isArchived(b)) || place(a) - place(b) || byName(a, b));
}

/** Список программы «Проекты»: рабочие и отдельно архив, по названию */
export function splitProjects(projects: Project[], query: string): { active: Project[]; archived: Project[] } {
  const found = projects.filter((p) => matchesProject(p, query)).sort(byName);
  return { active: found.filter((p) => !isArchived(p)), archived: found.filter(isArchived) };
}
