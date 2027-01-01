@echo off
rem The task "build" on Windows (build.sh is the same for Linux): finds the Arduino CLI, builds the sketch in this folder into the folder build, and makes
rem build\debug.elf, the copy of the program for the debugger (README.md, "Two programs in the folder build").
rem -mno-save-restore: without the helpers of the compiler at the start of a function, where GDB would stop on the way through the sketch.
rem ARDUINO_CLI and ARDUINO_BOARD come from .vscode\settings.json.
setlocal DisableDelayedExpansion
set "INSIDE=resources\app\lib\backend\resources\arduino-cli.exe"
if defined ARDUINO_CLI goto build
for %%P in (arduino-cli.exe) do set "ARDUINO_CLI=%%~$PATH:P"
if defined ARDUINO_CLI goto build
rem the one inside the Arduino IDE, installed for one user or for all
if exist "%LOCALAPPDATA%\Programs\Arduino IDE\%INSIDE%" set "ARDUINO_CLI=%LOCALAPPDATA%\Programs\Arduino IDE\%INSIDE%"
if defined ARDUINO_CLI goto build
if exist "%ProgramFiles%\Arduino IDE\%INSIDE%" set "ARDUINO_CLI=%ProgramFiles%\Arduino IDE\%INSIDE%"
if defined ARDUINO_CLI goto build
rem installed elsewhere: its installer notes the folder in the registry, as the path of "Uninstall Arduino IDE.exe"
for %%K in (HKCU HKLM) do for /f "tokens=2*" %%A in ('reg query "%%K\Software\Microsoft\Windows\CurrentVersion\Uninstall" /s /d /f "Uninstall Arduino IDE.exe" 2^>nul') do if "%%A"=="REG_SZ" for %%Q in (%%B) do if exist "%%~dpQ%INSIDE%" set "ARDUINO_CLI=%%~dpQ%INSIDE%"
if defined ARDUINO_CLI goto build
rem unpacked from the ZIP: a folder "Arduino IDE" on a drive
for %%D in (C D E F G) do if exist "%%D:\Arduino IDE\%INSIDE%" set "ARDUINO_CLI=%%D:\Arduino IDE\%INSIDE%"
if defined ARDUINO_CLI goto build
echo The Arduino CLI was not found. Install the Arduino IDE 2 or the Arduino CLI,
echo or put the full path of arduino-cli.exe into "arduino.cli" in .vscode\settings.json (README.md, "The Arduino CLI").
exit /b 1

:build
echo Arduino CLI: "%ARDUINO_CLI%"
rem the folders of the boards and libraries, when they were changed in the Arduino IDE
set "CONFIG="
if exist "%USERPROFILE%\.arduinoIDE\arduino-cli.yaml" set CONFIG=--config-file "%USERPROFILE%\.arduinoIDE\arduino-cli.yaml"
"%ARDUINO_CLI%" compile --fqbn "%ARDUINO_BOARD%" --build-path "%CD%\build" --build-property "compiler.c.extra_flags=-mno-save-restore" --build-property "compiler.cpp.extra_flags=-mno-save-restore" --build-property "recipe.hooks.objcopy.postobjcopy.1.pattern=\"{compiler.path}{compiler.objcopy.cmd}\" -R .init \"{build.path}/{build.project_name}.elf\" \"{build.path}/debug.elf\"" %CONFIG% "%CD%"
exit /b %ERRORLEVEL%
