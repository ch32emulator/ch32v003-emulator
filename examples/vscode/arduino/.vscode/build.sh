#!/bin/sh
# The task "build" on Linux (build.cmd is the same for Windows): finds the Arduino CLI, builds the sketch in this folder into the folder build, and makes
# build/debug.elf, the copy of the program for the debugger (README.md, "Two programs in the folder build").
# -mno-save-restore: without the helpers of the compiler at the start of a function, where GDB would stop on the way through the sketch.
# ARDUINO_CLI and ARDUINO_BOARD come from .vscode/settings.json.
cli="$ARDUINO_CLI"
inside=resources/app/lib/backend/resources/arduino-cli
if [ -z "$cli" ]; then cli=$(command -v arduino-cli); fi
if [ -z "$cli" ]; then
  # the one inside the Arduino IDE
  ide=$(command -v arduino-ide)
  if [ -n "$ide" ]; then ide=$(dirname "$(readlink -f "$ide")"); fi
  for folder in "$ide" /opt/arduino-ide "$HOME/arduino-ide"; do
    if [ -x "$folder/$inside" ]; then cli="$folder/$inside"; break; fi
  done
fi
if [ -z "$cli" ]; then
  echo 'The Arduino CLI was not found. Install the Arduino IDE 2 or the Arduino CLI,'
  echo 'or put the full path of arduino-cli into "arduino.cli" in .vscode/settings.json (README.md, "The Arduino CLI").'
  exit 1
fi
echo "Arduino CLI: $cli"
# the folders of the boards and libraries, when they were changed in the Arduino IDE
config="$HOME/.arduinoIDE/arduino-cli.yaml"
if [ -f "$config" ]; then set -- --config-file "$config"; else set --; fi
exec "$cli" compile --fqbn "$ARDUINO_BOARD" --build-path "$PWD/build" --build-property compiler.c.extra_flags=-mno-save-restore --build-property compiler.cpp.extra_flags=-mno-save-restore --build-property 'recipe.hooks.objcopy.postobjcopy.1.pattern="{compiler.path}{compiler.objcopy.cmd}" -R .init "{build.path}/{build.project_name}.elf" "{build.path}/debug.elf"' "$@" "$PWD"
