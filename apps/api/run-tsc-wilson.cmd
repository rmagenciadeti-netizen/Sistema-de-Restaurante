@echo off
cd /d C:\Users\Ecson\Documents\GitHub\Sistema-de-Restaurante\apps\api
"C:\Program Files\nodejs\node.exe" "..\..\node_modules\typescript\bin\tsc" --noEmit > tsc-wilson.log 2>&1
echo EXIT=%ERRORLEVEL% >> tsc-wilson.log
