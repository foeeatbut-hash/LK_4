/**
 * Временная заглушка до слияния с новыми «Тегами»: подписи согласованы, работу делает их файл.
 * «Оборудование» зовёт эти функции внутри своей транзакции, под общим замком `tags:<проект>`.
 */
export interface TagActor { id: string | null; name: string }
export async function syncTags(_tx: any, _projectId: string, _actor: TagActor): Promise<void> { /* новые «Теги» */ }
export async function giveTags(_tx: any, _projectId: string, _posIds: string[], _actor: TagActor): Promise<void> { /* новые «Теги» */ }
export async function dropTags(_tx: any, _projectId: string, _posIds: string[], _actor: TagActor): Promise<void> { /* новые «Теги» */ }
