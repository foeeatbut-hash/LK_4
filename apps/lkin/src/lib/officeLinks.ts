/**
 * Связи редакторов Офиса с остальной программой: теги, оборудование, поля и
 * таблицы проекта, вкладка «Проект», боковые панели.
 *
 * Решение владельца 24.12.2026: Офис пока работает без связей — создаёт,
 * открывает, правит и сохраняет файлы сам по себе. Код связей не удалён: чтобы
 * вернуть их, достаточно поставить здесь true.
 */
export const OFFICE_LINKS: boolean = false;

/** Кнопки связей живут внутри ленты редактора — там они прячутся стилем */
const HIDE = '[aria-label="Проект"][title="Проект"]{display:none!important}';

/** Спрятать связи в открытой странице редактора. Узлы ленты остаются: ими владеет редактор */
export function hideOfficeLinks(doc: Document | null | undefined): void {
  if (OFFICE_LINKS || !doc?.head || doc.getElementById('office-links-off')) return;
  const style = doc.createElement('style');
  style.id = 'office-links-off';
  style.textContent = HIDE;
  doc.head.appendChild(style);
}
