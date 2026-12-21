export type HashtagRef =
  | { kind: 'department'; code: string }
  | { kind: 'request'; number: number }
  | { kind: 'position'; number: number }
  | { kind: 'free'; tag: string };

export interface HashtagMatch {
  ref: HashtagRef;
  start: number;
  end: number;
}

export const DEFAULT_DEPARTMENT_CODES = [
  'АСУТП',
  'ОВиК',
  'Менеджмент',
  'Снабжение',
  'Конструкторский',
] as const;

const URL_RE = /\b(?:https?:\/\/|ftp:\/\/|www\.)\S+/gi;
const TAG_RE = /#([\p{L}\p{N}][\p{L}\p{N}-]*)/gu;
const REQ_RE = /^з-?(\d+)$/i;
const POS_RE = /^поз-?(\d+)$/i;
const WORD_CHAR_RE = /[\p{L}\p{N}_]/u;

export function parseHashtags(
  text: string,
  departmentCodes: readonly string[] = DEFAULT_DEPARTMENT_CODES,
): HashtagMatch[] {
  const urlSpans: Array<[number, number]> = [];
  for (const m of text.matchAll(URL_RE)) {
    urlSpans.push([m.index, m.index + m[0].length]);
  }
  const deptMap = new Map<string, string>();
  for (const code of departmentCodes) deptMap.set(code.toLowerCase(), code);

  const out: HashtagMatch[] = [];
  for (const m of text.matchAll(TAG_RE)) {
    const start = m.index;
    if (start > 0 && WORD_CHAR_RE.test(text[start - 1] ?? '')) continue;
    if (urlSpans.some(([a, b]) => start >= a && start < b)) continue;

    const raw = (m[1] ?? '').replace(/-+$/g, '');
    if (!raw) continue;
    const end = start + 1 + raw.length;
    const lower = raw.toLowerCase();

    const dept = deptMap.get(lower);
    let ref: HashtagRef;
    if (dept) {
      ref = { kind: 'department', code: dept };
    } else {
      const req = REQ_RE.exec(raw);
      const pos = !req ? POS_RE.exec(raw) : null;
      if (req) ref = { kind: 'request', number: Number(req[1]) };
      else if (pos) ref = { kind: 'position', number: Number(pos[1]) };
      else ref = { kind: 'free', tag: lower };
    }
    out.push({ ref, start, end });
  }
  return out;
}
