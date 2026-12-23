<#
  Локальный запуск LKOUT и LKIN на компьютере с Windows (PowerShell 5.1 и новее).

  Исходники могут лежать в синхронизируемой папке (Google Диск, OneDrive).
  Всё, что появляется при установке и работе, — node_modules, сборки, базы,
  файлы, журналы — живёт только на локальном диске (по умолчанию C:\LK_Cache,
  другой путь — переменная LK_LOCAL_ROOT). Причины:
  - node_modules — десятки тысяч файлов, синхронизация тянула бы их каждый раз;
  - живой файл SQLite под синхронизацией портится.

  Рабочая копия C:\LK_Cache\run — зеркало исходников без созданного установкой.
  Перед каждым запуском в неё переносятся только изменённые файлы; зависимости
  ставятся заново, только если изменился package-lock.json.

  LKIN работает прямо из рабочей копии, без сборки (Prepare-Live). Полная сборка
  нужна при первой установке и при смене редакторов Офиса. Собрать и запускать
  сборку, как на сервере: переменная окружения LK_FULL_BUILD=1.

  lk.ps1 open lkout|lkin    подготовить, запустить и открыть в браузере
  lk.ps1 start [lkout|lkin] подготовить и запустить без браузера (без имени — оба)
  lk.ps1 stop [lkout|lkin]  остановить
  lk.ps1 restart [...]      остановить и запустить
  lk.ps1 status             что запущено, где данные и журналы
  lk.ps1 sync               только перенести изменения исходников
  lk.ps1 install [...]      поставить зависимости (-Force — заново)
  lk.ps1 build [...]        собрать (-Force — даже без изменений)
  lk.ps1 test [...]         проверки: типы и наборы тестов
  lk.ps1 logs lkout|lkin    последние строки журнала сервера
  lk.ps1 shortcuts          ярлыки LKOUT и LKIN на рабочем столе
  lk.ps1 reset-data lkout|lkin  стереть локальные данные (база, файлы)
  lk.ps1 invite             личная ссылка проектировщику (кабинет должен работать)
#>
param(
  [Parameter(Position = 0)]
  [ValidateSet('open', 'start', 'stop', 'restart', 'status', 'sync', 'install', 'build', 'test', 'logs', 'shortcuts', 'reset-data', 'invite')]
  [string]$Command = 'status',
  [Parameter(Position = 1)]
  [ValidateSet('lkout', 'lkin', 'all')]
  [string]$App = 'all',
  [switch]$Force
)

$ErrorActionPreference = 'Stop'
try {
  $utf8NoBom = [System.Text.UTF8Encoding]::new($false)
  [Console]::OutputEncoding = $utf8NoBom
  [Console]::InputEncoding = $utf8NoBom
} catch {}

$SourceRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path.TrimEnd('\')
if ($SourceRoot -match '^[A-Za-z]:$') { $SourceRoot += '\' }
$LocalRoot = if ($env:LK_LOCAL_ROOT) { $env:LK_LOCAL_ROOT.TrimEnd('\') } else { 'C:\LK_Cache' }
if ($LocalRoot -match '^[A-Za-z]:$') { $LocalRoot += '\' }
$RunRoot = Join-Path $LocalRoot 'run'
$DataRoot = Join-Path $LocalRoot 'data'
$LogRoot = Join-Path $LocalRoot 'logs'
$StateRoot = Join-Path $LocalRoot 'state'
$TempRoot = Join-Path $LocalRoot 'tmp'
$BackupRoot = Join-Path $LocalRoot 'backups'

# Порты — как на сервере: кабинет 3000, LKIN 3100.
$AppInfo = [ordered]@{
  lkin  = @{ Dir = 'apps\lkin'; Port = 3100; Name = 'LKIN (рабочее место ВЕЗА)' }
  lkout = @{ Dir = 'apps\lkout'; Port = 3000; Name = 'LKOUT (кабинет проектировщика)' }
}
$PackageDirs = @('packages\core', 'packages\selection')

# Папки, которые создают установка и сборка. В исходниках их нет (.gitignore),
# и зеркало их не трогает: иначе каждый запуск стирал бы зависимости и сборку.
# Только имена, которых нет среди исходников (например, «screens» и «data»
# сюда нельзя — так называются папки кода).
$GeneratedDirNames = @('node_modules', 'dist', 'prisma-clients', 'catalog-documents', '.cache', 'coverage', '.git', '.tmp.drivedownload', '.tmp.driveupload')

# -Force относится только к своей команде: «build -Force» не переустанавливает зависимости.
$ForceInstall = $Force -and $Command -eq 'install'
$ForceBuild = $Force -and $Command -eq 'build'
# Приложения, пересобранные в этом запуске: работающий сервер с ними перезапускается.
$script:Rebuilt = @()
# Приложения, чьи исходники изменились в этом запуске.
$script:Changed = @()

# Если в системе задан NODE_ENV=production, npm ci пропустит dev-зависимости и сборка упадёт;
# тестовые профили входа тоже выключились бы. Для локального запуска переменная не нужна.
Remove-Item Env:NODE_ENV -ErrorAction SilentlyContinue

$env:npm_config_cache = Join-Path $LocalRoot 'npm-cache'
$env:npm_config_update_notifier = 'false'
$env:npm_config_fund = 'false'
$env:npm_config_audit = 'false'
# Переносим TEMP в локальный кэш без кириллицы: Prisma/esbuild/tsx используют os.tmpdir().
try {
  if (-not (Test-Path -LiteralPath $TempRoot)) { New-Item -ItemType Directory -Force -Path $TempRoot | Out-Null }
  $env:TEMP = $TempRoot
  $env:TMP = $TempRoot
} catch {}

function Write-Step([string]$Text) { Write-Host ('> ' + $Text) }

function Ensure-Dir([string]$Path) {
  if (-not (Test-Path -LiteralPath $Path)) { New-Item -ItemType Directory -Force -Path $Path | Out-Null }
}

function Get-AppNames([string]$Name) {
  if ($Name -eq 'all') { return @($AppInfo.Keys) }
  return @($Name)
}

function Assert-Node {
  if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    # Node только что поставили, а это окно открыто со старым PATH.
    $nodeCandidates = @("$env:ProgramFiles\nodejs", "${env:ProgramFiles(x86)}\nodejs", "$env:LOCALAPPDATA\Programs\nodejs")
    if ($env:NVM_SYMLINK) { $nodeCandidates += $env:NVM_SYMLINK }
    $nodeCandidates += 'C:\ProgramData\nvm'
    foreach ($dir in $nodeCandidates) {
      if ($dir -and (Test-Path -LiteralPath (Join-Path $dir 'node.exe'))) { $env:Path = $dir + ';' + $env:Path; break }
    }
  }
  if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    throw "Не найден Node.js. Скачайте установщик LTS на https://nodejs.org/ru (версия 22 или новее), установите с настройками по умолчанию и запустите снова. Если только что установили - закройте это окно и запустите заново."
  }
  $ver = ((& node -v) | Out-String).Trim()
  $major = if ($ver -match '^v?(\d+)') { [int]$Matches[1] } else { 0 }
  if ($major -lt 22) { throw "Нужен Node.js 22 или новее, а установлен $ver. Скачайте LTS на https://nodejs.org/ru, установите поверх и запустите снова." }
  if (-not (Get-Command npm.cmd -ErrorAction SilentlyContinue) -and -not (Get-Command npm -ErrorAction SilentlyContinue)) { throw 'Node.js найден, а npm нет: переустановите Node.js с https://nodejs.org/ru (с настройками по умолчанию).' }
}

# Доступен ли реестр npm: без него первая установка не пройдёт. Проверяется один раз за запуск.
$script:RegistryChecked = $false
function Assert-Registry {
  if ($script:RegistryChecked) { return }
  $script:RegistryChecked = $true
  try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch {}
  $reg = 'https://registry.npmjs.org/'
  try {
    $cfg = ((& cmd.exe /d /c 'npm config get registry 2>nul') | Out-String).Trim()
    if ($cfg -match '^https?://') { $reg = $cfg }
  } catch {}
  try {
    Invoke-WebRequest -Uri $reg -UseBasicParsing -TimeoutSec 20 | Out-Null
  } catch {
    # Любой ответ сервера (даже ошибка) значит, что сеть есть; нет ответа - нет связи.
    if ($_.Exception.Response) { return }
    throw ("Не удаётся связаться с реестром пакетов npm ($reg): $($_.Exception.Message)`n" +
      "Нужен доступ в интернет для первой установки. Если выход в сеть идёт через корпоративный прокси, выполните в командной строке:`n" +
      "  npm config set proxy http://адрес-прокси:порт`n  npm config set https-proxy http://адрес-прокси:порт`n" +
      "и запустите снова. Проверьте также антивирус и брандмауэр.")
  }
}

# Команда через cmd: в PowerShell 5.1 вывод ошибок npm в stderr при
# ErrorActionPreference=Stop обрывал бы скрипт даже при успешном коде.
function Invoke-Logged([string]$Dir, [string]$CommandLine, [string]$LogName) {
  Ensure-Dir $LogRoot
  $log = Join-Path $LogRoot ($LogName + '.log')
  $prevEap = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    & cmd.exe /d /c "`"chcp 65001 >nul && cd /d `"$Dir`" && $CommandLine > `"$log`" 2>&1`""
    $code = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $prevEap
  }
  if ($code -ne 0) {
    Write-Host "Ошибка, код $code. Последние строки журнала ${log}:"
    $tail = @()
    if (Test-Path -LiteralPath $log) {
      $tail = @(Get-Content -LiteralPath $log -Tail 40 -Encoding UTF8)
      $tail | ForEach-Object { Write-Host ('  ' + $_) }
    }
    $text = $tail -join "`n"
    $hint = ''
    if ($text -match 'ENOTFOUND|ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|CERT_|SELF_SIGNED|UNABLE_TO_VERIFY|proxy') { $hint = ' Похоже на проблему сети или прокси: проверьте интернет, прокси (npm config set proxy ...) и антивирус.' }
    elseif ($text -match 'EPERM|EBUSY|EACCES|EPROTO') { $hint = ' Похоже, файлы блокирует антивирус или другая программа: добавьте C:\LK_Cache в исключения антивируса и запустите снова.' }
    elseif ($text -match 'ENOSPC') { $hint = ' Не хватает места на диске.' }
    throw "Команда «$CommandLine» в папке $Dir завершилась с кодом $code.$hint Полный журнал: $log"
  }
}

function Sync-Sources {
  if ($SourceRoot -ieq $RunRoot) { return }
  foreach ($need in @('apps\lkout\package.json', 'apps\lkin\package.json', 'packages\core\package.json', 'packages\selection\package.json')) {
    if (-not (Test-Path -LiteralPath (Join-Path $SourceRoot $need))) {
      throw "В папке $SourceRoot нет $need. Архив распакован не полностью: распакуйте весь ZIP (правая кнопка - Извлечь всё) и запускайте из распакованной папки."
    }
  }
  if ($SourceRoot.Length -gt 120) { Write-Host "Предупреждение: путь к папке очень длинный ($($SourceRoot.Length) знаков). Если распаковка или копирование падают, перенесите папку ближе к корню диска, например в C:\LK." }
  try {
    Ensure-Dir $RunRoot
    Ensure-Dir $StateRoot
    Ensure-Dir $LogRoot
  } catch {
    throw "Не удалось создать рабочую папку $LocalRoot ($($_.Exception.Message)). Задайте другое место переменной окружения LK_LOCAL_ROOT, например D:\LK_Cache."
  }
  $exclude = $GeneratedDirNames + @(
    (Join-Path $SourceRoot 'apps\lkin\data'),
    (Join-Path $SourceRoot 'apps\lkout\data'),
    # Собранные редакторы Офиса (.gitignore): их делает сборка в рабочей копии под Windows
    # (genoffice-server\xlsx-sidecar.exe). Если папка с исходниками пришла вместе с такой
    # сборкой с другого компьютера, /MIR заменил бы рабочую сборку чужой и стёр бы .exe.
    # Исключаем по полному пути с обеих сторон: и не копировать, и не удалять в рабочей копии.
    (Join-Path $SourceRoot 'apps\lkin\genoffice-server'),
    (Join-Path $SourceRoot 'apps\lkin\public\genoffice'),
    (Join-Path $RunRoot 'apps\lkin\genoffice-server'),
    (Join-Path $RunRoot 'apps\lkin\public\genoffice')
  )
  $rcArgs = @($SourceRoot, $RunRoot, '/MIR', '/FFT', '/R:2', '/W:1', '/NJH', '/NJS', '/NDL', '/NP', '/NS', '/NC', '/FP', '/XD') + $exclude + @('/XF', 'desktop.ini', '*.log', '~$*')
  if ($RunRoot -like '*\updates-lkin\*\run') { $rcArgs += @('/IS', '/IT') }
  $out = & robocopy @rcArgs
  $code = $LASTEXITCODE
  # Список перенесённого — в журнал: при сбое по нему видно, какой файл не скопировался.
  $syncLog = Join-Path $LogRoot 'sync.log'
  try { @($out) | Set-Content -LiteralPath $syncLog -Encoding UTF8 } catch {}
  if ($code -ge 8) {
    # robocopy пишет «ERROR 32 (0x00000020) ...» (в русской Windows «ОШИБКА»), причина — следующей строкой.
    $lines = @($out | ForEach-Object { "$_".Trim() })
    $why = @()
    for ($i = 0; $i -lt $lines.Count -and $why.Count -lt 8; $i++) {
      if ($lines[$i] -match '(ERROR|ОШИБКА)\s+\d+') {
        $why += $lines[$i]
        if ($i + 1 -lt $lines.Count -and $lines[$i + 1]) { $why += $lines[$i + 1] }
      }
    }
    if ($why.Count -gt 0) {
      Write-Host 'Не скопировались файлы:'
      $why | ForEach-Object { Write-Host ('  ' + $_) }
    }
    throw ("Не удалось перенести исходники из $SourceRoot в $RunRoot (robocopy, код $code). " +
      "Чаще всего файлы папки ещё скачивает или выгружает Google Диск (OneDrive) или их держит антивирус: " +
      "дождитесь конца синхронизации и запустите снова. Надёжнее распаковать архив в C:\LK_4 и запускать оттуда. Полный журнал: $syncLog")
  }
  # package.json клиентов Prisma лежит в git: на него ссылается зависимость file:./prisma-clients/...
  # в apps/lkin/package.json. Остальное в этой папке создаёт сборка (prisma generate), поэтому
  # зеркало её не трогает (prisma-clients в $GeneratedDirNames), а эти файлы переносятся
  # отдельно и только если их ещё нет: рабочая копия остаётся такой же, как папка из git.
  foreach ($client in @('client-sqlite', 'client-pg')) {
    $stubSrc = Join-Path $SourceRoot "apps\lkin\prisma-clients\$client\package.json"
    $stubDst = Join-Path $RunRoot "apps\lkin\prisma-clients\$client\package.json"
    if ((Test-Path -LiteralPath $stubSrc) -and -not (Test-Path -LiteralPath $stubDst)) {
      Ensure-Dir (Split-Path -Parent $stubDst)
      Copy-Item -LiteralPath $stubSrc -Destination $stubDst -Force
    }
  }
  $changed = @($out | ForEach-Object { "$_".Trim() } | Where-Object { $_ })
  if ($changed.Count -eq 0) { return }
  Write-Step "Перенесено изменений: $($changed.Count)"
  # Отрезаем префикс исходников/рабочей копии, чтобы слова packages/apps в пути папки не давали ложных срабатываний.
  $relChanged = @($changed | ForEach-Object {
    $s = $_
    if ($s.StartsWith($SourceRoot, [System.StringComparison]::OrdinalIgnoreCase)) { $s = $s.Substring($SourceRoot.Length) }
    elseif ($s.StartsWith($RunRoot, [System.StringComparison]::OrdinalIgnoreCase)) { $s = $s.Substring($RunRoot.Length) }
    $s
  })
  # Общие пакеты подключаются к обоим приложениям — их правка требует пересборки обоих.
  $shared = @($relChanged | Where-Object { $_ -match '(^|\\)packages\\' }).Count -gt 0
  foreach ($name in $AppInfo.Keys) {
    $mine = @($relChanged | Where-Object { $_ -match ('(^|\\)apps\\' + $name + '\\') }).Count -gt 0
    if ($mine -or $shared) {
      $script:Changed += $name
      $marker = Join-Path $StateRoot ($name + '.built')
      if (Test-Path -LiteralPath $marker) { Remove-Item -LiteralPath $marker -Force }
    }
  }
}

function Install-Deps([string]$RelDir) {
  $dir = Join-Path $RunRoot $RelDir
  $lock = Join-Path $dir 'package-lock.json'
  if (-not (Test-Path -LiteralPath $lock)) { throw "Нет $lock — исходники перенесены не полностью." }
  $key = $RelDir -replace '[\\/]', '_'
  $stamp = Join-Path $StateRoot ($key + '.lock')
  $hash = (Get-FileHash -LiteralPath $lock -Algorithm SHA256).Hash
  $installed = (Test-Path -LiteralPath (Join-Path $dir 'node_modules')) -and (Test-Path -LiteralPath $stamp)
  if (-not $ForceInstall -and $installed -and ((Get-Content -LiteralPath $stamp -Raw).Trim() -eq $hash)) { return }
  Assert-Registry
  Write-Step "Зависимости $RelDir (npm ci, первый раз — несколько минут)"
  Invoke-Logged $dir 'npm ci' ('install-' + $key)
  Set-Content -LiteralPath $stamp -Value $hash -Encoding ASCII
  # Новые зависимости — новая сборка.
  foreach ($name in $AppInfo.Keys) {
    if ($RelDir -like 'packages\*' -or $RelDir -eq $AppInfo[$name].Dir) {
      $marker = Join-Path $StateRoot ($name + '.built')
      if (Test-Path -LiteralPath $marker) { Remove-Item -LiteralPath $marker -Force }
    }
  }
}

# Git и Rust для редакторов Офиса часто есть, но не в PATH: Git — внутри GitHub Desktop,
# cargo — в %USERPROFILE%\.cargo\bin. Нужны и обычной сборке, и сборке обновления.
function Add-OfficeTools {
  if ($env:USERPROFILE -and -not (Get-Command cargo -ErrorAction SilentlyContinue)) {
    $cargoHome = Join-Path $env:USERPROFILE '.cargo\bin'
    if (Test-Path -LiteralPath (Join-Path $cargoHome 'cargo.exe')) { $env:Path = $cargoHome + ';' + $env:Path }
  }
  if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
    $dirs = @("$env:ProgramFiles\Git\cmd", "$env:LOCALAPPDATA\Programs\Git\cmd")
    # Папка GitHub Desktop меняется с каждой его версией — берём самую новую
    $dirs += @(Get-ChildItem -Path "$env:LOCALAPPDATA\GitHubDesktop" -Directory -Filter 'app-*' -ErrorAction SilentlyContinue |
      Sort-Object { if ($_.Name -match '^app-(\d+\.\d+\.\d+)') { [version]$Matches[1] } else { [version]'0.0.0' } } -Descending |
      ForEach-Object { Join-Path $_.FullName 'resources\app\git\cmd' })
    foreach ($d in $dirs) {
      if (Test-Path -LiteralPath (Join-Path $d 'git.exe')) { $env:Path = $d + ';' + $env:Path; break }
    }
  }
}

function Build-App([string]$Name) {
  $dir = Join-Path $RunRoot $AppInfo[$Name].Dir
  $marker = Join-Path $StateRoot ($Name + '.built')
  if (-not $ForceBuild -and (Test-Path -LiteralPath $marker) -and (Test-Path -LiteralPath (Join-Path $dir 'dist'))) { return }
  $log = Join-Path $LogRoot ('build-' + $Name + '.log')
  $commandLine = 'npm run build'
  $office = $false
  if ($Name -eq 'lkin') { Add-OfficeTools }
  # Сборка обновления (Update-LKIN.ps1, папка updates-lkin\A|B): если в работающем LKIN редакторы
  # Офиса есть, без них сборка должна падать (build.mjs), чтобы не подменить его сборкой без Офиса.
  # Если их и сейчас нет, терять нечего: собираем так же, как при обычном запуске.
  # $CurrentHasOffice задаёт Prepare-Release; не задан — считаем, что редакторы есть.
  $updating = $RunRoot -like '*\updates-lkin\*'
  $keepOffice = $updating -and ($CurrentHasOffice -ne $false)
  if ($Name -eq 'lkin' -and -not $keepOffice) {
    # Перед сборкой LKIN (prebuild) собираются редакторы Офиса: нужны Git, доступ к GitHub и npm,
    # для Таблицы — Rust (cargo), если её движок ещё не собран в кэше. Без Git или без Rust сборка
    # редакторов всё равно не удастся (это не ошибка: LKIN работает и без них), но с Git она сначала
    # долго качает и собирает остальное. Поэтому без них шаг Офиса пропускаем сразу.
    # Где искать Git и cargo вне PATH — Add-OfficeTools.
    $hasGit = [bool](Get-Command git -ErrorAction SilentlyContinue)
    $hasCargo = [bool](Get-Command cargo -ErrorAction SilentlyContinue)
    $hasEngine = $false
    try { $hasEngine = Test-Path -Path (Join-Path $dir '.cache\office\*\source\apps\sheets\native\xlsx-engine\target\release\xlsx-sidecar.exe') } catch {}
    if ($hasGit -and ($hasCargo -or $hasEngine)) {
      $office = $true
    } else {
      $commandLine = 'npm run build --ignore-scripts'
      $missing = @()
      if (-not $hasGit) { $missing += 'Git' }
      if (-not $hasCargo -and -not $hasEngine) { $missing += 'Rust' }
      Write-Host ("  Редакторы Офиса (Документ, Таблица, PDF) сейчас не собираются: не установлен " + ($missing -join ' и ') +
        ". LKIN работает и без этого; что поставить — «Как запустить.md», раздел 8.") -ForegroundColor Yellow
    }
  }
  if ($office) {
    Write-Step "Сборка $Name (первый раз 5–15 минут; если заново собираются редакторы Офиса — до 40 минут). Окно не закрывайте, ход сборки — в $log"
  } else {
    Write-Step "Сборка $Name (первый раз 5–15 минут). Окно не закрывайте, ход сборки — в $log"
  }
  # Зависшая загрузка с GitHub (прокси, обрыв связи) обрывается через минуту, а не висит часами.
  $env:GIT_HTTP_LOW_SPEED_LIMIT = '1000'
  $env:GIT_HTTP_LOW_SPEED_TIME = '60'
  try {
    Invoke-Logged $dir $commandLine ('build-' + $Name)
  } finally {
    Remove-Item Env:GIT_HTTP_LOW_SPEED_LIMIT -ErrorAction SilentlyContinue
    Remove-Item Env:GIT_HTTP_LOW_SPEED_TIME -ErrorAction SilentlyContinue
  }
  Set-Content -LiteralPath $marker -Value (Get-Date -Format s) -Encoding ASCII
  $script:Rebuilt += $Name
  if ($office) {
    $text = ''
    try { $text = Get-Content -LiteralPath $log -Raw -Encoding UTF8 } catch {}
    if ($text -match 'Редакторы не обновлены') {
      Write-Host ("  Редакторы Офиса не обновились (LKIN собран и работает; Документ, Таблица и PDF — прежние или недоступны). " +
        "Причина — в конце журнала $log, что поставить — «Как запустить.md», раздел 8.") -ForegroundColor Yellow
    }
  }
}

# LKIN без сборки: сервер исполняется из исходников рабочей копии (tsx), страницы отдаёт Vite.
# Только в обычной рабочей копии: сборки обновления (updates-lkin\A|B) остаются сборками.
function Test-Live {
  return ($RunRoot -eq (Join-Path $LocalRoot 'run')) -and ($Command -ne 'build') -and ($env:LK_FULL_BUILD -ne '1')
}

function Get-TreeHash([string[]]$Paths) {
  $sum = ''
  foreach ($path in $Paths) {
    foreach ($file in @(Get-ChildItem -LiteralPath $path -Recurse -File -ErrorAction SilentlyContinue | Sort-Object FullName)) {
      $sum += $file.FullName.Substring($RunRoot.Length) + (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash
    }
  }
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($sum)
  $sha = [System.Security.Cryptography.SHA256]::Create()
  try { return [BitConverter]::ToString($sha.ComputeHash($bytes)) } finally { $sha.Dispose() }
}

function Read-Stamp([string]$Name) {
  $file = Join-Path $StateRoot $Name
  if (-not (Test-Path -LiteralPath $file)) { return '' }
  return ([IO.File]::ReadAllText($file)).Trim()
}

# Клиенты базы (prisma generate) — только если изменилась схема; секунды.
function Update-Clients {
  $dir = Join-Path $RunRoot $AppInfo.lkin.Dir
  $key = Get-TreeHash @((Join-Path $dir 'prisma'))
  $ready = Test-Path -LiteralPath (Join-Path $dir 'prisma-clients\client-sqlite\index.js')
  if ($ready -and (Read-Stamp 'lkin.prisma') -eq $key) { return }
  Write-Step 'Схема базы изменилась: обновляются клиенты базы'
  Invoke-Logged $dir 'npm run generate:all' 'generate-lkin'
  Set-Content -LiteralPath (Join-Path $StateRoot 'lkin.prisma') -Value $key -Encoding ASCII
}

# Редакторы Офиса — только если изменилась папка tools\genoffice; взятые из кэша ставятся за секунды.
# -Ahead: LKIN открыт (кнопка «Обновить»). Долгая часть идёт заранее, занятые им файлы заменит
# второй вызов, уже после остановки.
function Update-Office([switch]$Ahead) {
  $dir = Join-Path $RunRoot $AppInfo.lkin.Dir
  $stamp = Join-Path $StateRoot 'lkin.office'
  Add-OfficeTools
  $git = [bool](Get-Command git -ErrorAction SilentlyContinue)
  $cargo = [bool](Get-Command cargo -ErrorAction SilentlyContinue)
  # Git или Rust поставили позже — попробовать ещё раз
  $key = (Get-TreeHash @((Join-Path $dir 'tools\genoffice'))) + " git=$git cargo=$cargo"
  if ((Read-Stamp 'lkin.office') -eq $key) { return }
  $cached = @(Get-ChildItem -Path (Join-Path $dir '.cache\office\*\complete') -ErrorAction SilentlyContinue).Count -gt 0
  if (-not $cached -and -not ($git -and $cargo)) {
    Write-Host '  Редакторы Офиса не собираются: нет Git или Rust. LKIN работает и без них — «Как запустить.md», раздел 8.' -ForegroundColor Yellow
    Set-Content -LiteralPath $stamp -Value $key -Encoding ASCII
    return
  }
  Write-Step 'Проверка редакторов Офиса (если вышла их новая версия — до 40 минут)'
  $since = Get-Date
  $env:GIT_HTTP_LOW_SPEED_LIMIT = '1000'
  $env:GIT_HTTP_LOW_SPEED_TIME = '60'
  $problem = ''
  try { Invoke-Logged $dir 'node tools/genoffice/build.mjs bundle' 'office-lkin' }
  catch { $problem = $_.Exception.Message }
  finally {
    Remove-Item Env:GIT_HTTP_LOW_SPEED_LIMIT -ErrorAction SilentlyContinue
    Remove-Item Env:GIT_HTTP_LOW_SPEED_TIME -ErrorAction SilentlyContinue
  }
  if ($problem) {
    $fresh = @(Get-ChildItem -Path (Join-Path $dir '.cache\office\*\complete') -ErrorAction SilentlyContinue | Where-Object { $_.LastWriteTime -ge $since }).Count -gt 0
    # Собрано, но файлы держит открытый LKIN: отметку не ставим, их заменит второй вызов
    if ($Ahead -and $fresh) { return }
    Write-Host "  Редакторы Офиса не обновились, работают прежние. Причина — в журнале $(Join-Path $LogRoot 'office-lkin.log'). Повторить: local\lk.ps1 build lkin -Force" -ForegroundColor Yellow
  }
  Set-Content -LiteralPath $stamp -Value $key -Encoding ASCII
}

# Подготовка LKIN к запуску без сборки. Первая установка — полная сборка, как раньше.
function Prepare-Live {
  $dir = Join-Path $RunRoot $AppInfo.lkin.Dir
  if (-not (Test-Path -LiteralPath (Join-Path $dir 'dist\server.cjs'))) { Build-App 'lkin' }
  Update-Office
  Update-Clients
  Invoke-Logged $dir 'node scripts/assemble-catalog-manuals.cjs' 'catalog-lkin'
  if ($script:Changed -contains 'lkin') { $script:Rebuilt += 'lkin' }
}

# Автобэкап общей локальной БД при смене папки версии (например, LK_1 -> LK_2).
function Backup-DataOnVersionSwitch {
  try {
    Ensure-Dir $StateRoot
    $stateFile = Join-Path $StateRoot 'last-source.txt'
    $lastSource = ''
    if (Test-Path -LiteralPath $stateFile) {
      $rawLast = Get-Content -LiteralPath $stateFile -Raw -Encoding UTF8
      if ($null -ne $rawLast) {
        $lastSource = $rawLast.Trim().TrimEnd('\')
        if ($lastSource -match '^[A-Za-z]:$') { $lastSource += '\' }
      }
    }

    $currentNorm = $SourceRoot.TrimEnd('\')
    if ($currentNorm -match '^[A-Za-z]:$') { $currentNorm += '\' }

    $backupOk = $true
    if ($lastSource -and ($lastSource -ine $currentNorm)) {
      $hasDataFiles = $false
      if (Test-Path -LiteralPath $DataRoot) {
        $firstFile = Get-ChildItem -LiteralPath $DataRoot -Recurse -File -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($firstFile) { $hasDataFiles = $true }
      }

      if ($hasDataFiles) {
        # Останавливаем запущенные приложения до копирования SQLite (защита от повреждения WAL/SHM).
        $stoppedAny = $false
        foreach ($appName in $AppInfo.Keys) {
          $appPort = $AppInfo[$appName].Port
          $appPidFile = Join-Path $StateRoot ($appName + '.pid')
          if ((Test-Path -LiteralPath $appPidFile) -or ((Test-PortOpen $appPort) -and (Test-IsOurs $appName))) {
            Write-Step "Остановка $appName перед автобэкапом данных при смене версии"
            Stop-App $appName
            $stoppedAny = $true
          }
        }
        if ($stoppedAny) { Start-Sleep -Milliseconds 800 }

        Ensure-Dir $BackupRoot
        $prevName = Split-Path -Leaf $lastSource
        if (-not $prevName) { $prevName = 'prev' }
        $safePrevName = ($prevName -replace '[\\/:*?"<>|\s]+', '_').Trim('_')
        if (-not $safePrevName) { $safePrevName = 'prev' }
        $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
        $backupDir = Join-Path $BackupRoot ($safePrevName + '_' + $stamp)

        if (-not (Test-Path -LiteralPath $backupDir)) {
          Ensure-Dir $backupDir
          $prevEap = $ErrorActionPreference
          $ErrorActionPreference = 'Continue'
          try {
            $rcArgs = @($DataRoot, $backupDir, '/E', '/R:1', '/W:1', '/NJH', '/NJS', '/NDL', '/NFL', '/NP', '/NS', '/NC')
            & robocopy @rcArgs | Out-Null
            $rcCode = $LASTEXITCODE
          } finally {
            $ErrorActionPreference = $prevEap
          }
          if ($rcCode -lt 8) {
            $currName = Split-Path -Leaf $currentNorm
            if (-not $currName) { $currName = $currentNorm }
            Write-Step "Автобэкап данных при смене версии ($prevName -> $currName): $backupDir"
          } else {
            $backupOk = $false
            Write-Host "Предупреждение: автобэкап данных завершился с кодом robocopy $rcCode (запуск продолжается, last-source.txt не обновлён)." -ForegroundColor Yellow
          }
        }

        # Храним последние 10 бэкапов.
        $allBackups = @(Get-ChildItem -LiteralPath $BackupRoot -Directory -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending)
        if ($allBackups.Count -gt 10) {
          foreach ($old in ($allBackups | Select-Object -Skip 10)) {
            Remove-Item -LiteralPath $old.FullName -Recurse -Force -ErrorAction SilentlyContinue
          }
        }
      }
    }

    if ($backupOk -and (-not $lastSource -or ($lastSource -ine $currentNorm))) {
      Set-Content -LiteralPath $stateFile -Value $currentNorm -Encoding UTF8
    }
  } catch {
    Write-Host "Предупреждение: не удалось выполнить автобэкап данных при смене версии ($($_.Exception.Message)). Запуск продолжается." -ForegroundColor Yellow
  }
}

function Prepare-Apps([string[]]$Names) {
  Assert-Node
  Sync-Sources
  foreach ($p in $PackageDirs) { Install-Deps $p }
  foreach ($n in $Names) { Install-Deps $AppInfo[$n].Dir }
  foreach ($n in $Names) { if ($n -eq 'lkin' -and (Test-Live)) { Prepare-Live } else { Build-App $n } }
  foreach ($n in $Names) { Ensure-Dir (Join-Path $DataRoot $n) }
}

function Test-PortOpen([int]$Port) {
  $tcp = New-Object System.Net.Sockets.TcpClient
  try {
    $iar = $tcp.BeginConnect('127.0.0.1', $Port, $null, $null)
    if ($iar.AsyncWaitHandle.WaitOne(400, $false)) { $tcp.EndConnect($iar); return $true }
    return $false
  } catch { return $false } finally { $tcp.Close() }
}

# Отвечает ли на порту именно наше приложение, а не чужая программа.
function Test-IsOurs([string]$Name) {
  $port = $AppInfo[$Name].Port
  try {
    if ($Name -eq 'lkin') {
      $r = Invoke-WebRequest -Uri "http://127.0.0.1:$port/api/health" -UseBasicParsing -TimeoutSec 5
      return ($r.Content -match '"dialect"')
    }
    Invoke-WebRequest -Uri "http://127.0.0.1:$port/api/local-check" -UseBasicParsing -TimeoutSec 5 | Out-Null
    return $false
  } catch {
    # Кабинет отвечает на неизвестный адрес /api/* кодом 404 с JSON, содержащим NOT_FOUND.
    $resp = $_.Exception.Response
    if ($Name -eq 'lkout' -and $resp -and [int]$resp.StatusCode -eq 404) {
      try {
        $sr = New-Object System.IO.StreamReader($resp.GetResponseStream(), [System.Text.Encoding]::UTF8)
        $body = $sr.ReadToEnd()
        $sr.Close()
        return ($body -match 'NOT_FOUND')
      } catch { return $false }
    }
    return $false
  }
}

function Get-ListenerPids([int]$Port) {
  try {
    return @(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction Stop | Select-Object -ExpandProperty OwningProcess -Unique)
  } catch { return @() }
}

function Start-App([string]$Name) {
  $info = $AppInfo[$Name]
  $port = $info.Port
  if (Test-PortOpen $port) {
    $ours = Test-IsOurs $Name
    if ($ours -and ($script:Rebuilt -notcontains $Name -or ($Name -eq 'lkin' -and $Command -in @('open','start')))) {
      Write-Step "$($info.Name) уже работает: http://localhost:$port/"
      # Работающий LKIN не перезапускается сам (в нём могут быть открытые документы), а новая сборка
      # начнёт работать только после перезапуска — говорим об этом прямо.
      if ($script:Rebuilt -contains $Name) {
        Write-Host "  Работает прежняя версия LKIN. Чтобы открылась новая, сохраните документы и нажмите «Обновить» рядом с номером версии (или СТОП.cmd и снова ЗАПУСК.cmd)." -ForegroundColor Yellow
      }
      return
    }
    if ($ours) {
      Write-Step "Новая сборка ${Name}: перезапуск"
      Stop-App $Name
      Start-Sleep -Milliseconds 800
    } else {
      $owners = (Get-ListenerPids $port | ForEach-Object { try { (Get-Process -Id $_).ProcessName + " ($_)" } catch { "$_" } }) -join ', '
      throw "Порт $port занят другой программой: $owners. Закройте её и запустите снова."
    }
  }
  $dir = Join-Path $RunRoot $info.Dir
  if ($Name -eq 'lkin' -and $RunRoot -eq (Join-Path $LocalRoot 'run')) {
    $flag = Join-Path $LocalRoot 'updates-lkin\active.txt'
    if (Test-Path -LiteralPath $flag) { Set-Content -LiteralPath $flag -Value 'base' -Encoding ASCII }
  }
  # То же для кабинета: обновление из LKIN запоминает, из какой папки он работает
  if ($Name -eq 'lkout' -and $RunRoot -eq (Join-Path $LocalRoot 'run')) {
    $flag = Join-Path $LocalRoot 'updates-lkin\lkout.txt'
    if (Test-Path -LiteralPath $flag) { Set-Content -LiteralPath $flag -Value 'base' -Encoding ASCII }
  }
  $data = Join-Path $DataRoot $Name
  Ensure-Dir $data
  Ensure-Dir $LogRoot
  $log = Join-Path $LogRoot ('server-' + $Name + '.log')
  $env:PORT = [string]$port
  $env:SERVICE_KEYS_FILE = Join-Path $DataRoot 'service-keys.json'
  if ($Name -eq 'lkout') {
    $env:LK_DATA_DIR = $data
    $env:LK_HOST = '127.0.0.1'
    $env:LK_PUBLIC_URL = "http://localhost:$port"
    $env:APP_URL = "http://localhost:$port"
    $env:LKIN_URL = "http://127.0.0.1:$($AppInfo.lkin.Port)"
    $env:LKOUT_TEST_PROFILES = '1'
  } else {
    # NODE_ENV=production здесь нарочно не ставится: на своём компьютере включены
    # тестовые профили входа (на сервере их нет). Собранный dist отдаётся и без него.
    $env:LKIN_DATA_DIR = $data
    $env:LKIN_DB = 'sqlite'
    $env:LKIN_TEST_PROFILES = '1'
    if (Test-Live) { $env:LKIN_LIVE = '1' }
    # Только этот компьютер: без запроса брандмауэра и без входа из сети.
    $env:FLUX_LISTEN_HOST = '127.0.0.1'
    $env:LKOUT_URL = "http://127.0.0.1:$($AppInfo.lkout.Port)"
  }
  Write-Step "Запуск $($info.Name)"
  try {
    $p = Start-Process -FilePath 'cmd.exe' -WorkingDirectory $dir -ArgumentList "/d /c `"chcp 65001 >nul && npm.cmd start > `"$log`" 2>&1`"" -WindowStyle Hidden -PassThru
  } finally {
    foreach ($v in @('PORT', 'SERVICE_KEYS_FILE', 'LK_DATA_DIR', 'LK_HOST', 'LK_PUBLIC_URL', 'APP_URL', 'LKIN_URL', 'LKOUT_TEST_PROFILES', 'LKIN_DATA_DIR', 'LKIN_DB', 'LKIN_TEST_PROFILES', 'LKIN_LIVE', 'FLUX_LISTEN_HOST', 'LKOUT_URL')) {
      Remove-Item ("Env:$v") -ErrorAction SilentlyContinue
    }
  }
  $pidFile = Join-Path $StateRoot ($Name + '.pid')
  $pidPayload = @{ pid = $p.Id; started = (Get-Date -Format 'o') } | ConvertTo-Json -Compress
  Set-Content -LiteralPath $pidFile -Value $pidPayload -Encoding ASCII
  $sw = [Diagnostics.Stopwatch]::StartNew()
  while ($sw.Elapsed.TotalSeconds -lt 120) {
    if ($p.HasExited) { break }
    if ((Test-PortOpen $port) -and (Test-IsOurs $Name)) {
      Write-Step "$($info.Name): http://localhost:$port/  (данные: $data)"
      if ($Name -eq 'lkin') { Show-OwnerCode $data }
      return
    }
    Start-Sleep -Milliseconds 500
  }
  if (-not $p.HasExited) {
    Write-Step "Таймаут запуска ${Name}: завершаем зависший процесс (PID $($p.Id))"
    Stop-PidSafe $p.Id
  }
  Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue
  Write-Host "Сервер не ответил. Последние строки журнала ${log}:"
  if (Test-Path -LiteralPath $log) { Get-Content -LiteralPath $log -Tail 40 -Encoding UTF8 | ForEach-Object { Write-Host ('  ' + $_) } }
  throw "$($info.Name) не запустился."
}

function Show-OwnerCode([string]$Data) {
  $file = Join-Path $Data 'owner-setup-code.txt'
  if (Test-Path -LiteralPath $file) {
    $code = (Get-Content -LiteralPath $file -Raw -Encoding UTF8).Trim()
    Write-Host ''
    Write-Host "  Первый запуск LKIN: создайте владельца в браузере, код запуска: $code"
    Write-Host "  (код лежит в $file)"
    Write-Host ''
  }
}

function Stop-PidSafe([int]$ProcId) {
  if ($ProcId -le 0) { return }
  if (-not (Get-Process -Id $ProcId -ErrorAction SilentlyContinue)) { return }
  $prevEap = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try { & taskkill.exe /PID $ProcId /T /F 2>&1 | Out-Null } finally { $ErrorActionPreference = $prevEap }
}

function Stop-App([string]$Name) {
  $port = $AppInfo[$Name].Port
  $pidFile = Join-Path $StateRoot ($Name + '.pid')
  if (Test-Path -LiteralPath $pidFile) {
    $raw = (Get-Content -LiteralPath $pidFile -Raw).Trim()
    $procId = 0
    $savedStarted = $null
    if ($raw -match '^\d+$') { $procId = [int]$raw }
    else {
      try {
        $obj = $raw | ConvertFrom-Json
        if ($obj.pid) { $procId = [int]$obj.pid }
        if ($obj.started) {
          if ($obj.started -is [datetime]) { $savedStarted = $obj.started }
          else { $savedStarted = [datetime]::Parse([string]$obj.started, [System.Globalization.CultureInfo]::InvariantCulture, [System.Globalization.DateTimeStyles]::RoundtripKind) }
        }
      } catch {}
    }
    if ($procId -gt 0) {
      $proc = Get-Process -Id $procId -ErrorAction SilentlyContinue
      if ($proc -and $proc.ProcessName -in @('cmd', 'node')) {
        $verified = $false
        if ($null -ne $savedStarted) {
          try {
            $delta = [Math]::Abs(($proc.StartTime.ToUniversalTime() - $savedStarted.ToUniversalTime()).TotalSeconds)
            if ($delta -le 10) { $verified = $true }
          } catch {}
        }
        if (-not $verified) {
          try {
            $w = Get-CimInstance Win32_Process -Filter "ProcessId = $procId" -ErrorAction SilentlyContinue
            if ($w -and $w.CommandLine -and $w.CommandLine.IndexOf($RunRoot, [System.StringComparison]::OrdinalIgnoreCase) -ge 0) {
              $verified = $true
            }
          } catch {}
        }
        if ($verified) { Stop-PidSafe $procId }
      }
    }
    Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue
  }
  # Сервер мог быть запущен вручную или зависнуть — останавливаем, если это наш сервер или node из $RunRoot.
  if (Test-PortOpen $port) {
    if (Test-IsOurs $Name) {
      foreach ($procId in (Get-ListenerPids $port)) { Stop-PidSafe $procId }
    } else {
      $appDir = Join-Path $RunRoot $AppInfo[$Name].Dir
      foreach ($procId in (Get-ListenerPids $port)) {
        try {
          $w = Get-CimInstance Win32_Process -Filter "ProcessId = $procId" -ErrorAction SilentlyContinue
          if ($w -and $w.CommandLine -and $w.CommandLine.IndexOf($appDir, [System.StringComparison]::OrdinalIgnoreCase) -ge 0) {
            Stop-PidSafe $procId
          }
        } catch {}
      }
    }
  }
  Write-Step "$($AppInfo[$Name].Name) остановлен"
}

function Show-Status {
  Write-Host "Исходники:     $SourceRoot"
  Write-Host "Рабочая копия: $RunRoot"
  Write-Host "Данные:        $DataRoot"
  Write-Host "Журналы:       $LogRoot"
  foreach ($name in $AppInfo.Keys) {
    $port = $AppInfo[$name].Port
    $state = if ((Test-PortOpen $port) -and (Test-IsOurs $name)) { "работает, http://localhost:$port/" } elseif (Test-PortOpen $port) { "порт $port занят другой программой" } else { 'остановлен' }
    Write-Host ("{0,-6} {1}" -f $name, $state)
  }
}

function Test-Apps([string[]]$Names) {
  Assert-Node
  Sync-Sources
  foreach ($p in $PackageDirs) {
    Install-Deps $p
    Write-Step "Проверки $p"
    Invoke-Logged (Join-Path $RunRoot $p) 'npx tsc --noEmit && npm test' ('test-' + ($p -replace '[\\/]', '_'))
  }
  foreach ($n in $Names) {
    Install-Deps $AppInfo[$n].Dir
    $dir = Join-Path $RunRoot $AppInfo[$n].Dir
    Write-Step "Проверки $n"
    if ($n -eq 'lkout') {
      Invoke-Logged $dir 'npx tsc --noEmit && npm test' 'test-lkout'
    } else {
      # Наборы LKIN большие: здесь — типы; свой набор — npx tsx scripts/test-<область>.ts.
      Invoke-Logged $dir 'npx tsc --noEmit' 'test-lkin'
    }
  }
  Write-Step "Проверки прошли. Журналы — $LogRoot\test-*.log"
}

function New-Shortcuts {
  $desktop = [Environment]::GetFolderPath('Desktop')
  $shell = New-Object -ComObject WScript.Shell
  $items = @(
    @{ File = 'LKOUT.lnk'; Target = (Join-Path $PSScriptRoot 'LKOUT.cmd'); Icon = "$env:SystemRoot\System32\shell32.dll,13"; Text = 'Кабинет проектировщика ВЕЗА' },
    @{ File = 'LKIN.lnk'; Target = (Join-Path $PSScriptRoot 'LKIN.cmd'); Icon = "$env:SystemRoot\System32\shell32.dll,18"; Text = 'Рабочее место сотрудников ВЕЗА' }
  )
  foreach ($it in $items) {
    $lnk = $shell.CreateShortcut((Join-Path $desktop $it.File))
    $lnk.TargetPath = $it.Target
    $lnk.WorkingDirectory = $PSScriptRoot
    $lnk.IconLocation = $it.Icon
    $lnk.Description = $it.Text
    $lnk.Save()
  }
  Write-Step "Ярлыки LKOUT и LKIN — на рабочем столе ($desktop)"
}

function Reset-Data([string]$Name) {
  if ($Name -eq 'all') { throw 'Укажите одно приложение: reset-data lkout или reset-data lkin.' }
  $data = Join-Path $DataRoot $Name
  if (-not $Force) {
    $answer = Read-Host "Стереть все локальные данные $Name в $data? Введите «да»"
    if ($answer -ne 'да') { Write-Step 'Отменено'; return }
  }
  Stop-App $Name
  if (Test-Path -LiteralPath $data) { Remove-Item -LiteralPath $data -Recurse -Force }
  Write-Step "Данные $Name стёрты"
}

# Пока нет LKIN-«Доступа» (R11), ссылку проектировщику выдаёт кабинет по ключу сотрудника.
function New-Invite {
  if (-not ((Test-PortOpen $AppInfo.lkout.Port) -and (Test-IsOurs 'lkout'))) { throw 'Кабинет не запущен — откройте ярлык LKOUT и повторите.' }
  $rawEmail = Read-Host 'Почта проектировщика'
  $rawPerson = Read-Host 'Имя и фамилия'
  $rawOrg = Read-Host 'Организация (бюро)'
  $rawCity = Read-Host 'Город'
  $email = if ($null -ne $rawEmail) { $rawEmail.Trim() } else { '' }
  $person = if ($null -ne $rawPerson) { $rawPerson.Trim() } else { '' }
  $org = if ($null -ne $rawOrg) { $rawOrg.Trim() } else { '' }
  $city = if ($null -ne $rawCity) { $rawCity.Trim() } else { '' }
  $missing = @()
  if ([string]::IsNullOrWhiteSpace($email)) { $missing += 'Почта проектировщика (--email)' }
  if ([string]::IsNullOrWhiteSpace($person)) { $missing += 'Имя и фамилия (--name)' }
  if ([string]::IsNullOrWhiteSpace($org)) { $missing += 'Организация (--org)' }
  if ($missing.Count -gt 0) {
    throw "Не заполнены обязательные поля приглашения: $($missing -join ', '). Использование: lk.ps1 invite (укажите почту, имя и организацию проектировщика)."
  }
  $inviteArgs = @('server/invite.ts', '--email', $email, '--name', $person, '--org', $org)
  if (-not [string]::IsNullOrWhiteSpace($city)) { $inviteArgs += @('--city', $city) }
  $lkDataDir = Join-Path $DataRoot 'lkout'
  $env:LK_DATA_DIR = $lkDataDir
  $env:PORT = [string]$AppInfo.lkout.Port
  $dir = Join-Path $RunRoot $AppInfo.lkout.Dir
  $prevEap = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  Push-Location -LiteralPath $dir
  try {
    & node (Join-Path $dir 'node_modules\tsx\dist\cli.mjs') @inviteArgs
    if ($LASTEXITCODE -ne 0) { throw "Создание приглашения завершилось с кодом $LASTEXITCODE." }
  } finally {
    Pop-Location
    $ErrorActionPreference = $prevEap
    Remove-Item Env:LK_DATA_DIR -ErrorAction SilentlyContinue
    Remove-Item Env:PORT -ErrorAction SilentlyContinue
  }
  Write-Host "Код подтверждения почты придёт в $(Join-Path $lkDataDir 'почта.txt')"
}

try {
  $names = Get-AppNames $App
  # Повторный запуск ярлыка не должен закрывать документы.
  if ($Command -in @('open','start') -and $App -eq 'lkin' -and (Test-IsOurs 'lkin')) {
    if ($Command -eq 'open') { Start-Process 'http://localhost:3100/' }
    Write-Step 'LKIN уже работает. Для подготовки версии используйте local\UPDATE-LKIN.cmd.'
    return
  }
  switch ($Command) {
    'open' {
      # После R01 кабинет LKOUT берёт файлы и переписку у LKIN, поэтому ярлык LKOUT поднимает оба сервера.
      $toRun = if ($App -eq 'lkout') { @('lkin', 'lkout') } else { $names }
      Backup-DataOnVersionSwitch
      Prepare-Apps $toRun
      foreach ($n in $toRun) { Start-App $n }
      foreach ($n in $names) { Start-Process ("http://localhost:" + $AppInfo[$n].Port + "/") }
      Write-Host ''
      Write-Host 'Готово. Остановить серверы: СТОП.cmd (или local\STOP.cmd). Журналы: ' $LogRoot
    }
    'start' { Backup-DataOnVersionSwitch; Prepare-Apps $names; foreach ($n in $names) { Start-App $n } }
    'stop' { foreach ($n in $names) { Stop-App $n } }
    'restart' { foreach ($n in $names) { Stop-App $n }; Backup-DataOnVersionSwitch; Prepare-Apps $names; foreach ($n in $names) { Start-App $n } }
    'status' { Show-Status }
    'sync' { Sync-Sources; Write-Step "Рабочая копия обновлена: $RunRoot" }
    'install' { Assert-Node; Sync-Sources; foreach ($p in $PackageDirs) { Install-Deps $p }; foreach ($n in $names) { Install-Deps $AppInfo[$n].Dir } }
    'build' { Prepare-Apps $names }
    'test' { Test-Apps $names }
    'logs' {
      foreach ($n in $names) {
        $log = Join-Path $LogRoot ('server-' + $n + '.log')
        Write-Host "== $log"
        if (Test-Path -LiteralPath $log) { Get-Content -LiteralPath $log -Tail 60 -Encoding UTF8 }
      }
    }
    'shortcuts' { New-Shortcuts }
    'reset-data' { Reset-Data $App }
    'invite' { New-Invite }
  }
} catch {
  Write-Host ''
  Write-Host ('ОШИБКА: ' + $_.Exception.Message) -ForegroundColor Red
  Write-Host "Журналы установки, сборки и серверов: $LogRoot"
  exit 1
}
