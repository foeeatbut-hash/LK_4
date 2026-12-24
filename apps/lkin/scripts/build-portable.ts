/**
 * Папка портабла LK-in без выкладки в базу: собрать, проверить запуском, сложить.
 *
 *   npm run portable -- <куда>            по умолчанию build/portable/LK-in в корне репозитория
 *
 * Для Windows собирается только на Windows: внутри двоичные модули и node.exe. Редакторы Офиса
 * должны быть собраны заранее (npm run build:office), клиенты базы — npm run generate:all.
 */
import path from 'node:path';

async function main() {
  const root = path.resolve(process.cwd(), '..', '..');
  const out = path.resolve(process.argv[2] || path.join(root, 'build', 'portable', 'LK-in'));
  process.env.LKIN_RELEASES_DIR ||= path.join(root, 'build', 'releases');
  const { buildLocal } = await import('../server/release/publish.js');
  const { writePortable } = await import('../server/release/portable.js');
  const { readAppVersion } = await import('../server/presence.js');
  const { SCHEMA_VERSION } = await import('../server/release/schema.js');
  const names: Record<string, string> = { building: 'Сборка', packing: 'Разделение на части', testing: 'Пробный запуск' };
  let shown = '';
  const m = await buildLocal(process.cwd(), readAppVersion(process.cwd()), SCHEMA_VERSION, (stage) => { if (stage !== shown) { shown = stage; console.log(`> ${names[stage]}`); } });
  console.log('> Папка портабла');
  await writePortable(m.id, out, null);
  for (const l of m.layers) console.log(`  ${l.name.padEnd(8)} ${(l.size / 1048576).toFixed(1).padStart(7)} МБ, на диске ${(l.unpacked / 1048576).toFixed(1)} МБ`);
  console.log(`Готово: ${out}`);
}
main().then(() => process.exit(0), (e) => { console.error(e?.message || e); process.exit(1); });
