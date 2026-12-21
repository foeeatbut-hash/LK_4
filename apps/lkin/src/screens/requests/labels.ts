// Русские подписи для экранов заявок. В данных лежат коды классов оборудования (`fan`, `ahu`), людям их не показываем.
const KIND_LABELS: Record<string, string> = {
  ahu: 'Приточно-вытяжная установка',
  fan: 'Вентилятор',
  valve: 'Клапан',
  heater: 'Воздухонагреватель',
};

export function kindLabel(kind: string | undefined): string {
  const key = String(kind ?? '').trim().toLowerCase();
  return KIND_LABELS[key] ?? (kind ? String(kind) : 'Оборудование');
}
