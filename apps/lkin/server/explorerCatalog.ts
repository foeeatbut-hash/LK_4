/**
 * «Каталог ВЕЗА» в Проводнике: документы каталога и вложения моделей, только чтение.
 *
 * Это не папки в базе, а проекция: документы лежат файлами рядом с программой
 * (public/catalog-documents), вложения — кусками в настройках каталога
 * (server/routes/catalogAssets.ts). Копировать их в Folder/FileNode значило бы
 * вести вторую копию, которая разошлась бы с каталогом при первой же публикации.
 * Поэтому корень только читается и ничего не пишет; скопировать файл в свою
 * папку можно, это обычное чтение.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { catalogSetting } from './catalogWorkspace.js';
import { ensureCatalog, readCatalog } from './routes/catalog.js';

export interface CatalogEntry {
  section: 'docs' | 'assets';
  name: string;
  size: number;
  modifiedAt: Date;
  /** Номер вложения или полный путь документа — по нему читаются байты */
  ref: string;
  mime: string;
}

export const CATALOG_SECTIONS: Array<{ key: 'docs' | 'assets'; name: string }> = [
  { key: 'docs', name: 'Документы каталога' },
  { key: 'assets', name: 'Вложения каталога' },
];

const MIME: Record<string, string> = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };
const mimeOf = (name: string) => MIME[name.split('.').pop()?.toLowerCase() || ''] || 'application/octet-stream';

async function documents(dirs: string[]): Promise<CatalogEntry[]> {
  const out = new Map<string, CatalogEntry>();
  for (const dir of dirs) {
    let names: string[] = [];
    try { names = await fs.promises.readdir(dir); } catch { continue; }
    for (const name of names) {
      if (out.has(name.toLowerCase())) continue;
      try {
        const full = path.join(dir, name);
        const st = await fs.promises.stat(full);
        if (st.isFile()) out.set(name.toLowerCase(), { section: 'docs', name, size: st.size, modifiedAt: st.mtime, ref: full, mime: mimeOf(name) });
      } catch { /* файл исчез между чтением папки и сведениями — просто не показываем */ }
    }
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name, 'ru'));
}

/** Вложения, на которые ссылается опубликованный каталог: черновики и чужие загрузки не показываются */
async function attachments(db: any): Promise<CatalogEntry[]> {
  try {
    await ensureCatalog(db);
    const catalog = await readCatalog(db);
    const used = new Set<string>();
    for (const f of [...catalog.families, ...catalog.components] as any[]) {
      if (f.catalog?.assetId) used.add(f.catalog.assetId);
      for (const d of f.documents || []) if (d.assetId) used.add(d.assetId);
      for (const s of f.sections || []) if (s.source?.assetId) used.add(s.source.assetId);
      for (const t of f.tables || []) if (t.source?.assetId) used.add(t.source.assetId);
    }
    const rows = await db.appSetting.findMany({ where: { key: { startsWith: 'catalog_asset:' } }, take: 2001 });
    const out: CatalogEntry[] = [];
    const taken = new Set<string>();
    for (const row of rows) {
      let meta: any; try { meta = JSON.parse(row.value); } catch { continue; }
      if (!meta?.complete || !used.has(meta.id)) continue;
      let name = String(meta.filename || meta.id);
      if (taken.has(name.toLowerCase())) name = name.replace(/(\.[^.]+)?$/, ` (${String(meta.id).slice(0, 8)})$1`);
      taken.add(name.toLowerCase());
      out.push({ section: 'assets', name, size: Number(meta.size) || 0, modifiedAt: new Date(meta.createdAt || 0), ref: String(meta.id), mime: meta.mime || mimeOf(name) });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name, 'ru'));
  } catch { return []; }
}

export async function catalogEntries(db: any, section: 'docs' | 'assets', docDirs: string[]): Promise<CatalogEntry[]> {
  return section === 'docs' ? documents(docDirs) : attachments(db);
}

const CHUNK = 256 * 1024;

/** Байты документа или вложения; хеш вложения сверяется, как и в самом каталоге */
export async function catalogRead(db: any, entry: CatalogEntry): Promise<Buffer> {
  if (entry.section === 'docs') return fs.promises.readFile(entry.ref);
  const meta = await catalogSetting(db, `catalog_asset:${entry.ref}`, null);
  if (!meta?.complete) throw new Error('Вложение не найдено');
  const parts: Buffer[] = [];
  for (let i = 0; i < Math.ceil(meta.size / CHUNK); i++) {
    const part = await catalogSetting(db, `catalog_asset_chunk:${meta.id}:${i}`, null);
    if (!part) throw new Error('Вложение повреждено: не хватает блока');
    parts.push(Buffer.from(part, 'base64'));
  }
  const bytes = Buffer.concat(parts);
  if (meta.sha256 && createHash('sha256').update(bytes).digest('hex') !== meta.sha256) throw new Error('Вложение повреждено: хеш не совпал');
  return bytes;
}
