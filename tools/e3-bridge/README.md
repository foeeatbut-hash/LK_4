# E3Bridge (R24)

Программа в трее Windows для связи E3.series с сервером LKIN без открытых портов.

## Сборка (Windows, .NET Framework 4.8)
`msbuild tools\e3-bridge\E3Bridge.csproj /p:Configuration=Release /p:Platform=x64`

## Проверка
1. Положить рядом с `E3Bridge.exe` файл `bridge.config.json`: `{"ServerUrl":"https://lkin.veza.local"}`.
2. Самопроверка протокола и отмены `apply` на подставном COM: `E3Bridge.exe --test`.
