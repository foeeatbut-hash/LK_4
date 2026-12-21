// Загрузка и скачивание бинарных вложений через сервер LKOUT + проверка состояния БД.
import { apiUrl } from './http';

export interface UploadedAttachmentResult {
  fileId: string;
  storageKey: string;
  name: string;
  mime: string;
  sizeBytes: number;
  folderName?: string;
  syncedVia?: string;
}

/** Есть, только если кабинет запущен на этом компьютере и базу можно подключить из окна входа. */
export interface DbSwitchInfo {
  instance: string;
  canRemember: boolean;
  /** Сервер:порт/база текущей MySQL (без логина и пароля). */
  target?: string;
}

export interface ServerHealthInfo {
  ok: boolean;
  storage?: 'json' | 'postgres' | 'mysql' | string;
  dbConnected?: boolean;
  dbSwitch?: DbSwitchInfo;
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Не удалось прочитать файл «${file.name}».`));
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.readAsDataURL(file);
  });
}

export async function uploadAttachmentFile(
  projectId: string,
  file: File,
  opts?: { folder?: string; requestId?: string },
): Promise<UploadedAttachmentResult> {
  const dataBase64 = await readFileAsBase64(file);
  const res = await fetch(apiUrl('/api/files/upload'), {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      projectId,
      folder: opts?.folder,
      requestId: opts?.requestId,
      name: file.name,
      mime: file.type || 'application/octet-stream',
      dataBase64,
    }),
  });

  let body: (UploadedAttachmentResult & { ok?: boolean; message?: string; error?: string }) | null = null;
  try {
    body = (await res.json()) as UploadedAttachmentResult & {
      ok?: boolean;
      message?: string;
      error?: string;
    };
  } catch {
    body = null;
  }

  if (!res.ok || !body || !body.ok || !body.fileId) {
    throw new Error(
      body?.message || body?.error || `Не удалось загрузить файл «${file.name}» (${res.status}).`,
    );
  }

  return {
    fileId: body.fileId,
    storageKey: body.storageKey,
    name: body.name || file.name,
    mime: body.mime || file.type || 'application/octet-stream',
    sizeBytes: typeof body.sizeBytes === 'number' ? body.sizeBytes : file.size,
    folderName: body.folderName,
    syncedVia: body.syncedVia,
  };
}

export function getAttachmentDownloadUrl(projectId: string, fileId: string): string {
  return apiUrl(`/api/files/${encodeURIComponent(projectId)}/${encodeURIComponent(fileId)}`);
}

export async function fetchServerHealth(): Promise<ServerHealthInfo | null> {
  try {
    const res = await fetch(apiUrl('/api/health'), {
      method: 'GET',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as ServerHealthInfo;
    if (typeof data?.ok !== 'boolean') return null;
    const sw = data.dbSwitch;
    return {
      ok: data.ok,
      storage: data.storage,
      dbConnected: data.dbConnected,
      dbSwitch:
        sw && typeof sw.instance === 'string' && sw.instance
          ? { instance: sw.instance, canRemember: sw.canRemember === true, target: typeof sw.target === 'string' ? sw.target : undefined }
          : undefined,
    };
  } catch {
    return null;
  }
}
