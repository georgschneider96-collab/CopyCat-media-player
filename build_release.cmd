@echo off
rem Runs the tests, then builds the installer and the portable exe into dist\. Output: dist-build-log.txt
pushd "%~dp0"
echo === npm test === > dist-build-log.txt
call npm test >> dist-build-log.txt 2>&1
if errorlevel 1 (
  echo TESTS FAILED - build skipped >> dist-build-log.txt
  goto :end
)
echo === npm run dist === >> dist-build-log.txt
call npm run dist >> dist-build-log.txt 2>&1
echo Build exit code: %ERRORLEVEL% >> dist-build-log.txt
:end
echo DONE >> dist-build-log.txt
popd
