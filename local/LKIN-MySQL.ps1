param([string]$DbHost='',[string]$Database='Flux',[string]$DbUser='Flux',[int]$DbPort=3306,[switch]$Tls)
$ErrorActionPreference='Stop'
if (!$DbHost) { $DbHost=Read-Host 'Адрес сервера MySQL' }
if ($DbHost -notmatch '^[a-zA-Z0-9.-]+$' -or $DbPort -lt 1 -or $DbPort -gt 65535) { throw 'Проверьте адрес сервера.' }

$base=if($env:LK_LOCAL_ROOT){$env:LK_LOCAL_ROOT}else{'C:\LK_Cache'}
$env:LK_LOCAL_ROOT=Join-Path $base 'mysql-profile'
$env:NODE_USE_SYSTEM_CA='1'
. (Join-Path $PSScriptRoot 'lk.ps1') status lkin
$portNumber=3110
$addr="http://localhost:$portNumber/"
function Confirm-MySQL {
  $health=Invoke-RestMethod -Uri "http://127.0.0.1:$portNumber/api/health" -TimeoutSec 4 -UseBasicParsing
  if($health.dialect -ne 'mysql' -or $health.ok -eq $false){throw 'На порту 3110 нет работающего LKIN с MariaDB.'}
}
if(Test-PortOpen $portNumber){Confirm-MySQL;Start-Process $addr;return}
Ensure-Dir $StateRoot
$lock=[IO.File]::Open((Join-Path $StateRoot 'mysql-launch.lock'),'OpenOrCreate','ReadWrite','None')
try {
  $env:npm_config_cache=Join-Path $base 'npm-cache'
  $env:npm_config_prefer_offline='true'
  $script:RegistryChecked=$true
  $env:LKIN_TEST_PROFILES='0'
  Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue
  Prepare-Apps @('lkin')
  $dir=Join-Path $RunRoot 'apps\lkin'
  if(!(Test-Path (Join-Path $dir 'prisma-clients\client-mysql\index.js'))){throw 'Не создан клиент MySQL.'}
  if(!$Tls){Write-Warning 'Сервер без TLS. Используйте только доверенную внутреннюю сеть.'}
  $secret=Read-Host "Пароль MariaDB для $DbUser на $DbHost" -AsSecureString
  if(!$secret.Length){throw 'Пустой пароль.'}
  $env:LKIN_DB='mysql'
  $env:LKIN_PORT=[string]$portNumber
  $env:PORT=[string]$portNumber
  $env:LKIN_DATA_DIR=Join-Path $DataRoot 'lkin'
  $env:FLUX_LISTEN_HOST='127.0.0.1'
  $env:SERVICE_KEYS_FILE=Join-Path $DataRoot 'service-keys.json'
  $env:LKOUT_URL='http://127.0.0.1:3000'
  try {
    $pw=[Net.NetworkCredential]::new('',$secret).Password
    $env:DATABASE_URL='mysql://'+[uri]::EscapeDataString($DbUser)+':'+[uri]::EscapeDataString($pw)+'@'+$DbHost+':'+$DbPort+'/'+[uri]::EscapeDataString($Database)
    if($Tls){$env:DATABASE_URL+='?ssl=true'}
    $child=Start-Process -FilePath 'node.exe' -WorkingDirectory $dir -ArgumentList 'dist/server.cjs' -PassThru -WindowStyle Hidden -RedirectStandardOutput (Join-Path $LogRoot 'mysql.log') -RedirectStandardError (Join-Path $LogRoot 'mysql-error.log')
  } finally {
    Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue
    $pw=$null
    $secret.Dispose()
  }
  try {
    $ready=$false
    for($i=0;$i -lt 120;$i++){
      if($child.HasExited){break}
      if(Test-PortOpen $portNumber){Confirm-MySQL;$ready=$true;break}
      Start-Sleep -Milliseconds 750
    }
    if(!$ready){throw "Сервер не запустился. Проверьте $LogRoot"}
    @{pid=$child.Id;started=$child.StartTime.ToString('o')}|ConvertTo-Json|Set-Content (Join-Path $StateRoot 'lkin.pid') -Encoding ASCII
  } catch { if(!$child.HasExited){$child.Kill()};throw }
  Start-Process $addr
} finally {$lock.Dispose()}
