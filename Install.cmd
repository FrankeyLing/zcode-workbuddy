@echo off
setlocal
chcp 65001 >nul
set "NODE=%ProgramFiles%\nodejs\node.exe"
if exist "%NODE%" goto run
echo 请先安装 Node.js 24.2 或更高版本。
pause
exit /b 1
:run
"%NODE%" "%~dp0install.mjs"
if errorlevel 1 goto failed
pause
exit /b 0
:failed
echo 安装未完成。请按上面的提示检查后再试。
pause
exit /b 1
