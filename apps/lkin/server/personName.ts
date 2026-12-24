/** «Иванов И.И.» — так подписываются в штампе; нет частей — полное имя */
export function personName(u: { name?: string | null; lastName?: string | null; firstName?: string | null; middleName?: string | null } | null): string {
  if (!u) return '';
  const last = String(u.lastName || '').trim();
  const ini = [u.firstName, u.middleName].map((s) => String(s || '').trim()).filter(Boolean).map((s) => `${s[0]}.`).join('');
  if (last) return ini ? `${last} ${ini}` : last;
  return String(u.name || '').trim();
}
