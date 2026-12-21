import React from 'react';
import { Link2 } from 'lucide-react';
import { decodeShare } from '../../lib/shareLink';
import { listItemOf, parseInline } from './chatFolders';

/**
 * Текст сообщения: ссылки LK-in ([[s:…]]), теги #…, **жирный**, `коды`,
 * списки «- …» и @упоминания (своё имя — с подложкой). Вынесено из
 * ChatManagement (M1): тот же разбор нужен ленте, ветке и закреплённым.
 */
interface Props {
  text: string;
  onTagClick: (tag: string) => void;
  onShareClick?: (token: string) => void;
  mentionLabels?: string[];
  myName?: string;
}

const TOKEN_RE = /(\[\[s:[A-Za-z0-9_\-]+\]\])|#([a-zA-Z0-9А-Яа-я\-]+)/g;

function Inline({ text, mentionLabels, myName }: { text: string; mentionLabels?: string[]; myName?: string }) {
  return <>{parseInline(text, mentionLabels, myName).map((p, i) => p.kind === 'bold' ? <strong key={i} className="font-semibold">{p.text}</strong>
    : p.kind === 'code' ? <code key={i} className="font-mono text-[12px] px-1 rounded bg-slate-100 dark:bg-slate-800">{p.text}</code>
    : p.kind === 'mention' ? <span key={i} className={`font-medium text-emerald-700 dark:text-emerald-400 ${p.me ? 'bg-emerald-50 dark:bg-emerald-950/50 rounded px-0.5' : ''}`}>{p.text}</span>
    : <React.Fragment key={i}>{p.text}</React.Fragment>)}</>;
}

function Line({ text, onTagClick, onShareClick, mentionLabels, myName }: Props) {
  const parts: React.ReactNode[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  TOKEN_RE.lastIndex = 0;
  while ((m = TOKEN_RE.exec(text)) !== null) {
    if (m.index > last) parts.push(<Inline key={`t${last}`} text={text.substring(last, m.index)} mentionLabels={mentionLabels} myName={myName} />);
    if (m[1]) {
      const token = m[1];
      const label = decodeShare(token)?.l || 'Ссылка';
      parts.push(<button key={m.index} type="button" onClick={(e) => { e.stopPropagation(); onShareClick?.(token); }}
        className="fx-btn fx-btn-sm mx-0.5 max-w-[260px]" title={`Перейти: ${label}`}><Link2 className="w-3 h-3 shrink-0" /><span className="truncate">{label}</span></button>);
    } else {
      const tag = m[2];
      parts.push(<button key={m.index} type="button" onClick={(e) => { e.stopPropagation(); onTagClick(tag); }} className="fx-btn fx-btn-sm mx-0.5 shrink-0 font-mono">#{tag}</button>);
    }
    last = TOKEN_RE.lastIndex;
  }
  if (last < text.length) parts.push(<Inline key={`t${last}`} text={text.substring(last)} mentionLabels={mentionLabels} myName={myName} />);
  return <>{parts}</>;
}

const FormattedMessage: React.FC<Props> = (props) => {
  if (!props.text) return null;
  const lines = props.text.split('\n');
  const blocks: React.ReactNode[] = [];
  let list: string[] = [];
  const flushList = (key: number) => {
    if (!list.length) return;
    blocks.push(<ul key={`l${key}`} className="list-disc pl-5 my-0.5">{list.map((item, i) => <li key={i}><Line {...props} text={item} /></li>)}</ul>);
    list = [];
  };
  lines.forEach((line, i) => {
    const item = listItemOf(line);
    if (item !== null) { list.push(item); return; }
    flushList(i);
    blocks.push(<React.Fragment key={i}>{i > 0 && blocks.length > 0 ? '\n' : ''}<Line {...props} text={line} /></React.Fragment>);
  });
  flushList(lines.length);
  return <span className="whitespace-pre-wrap leading-relaxed select-text font-sans">{blocks}</span>;
};

export default FormattedMessage;
