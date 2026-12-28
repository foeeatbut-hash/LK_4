/** Разметка окна «Оборудования»: дальше её наполняет engine.js */
export const MARKUP = `<header class="app">
  <b class="logo">Оборудование</b><span class="cnt" id="cnt"></span>
  <span class="sp"></span>
  <button class="b" id="st" data-a="recheck" data-v="" hidden></button>
  <button class="b" id="dq" data-a="chk" title="Строки спецификации, которые нужно сверить" hidden></button>
  <button class="b" id="off" title="Правки сохранятся сами, когда вернётся связь" hidden disabled>Нет связи с базой</button>
  <button class="b sq" id="undo" data-a="undo" aria-label="Отменить" disabled><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.500a5.500 5.500 0 0 1 0 11H11"/></svg></button>
  <button class="b" data-a="pickgo"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 7v14M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z"/></svg>Каталог</button>
  <button class="b p" data-a="load"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2M7 8h8M7 12h10M7 16h6"/></svg>Загрузить файлы</button>
  <button class="b sq" data-a="settings" aria-label="Настройки оборудования" title="Настройки оборудования"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 7h-9M14 17H5"/><circle cx="17" cy="17" r="3"/><circle cx="7" cy="7" r="3"/></svg></button>
  <details class="menu"><summary class="b sq" aria-label="Ещё"><svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><circle cx="3" cy="8" r="1.4"/><circle cx="8" cy="8" r="1.4"/><circle cx="13" cy="8" r="1.4"/></svg></summary><div><button data-a="reset">Очистить проект</button></div></details>
</header>
<div class="body">
  <nav id="cats" aria-label="Категории оборудования" hidden></nav>
  <div id="side" hidden>
    <div class="sh"><b id="ct"></b><button class="ib" data-a="go" data-v="sum" id="sumb" title="Сводная таблица: все установки списком"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 5h.01M3 12h.01M3 19h.01M8 5h13M8 12h13M8 19h13"/></svg><span>Таблица</span></button></div>
    <div class="sf"><div class="sg"><button data-a="tv" data-v="comp" aria-pressed="true">по составу</button><button data-a="tv" data-v="kind" aria-pressed="false">по типу</button></div><input id="q" type="search" placeholder="Найти: тег, марка" title="Можно и с условием: вентиляторы расход > 30000" aria-label="Поиск" autocomplete="off"></div>
    <div id="tl" tabindex="0" role="tree" aria-label="Дерево оборудования"><div id="tb"></div><p id="tn" class="none" hidden>Ничего не нашлось</p></div>
    <div id="rz" role="separator" aria-orientation="vertical" title="Потяните, чтобы изменить ширину. Двойной щелчок вернёт обычную"></div>
  </div>
  <div class="mid"><button class="b back" data-a="tlist">← К списку</button><div id="bar" hidden></div><main id="main"><p class="none">Загружаю…</p></main><div id="sb" role="toolbar" aria-label="Выбранное" hidden></div><aside id="panel" aria-label="Карточка" hidden></aside></div>
</div>
<div id="pop" role="dialog" aria-label="Отбор" hidden></div>
<div id="toast" role="status" hidden></div>
<div class="over" aria-hidden="true"><b>Отпустите файлы</b></div>
<div id="veil" hidden></div><dialog id="modal"></dialog>
<input id="file" type="file" accept=".xml,.XML,.xlsx,.XLSX" multiple hidden>`;
