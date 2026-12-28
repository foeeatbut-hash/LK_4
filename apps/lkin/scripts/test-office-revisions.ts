import assert from 'node:assert/strict';
import { claimOfficeDocument, makeRevisionRow, officeSha256 } from '../server/officeRevisions';

async function main() {
  const bytes = Buffer.from('issued office snapshot');
  const row = makeRevisionRow({ documentId: 'doc-a', fileId: 'file-a', revision: 1, status: 'ISSUED', data: bytes, sourceSha: 'source-a', userId: 'user-a' });
  bytes.fill(0);
  assert.equal(row.status, 'ISSUED');
  assert.equal(row.sha256, officeSha256(Buffer.from('issued office snapshot')));
  assert.equal(Buffer.from(row.data).toString(), 'issued office snapshot', 'saved snapshot owns a copy of the source bytes');
  assert.equal(row.createdById, 'user-a');
  assert.ok(row.createdAt instanceof Date);

  const file = { id: 'file-a', updatedAt: new Date('2026-10-12T00:00:00.000Z') };
  let claimArgs: any;
  const claimed = await claimOfficeDocument({ fileNode: { updateMany: async (args: any) => { claimArgs = args; return { count: 1 }; } } }, file);
  assert.equal(claimed, true);
  assert.deepEqual(claimArgs.where, { id: 'file-a', updatedAt: file.updatedAt, deletedAt: null });
  assert.ok(claimArgs.data.updatedAt.getTime() > file.updatedAt.getTime(), 'revision issue claims the exact file version');
  assert.equal(await claimOfficeDocument({ fileNode: { updateMany: async () => ({ count: 0 }) } }, file), false, 'stale document cannot be issued');
  console.log('Office revision snapshot and CAS checks passed');
}

void main().catch((error) => { console.error(error); process.exitCode = 1; });
