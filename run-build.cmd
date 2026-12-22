@echo off 
cd /d C:\Users\Ecson\Documents\GitHub\Sistema-de-Restaurante 
npm run build --workspace apps/api > build-api7.log 2>&1 
echo EXIT=%25ERRORLEVEL%25 >> build-api7.log
