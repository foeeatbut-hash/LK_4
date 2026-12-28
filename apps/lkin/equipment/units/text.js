// Числа и подписи: одни и те же правила на экране и на сервере
export const R1 = (n) => Math.round(n * 10) / 10;
export const plural = (n, a, b, c) => n + ' ' + (n % 10 === 1 && n % 100 !== 11 ? a : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? b : c);
export const nf = (n) => (n === null || n === undefined || n === '' ? '' : String(n).replace('.', ',').replace(/^(-?\d+)/, (m) => m.replace(/\B(?=(\d{3})+(?!\d))/g, ' ')));
export const toN = (v) => { const x = parseFloat(String(v || '').replace(/\s/g, '').replace(',', '.')); return isNaN(x) ? null : x; };
export const show1 = (p) => (p ? (/^\d{4,}$/.test(p[1]) && p[2] ? nf(p[1]) : p[1]) : '');
const LOOK = { А: 'A', В: 'B', С: 'C', Е: 'E', Н: 'H', К: 'K', М: 'M', О: 'O', Р: 'P', Т: 'T', Х: 'X' };
/** Коды набирают и русскими, и латинскими буквами: приводим к латинским */
export const latin = (s) => String(s || '').toUpperCase().replace(/[АВСЕНКМОРТХ]/g, (c) => LOOK[c]);
