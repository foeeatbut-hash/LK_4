import { canSeeSettingsSection, settingsSectionFromQuery } from '../src/lib/settingsVisibility';

const check = (name: string, passed: boolean) => {
  if (!passed) throw new Error(`FAIL: ${name}`);
  console.log(`OK: ${name}`);
};

const ordinary = { id: 'staff', role: 'ENGINEER_VENT' };
const admin = { id: 'admin', role: 'ADMIN' };
const owner = { id: 'owner', role: 'OWNER' };

check('ordinary user sidebar visibility excludes translator',
  !canSeeSettingsSection('translate', ordinary));
check('owner sidebar visibility includes translator',
  canSeeSettingsSection('translate', owner));
check('administrator is not the owner: translator stays hidden',
  !canSeeSettingsSection('translate', admin));
check('ordinary user direct translator query resolves to general before rendering',
  settingsSectionFromQuery('translate', ordinary) === 'general');
check('owner direct translator query remains selected',
  settingsSectionFromQuery('translate', owner) === 'translate');
check('administrator direct translator query resolves to general',
  settingsSectionFromQuery('translate', admin) === 'general');
check('unrestricted and missing section queries retain normal settings behavior',
  settingsSectionFromQuery('backup', ordinary) === 'backup' && settingsSectionFromQuery(null, ordinary) === 'general');

console.log('Settings visibility checks passed.');

check("раздел «Пароль» виден сотруднику и администратору, владельцу — нет (его профиль обычной правкой не меняется)",
  canSeeSettingsSection("password", ordinary) && canSeeSettingsSection("password", admin) && !canSeeSettingsSection("password", owner)
  && settingsSectionFromQuery("password", owner) === "general" && settingsSectionFromQuery("password", ordinary) === "password");
