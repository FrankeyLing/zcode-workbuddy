@echo off
setlocal
chcp 65001 >nul
set "NODE=%ProgramFiles%\nodejs\node.exe"
set "MANAGER=%USERPROFILE%\.zcode\workbuddy-local\manage.mjs"
set "REPORT=%~dp0WorkBuddy.html"
if not exist "%NODE%" goto missing
if not exist "%MANAGER%" goto missing
:menu
echo.
echo   ZCode  /  WorkBuddy
echo.
echo   1   查看最新用量和模型目录
echo   2   启动与检查
echo   3   从 WorkBuddy 刷新模型并同步到 ZCode
echo   4   重启本机服务
echo   5   选择连接方式
echo   6   移除 ZCode 中的 WorkBuddy 连接
echo   0   退出管理菜单
echo.
choice /c 1234560 /n /m "请输入数字 "
if errorlevel 7 exit /b 0
if errorlevel 6 goto remove
if errorlevel 5 goto switch
if errorlevel 4 goto restart
if errorlevel 3 goto refresh
if errorlevel 2 goto status
if errorlevel 1 goto report
exit /b 1
:report
"%NODE%" "%MANAGER%" report "%REPORT%"
if not errorlevel 1 start "" "%REPORT%"
goto menu
:status
"%NODE%" "%MANAGER%" status
goto menu
:refresh
"%NODE%" "%MANAGER%" refresh "%REPORT%"
if not errorlevel 1 start "" "%REPORT%"
goto menu
:restart
"%NODE%" "%MANAGER%" restart
goto menu
:switch
echo.
echo   1   使用已有的 WorkBuddy 国内通道（dsh-connect-workbuddy）
echo   2   使用 @axiaohungry/dsh-llm-workbuddy 的登录账号
echo   3   使用 @axiaohungry/dsh-llm-workbuddy 的开发密钥
echo   0   返回
echo.
echo   选 2 或 3 前，请先在 DeepSeek Harness 内完成对应插件的登录或配置。
echo   第 1 项提供积分面板和签到功能。更换通道后，ZCode 会更新模型目录。
choice /c 1230 /n /m "请输入数字 "
if errorlevel 4 goto menu
if errorlevel 3 goto key
if errorlevel 2 goto login
if errorlevel 1 goto current
goto menu
:key
"%NODE%" "%MANAGER%" switch key
goto menu
:login
"%NODE%" "%MANAGER%" switch login
goto menu
:current
"%NODE%" "%MANAGER%" switch current
goto menu
:remove
echo   此操作会停止服务并移除 WorkBuddy 插件、供应商和会话启动钩子。账号配置和用量记录会保留。
choice /c 01 /n /m "按 0 返回，按 1 确认移除 "
if not errorlevel 2 goto menu
"%NODE%" "%MANAGER%" remove
if errorlevel 1 goto menu
pause
exit /b 0
:missing
echo   请先检查 Node.js 安装，或解压安装包并运行 Install.cmd。
pause
exit /b 1
