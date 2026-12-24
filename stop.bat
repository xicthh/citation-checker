@echo off
setlocal EnableDelayedExpansion
cd /d "%~dp0"

set "PORT_NUM=3000"
if defined PORT set "PORT_NUM=%PORT%"

powershell -NoProfile -Command ^
  "$port = [int]%PORT_NUM%;" ^
  "$stopped = $false;" ^
  "try {" ^
  "  $conns = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction Stop;" ^
  "  $pids = $conns | Select-Object -ExpandProperty OwningProcess -Unique;" ^
  "  foreach ($p in $pids) { if ($p -gt 0) { Stop-Process -Id $p -Force -ErrorAction SilentlyContinue; $stopped = $true } }" ^
  "} catch {" ^
  "  $lines = netstat -ano | Select-String -Pattern (':\s*' + $port + '\s+.*LISTENING\s+(\d+)$');" ^
  "  foreach ($line in $lines) { $pidVal = [int]($line.Matches[0].Groups[1].Value); if ($pidVal -gt 0) { Stop-Process -Id $pidVal -Force -ErrorAction SilentlyContinue; $stopped = $true } }" ^
  "}" ^
  "if ($stopped) { Write-Host 'Citation Checker stopped.' } else { Write-Host ('Citation Checker is not running on port ' + $port + '.') }"

timeout /t 2 /nobreak >nul
