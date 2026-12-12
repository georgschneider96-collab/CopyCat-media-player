@echo off
rem Rebuild CopyCat.exe from bin\launcher.cs with the C# compiler that ships with Windows (.NET Framework 4.x).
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
popd
exit /b 0
:fail
popd
echo Build failed.
exit /b 1
