/** Временная заглушка до слияния с новыми «Тегами»: подпись согласована, работу делает их файл */
export interface PositionTag { id: string; full: string; proj: string; code: string; st: 'draft' | 'ok' | 'out' | 'void' }
export interface ProjectTags { own: boolean; code: string; of: (posId: string) => PositionTag | null }
export function useProjectTags(_projectId: string): ProjectTags | null { return null; }
