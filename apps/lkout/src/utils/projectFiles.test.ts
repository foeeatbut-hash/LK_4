import assert from 'node:assert/strict';
import {
  addFileRevision,
  filterProjectFiles,
  PROJECT_DISK_FOLDERS,
  routeFolderForSource,
  toRequestAttachmentFromDisk,
} from './projectFiles.ts';

assert.equal(PROJECT_DISK_FOLDERS.length, 6);
assert.equal(routeFolderForSource('hovs'), '04_hovs_specs');
assert.equal(routeFolderForSource('chat'), '06_chat_attachments');
assert.equal(routeFolderForSource('request'), '05_requests_kp');

let disk = addFileRevision([], {
  id: 'f-1',
  projectId: 'p-1',
  folder: '04_hovs_specs',
  category: 'hovs',
  name: 'ХОВС_ЖК_Северный.xlsx',
  mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  sizeBytes: 398000,
  authorName: 'Анна Козлова',
  storageKey: 'p-1/hovs-r1.xlsx',
  nowIso: '2026-12-08T10:00:00.000Z',
  systemTags: ['П1', 'П2'],
});

assert.equal(disk.length, 1);
assert.equal(disk[0].currentRevision, 1);

// Adding same filename in same folder increments revision instead of duplicating
disk = addFileRevision(disk, {
  id: 'f-2',
  projectId: 'p-1',
  folder: '04_hovs_specs',
  category: 'hovs',
  name: 'ховс_жк_северный.xlsx',
  mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  sizeBytes: 420000,
  authorName: 'Смирнов И.В.',
  storageKey: 'p-1/hovs-r2.xlsx',
  nowIso: '2026-12-09T10:40:00.000Z',
  comment: 'Учтён запас +40 Па по П2',
  requestCode: '#З-418',
});

assert.equal(disk.length, 1);
assert.equal(disk[0].currentRevision, 2);
assert.equal(disk[0].revisions.length, 2);
assert.equal(disk[0].revisions[0].revision, 2);
assert.equal(disk[0].requestCode, '#З-418');

const filtered = filterProjectFiles(disk, {
  scope: 'project',
  projectId: 'p-1',
  folder: '04_hovs_specs',
  query: '#з-418',
});
assert.equal(filtered.length, 1);

const att = toRequestAttachmentFromDisk(disk[0]);
assert.equal(att.source, 'project_disk');
assert.equal(att.revision, 2);
assert.equal(att.sizeBytes, 420000);

console.log('projectFiles.test.ts: ALL PASS (6 assertions)');
