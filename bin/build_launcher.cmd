@echo off
rem Rebuild the two native helpers from source with the C# compiler that ships with Windows (.NET Framework 4.x):
rem   CopyCat.exe          <- bin\launcher.cs   (GUI, desktop session redirector)
rem   bin\pip-helper.exe   <- bin\pip-helper.cs (console, Always-on-Top PiP; packaged via extraResources)
setlocal
set "CSC=%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if not exist "%CSC%" set "CSC=%WINDIR%\Microsoft.NET\Framework\v4.0.30319\csc.exe"
if not exist "%CSC%" (
  echo C# compiler not found. Install .NET Framework 4.x.
  exit /b 1
)
pushd "%~dp0.."
"%CSC%" /nologo /target:winexe /optimize+ /win32icon:assets\icon.ico /out:CopyCat.exe bin\launcher.cs || goto :fail
echo Built CopyCat.exe
"%CSC%" /nologo /target:exe /optimize+ /out:bin\pip-helper.exe bin\pip-helper.cs || goto :fail
echo Built bin\pip-helper.exe
popd
exit /b 0
:fail
popd
echo Build failed.
exit /b 1
