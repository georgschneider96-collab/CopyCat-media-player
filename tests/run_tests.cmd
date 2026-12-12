@echo off
rem Runs the CopyCat test suite and saves the result to tests\last-test-output.txt
pushd "%~dp0.."
call npm test > tests\last-test-output.txt 2>&1
echo Exit code: %ERRORLEVEL% >> tests\last-test-output.txt
popd
