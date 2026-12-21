import fs from 'node:fs';
import path from 'node:path';
import type { LkoutStorage, PersistedSnapshot, StoredSession } from './types';
import type { MockDbState } from '../../src/api/mockDb';
import type { AuditEvent } from '../../src/types/domain';

interface StoredStateFile {
  version: 1;
  db: MockDbState;
  events: AuditEvent[];
  sessions: Record<string, StoredSession>;
}

export function createJsonStorage(dataDir: string): LkoutStorage {
  const stateFile = path.join(dataDir, 'state.json');
  const backupFile = `${stateFile}.bak`;
  let lastBackupAt = 0;
  let saveQueue: Promise<void> = Promise.resolve();

  return {
    kind: 'json',
    async init() {
      fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    },
    async load(): Promise<PersistedSnapshot | null> {
      if (!fs.existsSync(stateFile)) return null;
      let stored: StoredStateFile;
      try {
        stored = JSON.parse(fs.readFileSync(stateFile, 'utf8')) as StoredStateFile;
      } catch (err) {
        // Файл повреждён (обрыв диска, ручная правка): пробуем последнюю хорошую копию вместо падения без данных.
        if (!fs.existsSync(backupFile)) throw err;
        console.error('state.json не читается, восстановление из state.json.bak');
        stored = JSON.parse(fs.readFileSync(backupFile, 'utf8')) as StoredStateFile;
      }
      return {
        db: { ...stored.db, currentUserId: null },
        events: stored.events ?? [],
        sessions: stored.sessions ?? {},
      };
    },
    async save(snapshot: PersistedSnapshot): Promise<void> {
      const run = async (): Promise<void> => {
        const payload: StoredStateFile = {
          version: 1,
          db: { ...snapshot.db, currentUserId: null },
          events: snapshot.events,
          sessions: snapshot.sessions,
        };
        const tmp = `${stateFile}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}`;
        try {
          // В файле хеши паролей и сессии — читать его должен только сервер.
          await fs.promises.writeFile(tmp, JSON.stringify(payload), { encoding: 'utf8', mode: 0o600 });
          // Копия предыдущего состояния — не чаще раза в пять минут, чтобы не удваивать запись на диск.
          if (Date.now() - lastBackupAt > 5 * 60_000) {
            let stateExists = false;
            try {
              await fs.promises.access(stateFile);
              stateExists = true;
            } catch {
              stateExists = false;
            }
            if (stateExists) {
              await fs.promises.copyFile(stateFile, backupFile);
              lastBackupAt = Date.now();
            }
          }
          await fs.promises.rename(tmp, stateFile);
        } catch (err) {
          await fs.promises.rm(tmp, { force: true }).catch(() => {});
          throw err;
        }
      };
      const next = saveQueue.then(run, run);
      saveQueue = next.catch(() => {});
      return next;
    },
    async close() {
      await saveQueue;
    },
  };
}
