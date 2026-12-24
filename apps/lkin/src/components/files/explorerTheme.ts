/**
 * Палитра и меры Проводника — одним местом.
 *
 * Проводник не следует палитре Flux: решение владельца «вид точно такой же»,
 * как в Windows 11 (docs/explorer-windows11.md, раздел «Как выглядит —
 * эталон»). Тёмные значения сняты с эталона пикселями; светлые — палитра
 * светлого Проводника Windows 11 (Mica Alt), снимка владельца для неё нет.
 *
 * Классы записаны целыми строками: Tailwind находит их по тексту, а собранные
 * из кусков (`bg-[${hex}]`) не увидел бы.
 */

/** Меры в точках — по эталону; проверка измеряет их у готовой разметки */
export const SIZE = {
  titleBar: 38,
  addressRow: 48,
  addressStep: 48,
  addressField: 32,
  navWidth: 287,
  navItem: 32,
  tabHeight: 32,
} as const;

/** Системный шрифт Windows: на других системах уступает тому, что есть */
export const FONT_STACK = '"Segoe UI Variable Text", "Segoe UI Variable", "Segoe UI", system-ui, sans-serif';

export const X = {
  /** Полоса вкладок, она же заголовок окна */
  strip: 'bg-[#e7ebef] dark:bg-[#202020]',
  /** Активная вкладка и строка адреса: один цвет, чтобы вкладка «росла» из строки */
  surface: 'bg-[#f7f9fb] dark:bg-[#2c2c2c]',
  /** Поле адреса и поле поиска */
  field: 'bg-white dark:bg-[#383838]',
  fieldBorder: 'border border-[#dedfe2] border-b-[#c4c6cb] dark:border-[#454545] dark:border-b-[#606060] focus-within:border-b-[#0067c0] focus-within:shadow-[inset_0_-1px_#0067c0] dark:focus-within:border-b-[#4cc2ff] dark:focus-within:shadow-[inset_0_-1px_#4cc2ff]',
  /** Панель навигации и содержимое */
  pane: 'bg-white dark:bg-[#191919]',
  paneSelected: 'bg-[#e9edf2] dark:bg-[#36383b]',
  paneHover: 'hover:bg-[#f2f4f7] dark:hover:bg-[#2d2d2d] active:bg-sky-100 dark:active:bg-sky-900/50',
  /** Файл в списке: голубая плашка светлой темы и серая тёмной, без сетки — как в Windows 11 */
  item: 'hover:bg-[#e5f3ff] aria-selected:bg-[#cce8ff] data-[over]:bg-[#cce8ff] data-[focused]:aria-selected:shadow-[inset_0_0_0_1px_#99d1ff] dark:hover:bg-[#333333] dark:aria-selected:bg-[#4d4d4d] dark:data-[over]:bg-[#4d4d4d] dark:data-[focused]:aria-selected:shadow-[inset_0_0_0_1px_#6e6e6e]',
  columnHover: 'hover:bg-[#e5f3ff] dark:hover:bg-[#333333]',
  groupLine: 'bg-[#e0e0e0] dark:bg-[#383838]',
  line: 'border-[#dedfe2] dark:border-[#3a3a3a]',
  text: 'text-[#1b1b1b] dark:text-white',
  muted: 'text-[#5d5d5d] dark:text-[#c5c5c5]',
  faint: 'text-[#8a8a8a] dark:text-[#8c8c8c]',
  /** Кнопка в строке адреса: прямоугольник 48×48 без заливки, при наведении — светлая плашка */
  iconButton: 'hover:bg-black/[0.052] active:bg-black/[0.08] dark:hover:bg-white/[0.07] dark:active:bg-white/[0.11]',
  menu: 'bg-white dark:bg-[#2c2c2c] border border-[#e0e0e0] dark:border-[#3f3f3f]',
} as const;