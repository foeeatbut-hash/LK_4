/**
 * Вид квадратиков шаблона в Документе и вкладки «Шаблон».
 *
 * Квадратик — обычное поле Word; цвет говорит, откуда возьмётся значение. Цвета —
 * ступени палитры программы (src/index.css): редактор живёт в своём окне и её
 * переменных не видит, поэтому значения повторены здесь.
 */
/** Два класса подряд — вес выше, чем у прежней плашки (parameter-chip-style.ts), в каком бы порядке их ни подключили */
const CHIP = '.flux-parameter-chip.flux-parameter-chip'
const at = (...keys: string[]) => keys.map((k) => `${CHIP}[data-instr-field*='"flux:${k}']`).join(',')
const paint = (light: [string, string, string], dark: [string, string, string]) => ({
  light: `--c-bg:${light[0]};--c-line:${light[1]};--c-fg:${light[2]}`, dark: `--c-bg:${dark[0]};--c-line:${dark[1]};--c-fg:${dark[2]}`,
})
const DATA = paint(['oklch(97% 0.02 163)', 'oklch(80% 0.09 163)', 'oklch(40% 0.09 163)'], ['oklch(28% 0.05 163)', 'oklch(46% 0.1 163)', 'oklch(90% 0.05 163)'])
const PROJECT = paint(['oklch(97% 0.015 240)', 'oklch(81% 0.08 240)', 'oklch(42% 0.1 245)'], ['oklch(28% 0.05 245)', 'oklch(46% 0.09 245)', 'oklch(90% 0.05 240)'])
const DOC = paint(['oklch(96.5% 0.004 250)', 'oklch(80% 0.015 250)', 'oklch(40% 0.02 250)'], ['oklch(29% 0.015 250)', 'oklch(46% 0.02 250)', 'oklch(90% 0.01 250)'])
const ASK = paint(['oklch(97.5% 0.03 85)', 'oklch(82% 0.12 80)', 'oklch(45% 0.1 65)'], ['oklch(30% 0.05 75)', 'oklch(52% 0.1 75)', 'oklch(91% 0.07 85)'])
const FLOW = paint(['transparent', 'oklch(70% 0.02 250)', 'oklch(45% 0.02 250)'], ['transparent', 'oklch(55% 0.02 250)', 'oklch(80% 0.01 250)'])
const BAD = paint(['oklch(97% 0.015 20)', 'oklch(72% 0.15 22)', 'oklch(48% 0.17 25)'], ['oklch(29% 0.07 20)', 'oklch(55% 0.15 22)', 'oklch(90% 0.06 18)'])

const rule = (where: string, p: { light: string; dark: string }) =>
  `${where}{${p.light}}${where.split(',').map((w) => `[data-theme='dark'] ${w}`).join(',')}{${p.dark}}`

const CSS = `
${CHIP}{display:inline!important;padding:.06em .32em!important;border:1px solid var(--c-line)!important;border-radius:4px!important;background:var(--c-bg)!important;color:var(--c-fg)!important;white-space:normal!important;box-decoration-break:clone;-webkit-box-decoration-break:clone;cursor:pointer}
${CHIP}:hover{box-shadow:0 0 0 2px var(--c-line)}
${rule(CHIP, DATA)}
${rule(at('project.'), PROJECT)}
${rule(at('doc.', 'n"', 'n |'), DOC)}
${rule(at('ask('), ASK)}
${rule(at('#', '/'), FLOW)}
${at('#', '/')}{border-style:dashed!important;font-weight:400;font-style:italic}
[data-blank-tab]{display:none!important}
:root[data-lk-blank] [data-blank-tab]{display:inline-flex!important}
:root[data-lk-blank] .ribbon-tab[title="Flux"],:root[data-lk-blank] .ribbon-tab[title="Проект"]{display:none!important}
`
const put = (id: string, css: string) => {
  const el = document.getElementById(id) || document.head.appendChild(Object.assign(document.createElement('style'), { id }))
  if (el.textContent !== css) el.textContent = css
}
export const installBlankLook = (): void => put('lk-blank-look', CSS)
/** Квадратики, которым программа не нашла данных, — красные. Приходят готовые выражения */
export const showBad = (keys: string[]): void =>
  put('lk-blank-bad', keys.length ? rule(keys.map((k) => `${CHIP}[data-instr-field*="${CSS_ESCAPE(`"flux:${k}"`)}"]`).join(','), BAD) : '')
const CSS_ESCAPE = (s: string) => s.replace(/["\\]/g, '\\$&').replace(/\n/g, ' ')
export const blankMode = (on: boolean): void => { document.documentElement.toggleAttribute('data-lk-blank', on) }
