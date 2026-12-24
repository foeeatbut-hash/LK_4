import { NetworkContext } from '../explorer/NetworkFolders';
import React from 'react';
import { ArrowRight } from 'lucide-react';
import PlaceIcon from './PlaceIcon';
import { hasDisks, listFolders } from './placesApi';
import { usePlacesStore } from '../../store/placesStore';
import { isDiskRoot, windowsFilesRequest, type WindowsFileRef } from '../../lib/windowsFiles';
import {
  childPlace, parseTypedPath, pathText, placeForRoot, placeForRef, topPlaces, volumeTitle, walkPlace,
  type Place, type PlaceCatalog,
} from './places';
import { X as T } from './explorerTheme';

/**
 * Адрес текстом: Ctrl+L, Alt+D, F4 или щелчок по пустому месту поля.
 *
 * Принимает «C:\папка», «\\сервер\ресурс\папка» и имена мест. Пока человек
 * печатает, внизу — подсказки: подпапки того, что уже набрано. Адрес файла
 * открывает его папку, новая сетевая папка сама остаётся в «Сети».
 */

/** Подсказки для набранного: подпапки родителя, у которых имя начинается с набранного хвоста. */
export async function suggestPlaces(text: string, catalog: PlaceCatalog): Promise<Place[]> {
  const normal = text.replace(/\//g, '\\');
  const cut = normal.lastIndexOf('\\');
  const prefix = (cut < 0 ? normal : normal.slice(cut + 1)).toLocaleLowerCase('ru');
  if (cut < 0) {
    // Ещё нет ни одного звена: предлагаем места верхнего уровня и диски — по имени и по букве
    if (!prefix) return [];
    const lower = (value: string) => value.toLocaleLowerCase('ru');
    const named = topPlaces(catalog).filter((place) => lower(place.name).startsWith(prefix));
    const disks = catalog.volumes.filter((volume) => lower(volume.letter || '').startsWith(prefix) || lower(volumeTitle(volume)).startsWith(prefix))
      .map((volume) => placeForRoot(volume.root.id, catalog));
    return [...named, ...disks].slice(0, 8);
  }
  const parent = parseTypedPath(normal.slice(0, cut + 1) || normal, catalog);
  if (parent.kind !== 'place') return [];
  const walked = await walkPlace(parent.place, parent.rest, catalog, (ref) => listFolders(ref));
  if (!('place' in walked) || !walked.place.ref) return [];
  const folders = await listFolders(walked.place.ref);
  return (folders ?? []).filter((folder) => folder.name.toLocaleLowerCase('ru').startsWith(prefix)).slice(0, 8).map((folder) => childPlace(walked.place, folder));
}

export default function AddressInput({ place, catalog, onOpen, onCancel }: {
  place: Place; catalog: PlaceCatalog;
  /** `select` — имя файла, который надо выделить в открытой папке */
  onOpen: (place: Place, select?: string) => void; onCancel: () => void;
}) {
  const net=React.useContext(NetworkContext);
  const [text, setText] = React.useState(pathText(place));
  const [hints, setHints] = React.useState<Place[]>([]);
  const [chosen, setChosen] = React.useState(-1);
  const [notice, setNotice] = React.useState<{ kind: 'text'; text: string } | { kind: 'missing'; name: string } | null>(null);
  const input = React.useRef<HTMLInputElement>(null);
  const version = React.useRef(0);

  React.useEffect(() => { input.current?.focus(); input.current?.select(); }, []);
  // Вместо «Рабочий стол\\Проекты» — настоящий путь: его копируют в письмо и в другие программы
  React.useEffect(() => {
    if (!place.ref || !isDiskRoot(place.ref.rootId)) return;
    let live = true;
    void windowsFilesRequest<string[]>({ action: 'copyPath', refs: [place.ref] }).then((answer) => {
      if (!live || version.current || !answer.ok || typeof answer.data?.[0] !== 'string') return;
      setText(answer.data[0]);
    });
    return () => { live = false; };
  }, []);
  // Выделение ставится в том же кадре, что и настоящий путь: иначе буква, нажатая в этот миг, дописалась бы к адресу, а не заменила его
  React.useLayoutEffect(() => { if (!version.current) input.current?.select(); }, [text]);

  const typed = (value: string) => {
    setText(value); setNotice(null); setChosen(-1);
    const mine = ++version.current;
    // Подсказки считает мост, поэтому берём только ответ на последнее набранное
    void suggestPlaces(value, catalog).then((list) => { if (mine === version.current) setHints(list); });
  };

  /** Настоящий путь («C:\\…», «\\\\сервер\\…», «%TEMP%») разбирает сервер этого компьютера: он знает и диски, и сеть, и файлы. */
  const openPath = async (typed: string): Promise<void> => {
    const answer = await windowsFilesRequest<(WindowsFileRef & { kind?: string }) | null>({ action: 'resolveAddress', text: typed });
    if ('error' in answer) { setNotice({ kind: 'text', text: answer.error.message }); return; }
    if (!answer.data) { setNotice({ kind: 'text', text: 'Такой папки не найдено. Проверьте адрес.' }); return; }
    const { kind, rootId, relativePath } = answer.data;
    let known = catalog;
    if (rootId.startsWith('net-') && !catalog.roots.some((root) => root.id === rootId)) {
      const added = await usePlacesStore.getState().connect(typed);
      if ('message' in added) { setNotice({ kind: 'text', text: added.message }); return; }
      const { roots, volumes, cloud } = usePlacesStore.getState(); known = { roots, volumes, cloud };
    }
    const parts = relativePath.split('/');
    if (kind === 'directory' || !relativePath) onOpen(placeForRef({ rootId, relativePath }, known));
    // Набрали адрес файла: открывается его папка, файл в ней выделен
    else onOpen(placeForRef({ rootId, relativePath: parts.slice(0, -1).join('/') }, known), parts.at(-1));
  };

  const [busy, setBusy] = React.useState(false);
  const submit = async (value: string) => {
    if (busy) return;
    // Ссылка из письма или браузера: file:///C:/папка, file://сервер/папка
    const plain = value.trim().replace(/^"(.*)"$/, '$1').replace(/^file:\/\/\/(?=[a-z]:)/iu, '').replace(/^file:(?=\/\/)/iu, '');
    const relative = plain.replace(/\//g, '\\');
    if (/^(?:[a-z]:|\\\\)|%[^%]+%/iu.test(relative)) {
      if (!hasDisks(catalog)) {
        if (net && relative.startsWith('\\\\')) { onCancel(); net.open(relative); return; }
        setNotice({ kind: 'text', text: 'Диски видны только в программе на своём компьютере.' }); return;
      }
      setBusy(true); setNotice(null);
      // Сетевая папка, подключённая буквой диска, открывается этим диском, а не вторым местом в «Сети»
      const mapped = relative.startsWith('\\\\') ? parseTypedPath(relative, catalog) : null;
      try { await openPath(mapped?.kind === 'place' ? [pathText(mapped.place), ...mapped.rest].join('\\') : relative); } finally { setBusy(false); }
      return;
    }
    let parsed = parseTypedPath(value, catalog);
    // Относительный адрес считается от открытой папки, сохраняя проверку подключённых корней.
    if (place.ref && relative && !relative.startsWith('\\')
      && (parsed.kind === 'empty' || (parsed.kind === 'outside' && parsed.reason === 'unknown'))) {
      parsed = parseTypedPath(`${pathText(place)}\\${relative}`, catalog);
    }
    if (parsed.kind === 'empty') { onCancel(); return; }
    if (parsed.kind === 'outside') { setNotice({ kind: 'text', text: 'Такого места нет. Введите путь, например C:\\Проекты или \\\\сервер\\папка.' }); return; }
    const walked = await walkPlace(parsed.place, parsed.rest, catalog, (ref) => listFolders(ref));
    if (!('place' in walked)) { setNotice({ kind: 'missing', name: walked.missing }); return; }
    onOpen(walked.place);
  };

  const pick = (offset: number) => {
    if (!hints.length) return;
    const next = (chosen + offset + hints.length) % hints.length;
    setChosen(next); setText(pathText(hints[next]));
  };

  return (
    <div className="relative flex h-full min-w-0 flex-1 items-center">
      <PlaceIcon kind={place.kind} name={place.name} fileRef={place.ref} size={16} className="ml-3 mr-2" />
      <input ref={input} value={text} aria-label="Адрес" spellCheck={false} autoComplete="off" role="combobox" aria-expanded={hints.length > 0}
        onChange={(e) => typed(e.target.value)}
        onBlur={(e) => { if (!e.relatedTarget || !(e.currentTarget.parentElement?.contains(e.relatedTarget as Node))) onCancel(); }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); void submit(text); }
          else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCancel(); }
          else if (e.key === 'ArrowDown') { e.preventDefault(); pick(1); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); pick(-1); }
        }}
        className={`h-full min-w-0 flex-1 bg-transparent pr-3 text-[14px] outline-none ${T.text}`} />
      <button type="button" aria-label="Перейти" title="Перейти (Enter)" onMouseDown={e=>e.preventDefault()} onClick={()=>void submit(text)}
        className={`mr-0.5 flex h-7 w-8 shrink-0 items-center justify-center rounded ${T.iconButton}`}><ArrowRight size={16}/></button>
      {(hints.length > 0 || notice) && (
        <div className={`absolute left-0 right-0 top-[calc(100%+4px)] z-30 rounded-lg py-1 text-sm shadow-md ${T.menu} ${T.text}`}>
          {hints.map((hint, index) => (
            <button key={`${hint.ref?.relativePath ?? hint.kind}-${index}`} type="button" role="option" aria-selected={index === chosen}
              onMouseDown={(e) => e.preventDefault()} onClick={() => void submit(pathText(hint))}
              className={`flex h-8 w-full items-center gap-2 px-3 text-left ${index === chosen ? T.paneSelected : T.paneHover}`}>
              <PlaceIcon kind={hint.kind} name={hint.name} fileRef={hint.ref} size={16} />
              <span className="truncate">{pathText(hint)}</span>
            </button>
          ))}
          {notice && (
            <div role="alert" className="px-3 py-2">
{notice.kind === 'missing' ? `Не удаётся найти «${notice.name}». Проверьте правильность написания и повторите попытку.` : notice.text}
            </div>
          )}
        </div>
      )}
    </div>
  );
}