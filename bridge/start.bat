@echo off
setlocal
chcp 65001 >nul 2>nul
cd /d "%~dp0"
title Take Your Stream Chat Bridge
where node >nul 2>nul
if errorlevel 1 goto nonode
node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 18 ? 0 : 1)" >nul 2>nul
if errorlevel 1 goto oldnode
node src\index.js --open %*
set CODE=%errorlevel%
echo.
if not "%CODE%"=="0" echo [EN] The Bridge stopped with code %CODE%. / [VI] Bridge da dung voi ma %CODE%.
pause
exit /b %CODE%

:nonode
echo.
echo [EN] Node.js was not found. Install the LTS version from https://nodejs.org
echo      (or run: winget install OpenJS.NodeJS.LTS) and start this file again.
echo [VI] Chua co Node.js. Hay cai ban LTS tai https://nodejs.org
echo      (hoac chay: winget install OpenJS.NodeJS.LTS) roi mo lai file nay.
echo.
pause
exit /b 1

:oldnode
echo.
echo [EN] Node.js 18 or newer is required. Please update it from https://nodejs.org
echo [VI] Can Node.js 18 tro len. Hay cap nhat tai https://nodejs.org
echo.
pause
exit /b 1
