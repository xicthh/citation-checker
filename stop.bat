@echo off
setlocal
cd /d "%~dp0"

set "PORT_NUM=3000"
if defined PORT set "PORT_NUM=%PORT%"

powershell -NoProfile -Command "$conns = Get-NetTCPConnection -LocalPort %PORT_NUM% -State Listen -ErrorAction SilentlyContinue; if ($conns) { $pids = $conns | Select-Object -ExpandProperty OwningProcess -Unique; foreach ($p in $pids) { Stop-Process -Id $p -Force -ErrorAction SilentlyContinue }; Write-Host 'Citation Checker stopped.' } else { Write-Host 'Citation Checker is not running on port %PORT_NUM%.' }"
