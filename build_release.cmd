@echo off
rem Runs the tests, then builds the installer and the portable exe into dist\. Log: dist\build-log.txt
pushd "%~dp0"
if not exist dist mkdir dist
set "LOG=dist\build-log.txt"
echo === npm test === > "%LOG%"
call npm test >> "%LOG%" 2>&1
if errorlevel 1 (
  echo TESTS FAILED - build skipped >> "%LOG%"
  goto :end
)
echo === npm run dist === >> "%LOG%"
call npm run dist >> "%LOG%" 2>&1
echo Build exit code: %ERRORLEVEL% >> "%LOG%"
:end
echo DONE >> "%LOG%"
popd
