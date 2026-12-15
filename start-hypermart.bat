@echo off
title HyperMart - local server
cd /d "%~dp0"
echo.
echo  ==== HyperMart local start ====
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo  [PROBLEM] Node.js is not installed.
  echo  Install the LTS version from https://nodejs.org , then double-click this file again.
  start https://nodejs.org
  goto :fail
)
for /f "tokens=1 delims=." %%v in ('node -p "process.versions.node"') do set NODEMAJOR=%%v
echo  Node.js version:
node -v
if %NODEMAJOR% LSS 18 (
  echo  [PROBLEM] Node.js is too old. Install v20 or v22 LTS from https://nodejs.org
  goto :fail
)

if not exist package.json (
  echo  [PROBLEM] package.json not found. Put this file inside the Hyper_Mart folder.
  goto :fail
)

if not exist node_modules (
  echo.
  echo  Installing packages - first time only, takes a few minutes...
  call npm install
  if errorlevel 1 (
    echo  [PROBLEM] npm install failed. Take a screenshot of the text above.
    goto :fail
  )
)

echo.
echo  Starting HyperMart. Chrome will open http://localhost:3000 in about 20 seconds.
echo  KEEP THIS WINDOW OPEN while you use the site. Close it to stop.
echo.
start "" cmd /c "timeout /t 20 >nul & start http://localhost:3000"
call npm run dev
echo.
echo  [STOPPED] The server stopped. If there is red text above, take a screenshot of it.

:fail
echo.
pause
