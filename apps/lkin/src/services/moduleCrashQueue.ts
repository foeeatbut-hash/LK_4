import { happened } from '../errorLog/record';

export type ModuleFailure = 'crash' | 'timeout' | 'memory' | 'bridge' | 'controls' | 'connection';
const WORDS: Record<ModuleFailure, string> = { crash: 'упала', timeout: 'не ответила вовремя', memory: 'не уложилась в память', bridge: 'обратилась к Flux неверно', controls: 'показала неверный экран', connection: 'потеряла связь' };

/** Сбой встроенной программы уходит в «Ошибки» вместе с шагами перед ним */
export function recordModuleCrash(moduleId: string, version: string, kind: ModuleFailure): void {
  happened({ kind: 'bug', title: `Встроенная программа ${WORDS[kind] || 'сломалась'}`, code: `MODULE_${kind.toUpperCase()}`, details: { message: `${moduleId} ${version}: ${WORDS[kind] || kind}` } });
}
