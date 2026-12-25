import { NativeShellHost } from './shellHost.js';

/**
 * Скрытые имена папки. Отдельный помощник: без сборки C# он готов за доли
 * секунды и не стоит в очереди за миниатюрами и меню. Признак приходит вместе с
 * перечислением, поэтому каждый файл отдельно не спрашивается. Только читает.
 */
const HIDDEN_SCRIPT = `$ErrorActionPreference = 'Stop'
$utf8 = New-Object System.Text.UTF8Encoding($false)
$reader = New-Object System.IO.StreamReader([Console]::OpenStandardInput(), $utf8)
$writer = New-Object System.IO.StreamWriter([Console]::OpenStandardOutput(), $utf8)
$writer.AutoFlush = $true
$writer.WriteLine('{"ready":true}')
$mask = [int][System.IO.FileAttributes]::Hidden
while ($true) {
  $line = $reader.ReadLine()
  if ($null -eq $line) { break }
  $id = 0
  try {
    $request = $line | ConvertFrom-Json
    $id = $request.id
    $names = New-Object System.Collections.Generic.List[string]
    foreach ($item in (New-Object System.IO.DirectoryInfo($request.args.folder)).EnumerateFileSystemInfos()) { if (([int]$item.Attributes -band $mask) -ne 0) { $names.Add($item.Name) } }
    $writer.WriteLine((ConvertTo-Json -Compress -InputObject @{ id = $id; ok = $true; data = $names.ToArray() }))
  } catch { $writer.WriteLine('{"id":' + $id + ',"ok":false,"code":"HELPER_FAILED"}') }
}
`;
export const hiddenHost = new NativeShellHost({ script: HIDDEN_SCRIPT, requestMs: 4000, startupMs: 20_000, idleMs: 15 * 60_000 });
