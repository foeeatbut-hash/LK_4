/**
 * Вкладка «Проект» прежних связей Офиса. Самих связей в программе больше нет:
 * документы с данными проекта делают «Бланки». Но вкладка собрана внутрь ленты
 * редактора, и до следующей сборки редакторов она прячется стилем.
 */
const HIDE = '[aria-label="Проект"][title="Проект"]{display:none!important}';

/** Спрятать вкладку в открытой странице редактора. Узлы ленты остаются: ими владеет редактор */
export function hideOfficeLinks(doc: Document | null | undefined): void {
  if (!doc?.head || doc.getElementById('office-links-off')) return;
  const style = doc.createElement('style');
  style.id = 'office-links-off';
  style.textContent = HIDE;
  doc.head.appendChild(style);
}
