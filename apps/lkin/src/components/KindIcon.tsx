import React from 'react';
import { Fan, FileText, FolderKanban, Tag } from 'lucide-react';

const KIND_ICON: Record<string, React.ComponentType<{ className?: string }>> = { tag: Tag, element: Fan, project: FolderKanban };

/** Значок найденного объекта. Цветом выделены только объекты проекта — теги и оборудование: остальные цвета в программе означают предупреждение и изменение */
export default function KindIcon({ kind }: { kind: string }) {
  const Icon = KIND_ICON[kind] || FileText;
  return <Icon className={`w-4 h-4 shrink-0 ${kind === 'tag' || kind === 'element' ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-500 dark:text-slate-400'}`} />;
}
