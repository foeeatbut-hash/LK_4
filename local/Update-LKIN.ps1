# Windows PowerShell 5.1. Работающая копия и данные не участвуют в сборке.
param([ValidateSet('Prepare','Notify','BuildOnly','Stage','Claim','Live','LiveClaim')][string]$Action='Prepare',[string]$ReleaseId='')
$ErrorActionPreference='Stop'
$updater=$PSCommandPath
. (Join-Path $PSScriptRoot 'lk.ps1') status lkin
# Кнопка в окне запускает установленную копию этого файла (S22), и «папка рядом» для неё — рабочая
# копия, а не исходники: собиралась бы снова старая версия. Папку исходников передаёт lkin-start.cjs.
if ($env:LK_UPDATE_SOURCE) {
  if (!(Test-Path -LiteralPath (Join-Path $env:LK_UPDATE_SOURCE 'apps\lkin\package.json'))) { throw "Папка исходников недоступна: $env:LK_UPDATE_SOURCE" }
  $SourceRoot=(Resolve-Path -LiteralPath $env:LK_UPDATE_SOURCE).Path.TrimEnd('\')
} elseif (($SourceRoot+'\').StartsWith($LocalRoot.TrimEnd('\')+'\',[StringComparison]::OrdinalIgnoreCase)) {
  # Окно прежней версии папку не передаёт: берём ту, из которой LKIN запускали последний раз
  $lastSource=Join-Path $StateRoot 'last-source.txt'
  $from=if(Test-Path -LiteralPath $lastSource){(Get-Content -LiteralPath $lastSource -Raw -Encoding UTF8).Trim().TrimEnd('\')}else{''}
  if (!$from -or ![IO.Path]::IsPathRooted($from) -or !(Test-Path -LiteralPath (Join-Path $from 'apps\lkin\package.json'))) {
    throw 'Не найдена папка исходников LKIN. Запустите ЗАПУСК.cmd из неё один раз.'
  }
  $SourceRoot=$from
}
$updates=Join-Path $LocalRoot 'updates-lkin'
Ensure-Dir $updates
$pending=Join-Path $updates 'ready.json'
$running=Join-Path $updates 'active.txt'
$cabinet=Join-Path $updates 'lkout.txt'
$normal=$RunRoot
function Lock-Update {
  try { return [IO.File]::Open((Join-Path $updates 'update.lock'),'OpenOrCreate','ReadWrite','None') }
  catch { throw 'Обновление уже готовится или применяется. Повторите позже.' }
}
function Active-Slot {
  if (!(Test-Path -LiteralPath $running)) { return 'base' }
  $value=[IO.File]::ReadAllText($running).Trim()
  if ($value -cnotin @('A','B','base')) { throw 'Повреждена запись активной сборки.' }
  return $value
}
# Из какой сборки запущен кабинет LKOUT (меняется вместе с LKIN)
function Cabinet-Slot {
  if (!(Test-Path -LiteralPath $cabinet)) { return 'base' }
  $value=[IO.File]::ReadAllText($cabinet).Trim()
  if ($value -cnotin @('A','B')) { return 'base' }
  return $value
}
function Run-Path([string]$slot) {
  if ($slot -eq 'base') { return $normal }
  if ($slot -cnotin @('A','B')) { throw 'Неверная сборка.' }
  return Join-Path $updates "$slot\run"
}
function Save-Flag($path,$value) {
  $tmp=$path+'.new'
  [IO.File]::WriteAllText($tmp,$value,[Text.UTF8Encoding]::new($false))
  if ([IO.File]::Exists($path)) { [IO.File]::Replace($tmp,$path,$path+'.previous') }
  else { [IO.File]::Move($tmp,$path) }
}
function Read-Ready {
  if (Test-Path -LiteralPath $pending) { return ([IO.File]::ReadAllText($pending)|ConvertFrom-Json) }
}
function Check-Build($root) {
  $dist=Join-Path $root 'apps\lkin\dist'
  foreach($part in @('index.html','server.cjs')) {
    if ((Get-Item -LiteralPath (Join-Path $dist $part)).Length -le 0) { throw "Пустой файл $part" }
  }
  $out=Join-Path $root 'apps\lkout'
  $sum=''
  foreach($file in @((Join-Path $dist 'server.cjs'),(Join-Path $dist 'index.html'),(Join-Path $out 'dist\index.html'),(Join-Path $out 'server\index.ts'))) {
    if ((Get-Item -LiteralPath $file).Length -le 0) { throw "Пустой файл $file" }
    $sum+=(Get-FileHash -LiteralPath $file).Hash
  }
  return $sum
}
# Перезапуск кабинета из указанной сборки. Остановленный кабинет не запускаем.
# Новая сборка не поднялась — возвращаем прежнюю и сообщаем об ошибке: LKIN тогда тоже остаётся прежним.
function Restart-Cabinet([string]$slot) {
  if (!((Test-PortOpen $AppInfo.lkout.Port) -and (Test-IsOurs 'lkout'))) { return }
  # Переменные LKIN, доставшиеся от его сервера, кабинету не нужны
  foreach($v in @('LKIN_DATA_DIR','LKIN_DB','LKIN_PORT','LKIN_TEST_PROFILES','LKIN_LIVE','FLUX_LISTEN_HOST','LKOUT_URL')) { Remove-Item ("Env:$v") -ErrorAction SilentlyContinue }
  $before=Cabinet-Slot
  $RunRoot=Run-Path $before
  Stop-App 'lkout'
  for($i=0;$i -lt 40 -and (Test-PortOpen $AppInfo.lkout.Port);$i++){Start-Sleep -Milliseconds 250}
  try {
    $RunRoot=Run-Path $slot
    Start-App 'lkout'
    Save-Flag $cabinet $slot
  } catch {
    $problem=$_.Exception.Message
    $RunRoot=Run-Path $before
    if ($before -ne $slot -and !(Test-PortOpen $AppInfo.lkout.Port)) { Start-App 'lkout' }
    throw "Новая сборка кабинета не запустилась. $problem"
  }
}
function Prepare-Release {
  $guard=Lock-Update
  try {
    $old=Active-Slot
    $slot=if($old -eq 'A'){'B'}else{'A'}
    # Кабинет может ещё работать из папки, куда пойдёт сборка: берём другую, а если её занимает
    # LKIN — сначала переводим кабинет на сборку LKIN.
    if ((Cabinet-Slot) -eq $slot -and (Test-PortOpen $AppInfo.lkout.Port)) {
      if ($old -eq 'base') { $slot=if($slot -eq 'A'){'B'}else{'A'} } else { Restart-Cabinet $old }
    }
    $RunRoot=Run-Path $slot
    $StateRoot=Join-Path $updates "$slot\state"
    $LogRoot=Join-Path $updates "$slot\logs"
    $DataRoot=Join-Path $updates "$slot\empty"
    $ForceBuild=$true
    # Для Build-App (lk.ps1): без Git обновление собирается, только если редакторов Офиса нет и сейчас
    $CurrentHasOffice=Test-Path -LiteralPath (Join-Path (Run-Path $old) 'apps\lkin\public\genoffice\SOURCE.txt')
    if ($Action -eq 'BuildOnly' -and (Test-Path -LiteralPath $pending)) { throw 'Сначала примените уже подготовленную версию.' }
    if (Test-Path -LiteralPath $pending) { Remove-Item -LiteralPath $pending }
    # Исключаем слияние старой и новой сборки при синхронизации.
    $script:RegistryChecked=$true
    $env:npm_config_prefer_offline='true'
    $existing=Join-Path $normal 'apps\lkin'
    $engine=Join-Path $existing 'node_modules\@prisma\engines\schema-engine-windows.exe'
    $oldLock=Join-Path $existing 'package-lock.json'
    $newLock=Join-Path $SourceRoot 'apps\lkin\package-lock.json'
    if ((Test-Path $engine) -and (Test-Path $oldLock) -and ((Get-FileHash $oldLock).Hash -eq (Get-FileHash $newLock).Hash)) {
      $env:PRISMA_SCHEMA_ENGINE_BINARY=$engine
    }
    Prepare-Apps @('lkin','lkout')
    $appDir=Join-Path $RunRoot 'apps\lkin'
    Invoke-Logged $appDir 'node --check dist/server.cjs' 'syntax'
    foreach($test in @('test-e3-unitr','test-unitr-roundtrip','test-verosa-transfer')) {
      if(Test-Path -LiteralPath (Join-Path $appDir "scripts\$test.ts")) {
        Invoke-Logged $appDir "node node_modules/tsx/dist/cli.mjs scripts/$test.ts" $test
      }
    }
    $digest=Check-Build $RunRoot
    if ($Action -eq 'BuildOnly') { Write-Step "Проверено: $RunRoot"; return }
    $info=@{slot=$slot; previous=$old; digest=$digest; id=[guid]::NewGuid().ToString(); time=(Get-Date -Format 'dd.MM HH:mm')}
    Save-Flag $pending ($info|ConvertTo-Json -Compress)
    Write-Step 'Обновление готово. Перезапуск только после подтверждения в области уведомлений Windows.'
  } finally { $guard.Dispose() }
}
function Apply-Release($expected) {
  $guard=Lock-Update
  try {
    $info=Read-Ready
    if (!$info -or $expected -ne $info.id -or $info.previous -ne (Active-Slot) -or $info.slot -eq $info.previous) { throw 'Версия изменилась. Повторите выбор.' }
    $RunRoot=Run-Path $info.slot
    if ((Check-Build $RunRoot) -ne $info.digest) { throw 'Сборка изменилась. Подготовьте её повторно.' }
    Restart-Cabinet $info.slot
    $port=$AppInfo.lkin.Port
    $wasOpen=Test-PortOpen $port
    if ($wasOpen) {
      if (!(Test-IsOurs 'lkin')) { throw 'На порту LKIN работает другая программа.' }
      $meta=Get-Content -LiteralPath (Join-Path $StateRoot 'lkin.pid') -Raw | ConvertFrom-Json
      $proc=Get-Process -Id ([int]$meta.pid)
      if ($proc.ProcessName -notin @('cmd','node') -or [Math]::Abs(($proc.StartTime.ToUniversalTime()-([datetime]$meta.started).ToUniversalTime()).TotalSeconds) -gt 10) { throw 'Не удалось подтвердить процесс LKIN.' }
      # Не закрываем процесс, если сменился владелец порта или старый запуск завершился.
      if ($proc.HasExited) { throw 'LKIN уже завершил работу. Повторите запуск.' }
      Stop-PidSafe $proc.Id
      for($i=0;$i -lt 40 -and (Test-PortOpen $port);$i++){Start-Sleep -Milliseconds 250}
      if(Test-PortOpen $port){throw 'Порт LKIN всё ещё занят.'}
    }
    try {
      Save-Flag $running $info.slot
      Start-App 'lkin'
      if(!(Test-IsOurs 'lkin')){throw 'Новая версия не ответила.'}
    } catch {
      $problem=$_.Exception.Message
      if (!(Test-PortOpen $port)) {
        Save-Flag $running $info.previous
        $RunRoot=Run-Path $info.previous
        if($wasOpen){Start-App 'lkin'}
      }
      throw "Ошибка запуска. $problem"
    }
    Remove-Item -LiteralPath $pending
  } finally { $guard.Dispose() }
}
function Show-Update {
  Add-Type -AssemblyName System.Windows.Forms
  Add-Type -AssemblyName System.Drawing
  $tray=[Windows.Forms.NotifyIcon]::new()
  $menu=[Windows.Forms.ContextMenuStrip]::new()
  $button=$menu.Items.Add('Перезапустить LKIN')
  $later=$menu.Items.Add('Напомнить через 15 минут')
  $timer=[Windows.Forms.Timer]::new()
  $timer.Interval=900000
  $notify={
    $tray.Visible=$true
    $tray.ShowBalloonTip(8000,'LKIN','Обновление готово. Сохраните работу и выберите «Перезапустить LKIN».',[Windows.Forms.ToolTipIcon]::Info)
  }
  $apply={
    $timer.Stop()
    try {
      $msg="Обновление от $($release.time). Сохраните документы во всех вкладках LKIN. Несохранённые изменения могут быть потеряны. Перезапустить сейчас?"
      if ([Windows.Forms.MessageBox]::Show($msg,'LKIN — обновление','YesNo','Question','Button2') -eq 'Yes') {
        $tray.Text='LKIN — перезапуск'
        Apply-Release $release.id
        Start-Process 'http://localhost:3100/'
        [Windows.Forms.Application]::ExitThread()
      }
    } catch {
      $tray.Text='LKIN — обновление'
      [void][Windows.Forms.MessageBox]::Show($_.Exception.Message,'LKIN')
    }
  }
  $watch=[Windows.Forms.Timer]::new()
  $watch.Interval=3000
  $watch.Add_Tick({try {if((Read-Ready).id -ne $release.id){[Windows.Forms.Application]::ExitThread()}}catch{}})
  try {
    $release=Read-Ready
    if(!$release){throw 'Нет готового обновления.'}
    function New-UpdateIcon([string]$color) {
      $image=[Drawing.Bitmap]::new(32,32)
      $g=[Drawing.Graphics]::FromImage($image)
      $brush=[Drawing.SolidBrush]::new([Drawing.ColorTranslator]::FromHtml($color))
      $pen=[Drawing.Pen]::new([Drawing.Color]::White,3.5)
      try {
        $g.SmoothingMode='AntiAlias'
        $g.FillEllipse($brush,1,1,30,30)
        $g.DrawLine($pen,16,7,16,21)
        $g.DrawLine($pen,9,14,16,7)
        $g.DrawLine($pen,16,7,23,14)
        $g.DrawLine($pen,9,24,23,24)
        return [Drawing.Icon]::FromHandle($image.GetHicon())
      } finally { $g.Dispose();$brush.Dispose();$pen.Dispose();$image.Dispose() }
    }
    $bright=New-UpdateIcon '#14B892'
    $dark=New-UpdateIcon '#087C72'
    $tray.Icon=$bright
    $pulse=[Windows.Forms.Timer]::new()
    $pulse.Interval=1100
    $pulse.Add_Tick({
      if($tray.Icon -eq $bright){$tray.Icon=$dark}else{$tray.Icon=$bright}
    })
    $pulse.Start()
    $tray.Text='LKIN — доступно обновление'
    $tray.ContextMenuStrip=$menu
    $button.Add_Click($apply)
    $tray.Add_BalloonTipClicked($apply)
    $tray.Add_MouseClick({param($sender,$event) if($event.Button -eq 'Left'){$menu.Show([Windows.Forms.Cursor]::Position)}})
    $later.Add_Click({$tray.Visible=$false;$timer.Start()})
    $timer.Add_Tick({$timer.Stop(); & $notify})
    & $notify
    $watch.Start()
    [Windows.Forms.Application]::Run()
  } finally { $tray.Visible=$false;$timer.Dispose();$watch.Dispose();if($pulse){$pulse.Dispose()};if($dark){$dark.Dispose()};if($bright){$bright.Dispose()};$tray.Dispose();$menu.Dispose() }
}
# Обновление без сборки (LKIN_LIVE, lkin-start.cjs). Live: перенести изменённые файлы и проверить, что
# код сервера читается; работающий LKIN при этом не трогается. LiveClaim: LKIN уже остановлен —
# зависимости, клиенты базы и редакторы Офиса, если они изменились, и перезапуск кабинета.
function Prepare-LiveUpdate {
  $guard=Lock-Update
  try {
    if (Test-Path -LiteralPath $pending) { Remove-Item -LiteralPath $pending }
    Sync-Sources
    $same=$true
    foreach($d in ($PackageDirs+@('apps\lkin','apps\lkout'))) {
      $hash=(Get-FileHash -LiteralPath (Join-Path $RunRoot "$d\package-lock.json") -Algorithm SHA256).Hash
      if ((Read-Stamp (($d -replace '[\\/]','_')+'.lock')) -ne $hash) { $same=$false }
    }
    # С новыми зависимостями проверять рано: их ещё нет
    if ($same) {
      Invoke-Logged (Join-Path $RunRoot 'apps\lkin') 'npx --no-install esbuild server.ts --bundle --platform=node --format=cjs --packages=external --outfile=.cache/check-server.cjs' 'check-lkin'
      Build-App 'lkout'
    }
    Update-Office -Ahead
    $info=@{slot='base'; previous='base'; live=$true; id=[guid]::NewGuid().ToString(); time=(Get-Date -Format 'dd.MM HH:mm')}
    Save-Flag $pending ($info|ConvertTo-Json -Compress)
    Write-Step 'Новые файлы перенесены. Осталось перезапустить программы.'
  } finally { $guard.Dispose() }
}
function Complete-LiveUpdate($expected) {
  $guard=Lock-Update
  try {
    $info=Read-Ready
    if (!$info -or !$info.live -or $info.id -ne $expected) { throw 'Обновление устарело.' }
    Remove-Item -LiteralPath $pending
    foreach($v in @('LKIN_DATA_DIR','LKIN_DB','LKIN_PORT','LKIN_TEST_PROFILES','LKIN_LIVE','FLUX_LISTEN_HOST','LKOUT_URL')) { Remove-Item ("Env:$v") -ErrorAction SilentlyContinue }
    $open=(Test-PortOpen $AppInfo.lkout.Port) -and (Test-IsOurs 'lkout')
    if ($open) {
      $RunRoot=Run-Path (Cabinet-Slot)
      Stop-App 'lkout'
      $RunRoot=$normal
      for($i=0;$i -lt 40 -and (Test-PortOpen $AppInfo.lkout.Port);$i++){Start-Sleep -Milliseconds 250}
    }
    try { Prepare-Apps @('lkin','lkout') }
    finally { if ($open) { Start-App 'lkout' } }
  } finally { $guard.Dispose() }
}
if ($Action -eq 'Live') { Prepare-LiveUpdate; return }
if ($Action -eq 'LiveClaim') { Complete-LiveUpdate $ReleaseId; return }
if ($Action -eq 'Claim') {
  $guard=Lock-Update
  try {
    $info=Read-Ready
    if (!$info -or $info.id -ne $ReleaseId -or $info.previous -ne (Active-Slot) -or $info.slot -notin @('A','B') -or $info.slot -eq $info.previous) {throw 'Сборка устарела.'}
    if ((Check-Build (Run-Path $info.slot)) -ne $info.digest) { throw 'Сборка изменилась.' }
    Restart-Cabinet $info.slot
    Save-Flag $running $info.slot
    Remove-Item -LiteralPath $pending
  } finally { $guard.Dispose() }
  return
}
if ($Action -eq 'Notify') { Show-Update; return }
Prepare-Release
if ($Action -eq 'Prepare') {
  Start-Process -FilePath 'powershell.exe' -ArgumentList ('-NoProfile -STA -ExecutionPolicy Bypass -File "' + $updater + '" Notify') -WindowStyle Hidden
}
