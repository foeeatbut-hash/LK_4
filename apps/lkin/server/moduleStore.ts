/**
 * Чтение подписанных выпусков модулей и отзывов из общей базы.
 *
 * Магазина и публикации модулей в LKIN нет: новые выпуски сюда не пишутся.
 * Модуль остался ради разбора сведений о выпуске в замечаниях и журнале
 * программ (server/feedback, server/moduleJournal.ts) — у встроенных программ
 * выпуска нет, и проверки просто ничего не находят.
 */
import crypto from 'node:crypto';
import { joinChunks, splitChunks } from '../modules/trust/bundle.js';
import { readCertificates, readRevocations, type RevokedSet } from '../modules/trust/verify.js';
import type { CertificateClaim } from '../modules/trust/claims.js';

/** Корень доверия подписанных выпусков модулей (Ed25519, открытый ключ в hex). */
export const MODULE_ROOT_KEY_HEX = 'e5cd6c3bbe5da04c7dea62ccf12e524b2c7854ed240f424c30555dbc58c9518b';

export const signatureHash = (signature: string) => crypto.createHash('sha256').update(signature).digest('hex');

/** Куски в порядке; пропуск или пустой кусок — ошибка: собирать пакет из дыр нельзя */
export async function readBlob(db: any, blobId: string, expected: number): Promise<Uint8Array[]> {
  const rows = await db.moduleChunk.findMany({ where: { blobId }, orderBy: { idx: 'asc' }, select: { idx: true, data: true } });
  if (rows.length !== expected) throw new Error('В базе неполный пакет модуля');
  return rows.map((r: any, i: number) => {
    if (r.idx !== i || !r.data?.length) throw new Error('В базе пропущен кусок пакета модуля');
    return new Uint8Array(Buffer.from(r.data));
  });
}

export async function readBundle(db: any, blobId: string, expected: number): Promise<Uint8Array> {
  return joinChunks(await readBlob(db, blobId, expected));
}

/** Куски кладутся до строки запроса: строка без пакета не должна попасть в очередь */
export async function writeBlob(db: any, blobId: string, bytes: Uint8Array): Promise<number> {
  const chunks = splitChunks(bytes);
  await db.moduleChunk.deleteMany({ where: { blobId } });
  for (let idx = 0; idx < chunks.length; idx++) await db.moduleChunk.create({ data: { blobId, idx, data: Buffer.from(chunks[idx]) } });
  return chunks.length;
}

export interface ModuleTrust { revoked: RevokedSet; certificates: Map<string, CertificateClaim> }

/** Действующие сертификаты и отзывы — только записи с подписью владельца */
export async function loadTrust(db: any, rootHex: string): Promise<ModuleTrust> {
  const revocations = await db.moduleRevocation.findMany({ select: { signature: true } });
  const revoked = readRevocations(revocations.map((r: any) => r.signature), rootHex);
  const certs = await db.moduleCertificate.findMany({ select: { signature: true } });
  return { revoked, certificates: readCertificates(certs.map((r: any) => r.signature), rootHex, revoked) };
}
