// Вложения в браузере: чтение файла, маленькое превью картинки, скачивание.
import { fetchChatFile } from '../../api';
import { formatBytes } from '../../utils/chatView';

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_MESSAGE_BYTES = 15 * 1024 * 1024;
export const MAX_TOTAL_BYTES = MAX_MESSAGE_BYTES;
export const MAX_FILES = 5;
const PREVIEW_SIDE = 320;
const PREVIEW_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

export interface PreparedFile {
  id: string;
  name: string;
  mime: string;
  size: number;
  sizeLabel: string;
  dataBase64: string;
  /** Превью картинки (data URL) — для ленты, пока полный файл не открыт. */
  preview?: string;
}

export class FileProblem extends Error {}

function readAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new FileProblem('Не удалось прочитать файл.'));
    r.readAsDataURL(file);
  });
}

async function makePreview(file: File): Promise<string | undefined> {
  if (!PREVIEW_TYPES.has(file.type) || typeof createImageBitmap !== 'function') return undefined;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, PREVIEW_SIDE / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;
    ctx.drawImage(bmp, 0, 0, w, h);
    bmp.close?.();
    const url = canvas.toDataURL('image/jpeg', 0.72);
    return url.length <= 60_000 ? url : canvas.toDataURL('image/jpeg', 0.5);
  } catch {
    return undefined;
  }
}

/** Проверяет и читает файл. Бросает FileProblem с понятным текстом. */
export async function prepareFile(file: File, already: PreparedFile[]): Promise<PreparedFile> {
  if (already.length >= MAX_FILES) throw new FileProblem(`Не больше ${MAX_FILES} файлов в сообщении.`);
  if (file.size === 0) throw new FileProblem(`Файл «${file.name || 'без имени'}» пустой.`);
  if (file.size > MAX_FILE_BYTES) throw new FileProblem(`Файл «${file.name}» больше 10 МБ.`);
  const total = already.reduce((s, f) => s + f.size, 0) + file.size;
  if (total > MAX_MESSAGE_BYTES) throw new FileProblem('Вложения одного сообщения больше 15 МБ.');
  const url = await readAsDataUrl(file);
  const comma = url.indexOf(',');
  const preview = await makePreview(file);
  const name = file.name || (file.type.startsWith('image/') ? `Снимок экрана.${file.type.split('/')[1] ?? 'png'}` : 'файл');
  return {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    name,
    mime: file.type || 'application/octet-stream',
    size: file.size,
    sizeLabel: formatBytes(file.size),
    dataBase64: url.slice(comma + 1),
    preview,
  };
}

function toBlob(base64: string, mime: string): Blob {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

/** Полный файл вложения: ссылка на скачанное содержимое. Освобождать revokeObjectURL. */
export async function loadAttachmentBlob(
  fileId: string,
  opts?: { storage?: 'lkin' | 'local'; projectId?: string; name?: string; mime?: string },
): Promise<{ url: string; name: string; mime: string }> {
  if (opts?.storage === 'lkin' && opts.projectId) {
    const res = await fetch(`/api/files/${encodeURIComponent(opts.projectId)}/${encodeURIComponent(fileId)}`, {
      credentials: 'include',
    });
    if (!res.ok) throw new FileProblem('Не удалось загрузить файл из хранилища проекта.');
    const blob = await res.blob();
    return {
      url: URL.createObjectURL(blob),
      name: opts.name || fileId,
      mime: opts.mime || blob.type || 'application/octet-stream',
    };
  }
  const f = await fetchChatFile(fileId);
  return { url: URL.createObjectURL(toBlob(f.dataBase64, f.mime)), name: f.name, mime: f.mime };
}

export async function downloadAttachment(
  fileId: string,
  opts?: { storage?: 'lkin' | 'local'; projectId?: string; name?: string; mime?: string },
): Promise<void> {
  const f = await loadAttachmentBlob(fileId, opts);
  const a = document.createElement('a');
  a.href = f.url;
  a.download = f.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(f.url), 10_000);
}
