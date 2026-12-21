/**
 * Ядро «Тегирования»: чистые функции без базы, React и сети.
 * Контракт tagging.contract/1 — docs/lkin/tagging.md, раздел 12.
 */
export const CONTRACT_VERSION = 'tagging.contract/1';

export * from './types';
export * from './util';
export * from './dictionary';
export * from './scheme';
export * from './compose';
export * from './counter';
export * from './validate';
export * from './migrate';
export * from './diff';
export * from './importer';
