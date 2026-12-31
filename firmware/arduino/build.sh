#!/usr/bin/env bash
# Builds the Arduino sketches of this folder the way the Arduino IDE does (faze/F16-arduino.md, M43; Linux only, the .elf files are versioned):
#
#   firmware/arduino/build.sh              every sketch -> firmware/prebuilt/arduino_<sketch>.elf
#   firmware/arduino/build.sh blink        one sketch
#   firmware/arduino/build.sh --sources    the files of the core that the examples step through -> firmware/vendor/arduino_core_ch32
#
# The Arduino CLI and the core for the CH32 with the compiler of WCH (about 270 MB to download, 900 MB on the disk) go into a folder of their own outside the
# repository: $ARDUINO_CH32_DIR, else ~/arduino-ch32. Nothing is added to PATH, and the scripts of the packages that ask for sudo (USB rules for the programmer)
# are not run. Why not with the compiler alone: which interrupt handler wins depends on the order in which the Arduino tools put the files into the archive.
set -euo pipefail

CLI_VERSION="1.6.1"
CLI_SHA256="dfc19ec8da960ac5ab8b527a8964ce1ba9252b29bf025971c496efc3294f24c4"
CORE_VERSION="1.0.8"
CORE_COMMIT="ac5f6d99f098bc1183b3d6b2b2a294bbb9bff88a"   # github.com/openwch/arduino_core_ch32, tag 1.0.8
# the settings of the menu Tools: the defaults, and the debug symbols
BOARD="WCH:ch32v:CH32V00x_EVT:pnum=CH32V003F4,clock=48MHz_HSI,opt=osstd,dbg=enable_sym,rtlib=nano"

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TOOLS="${ARDUINO_CH32_DIR:-$HOME/arduino-ch32}"
CLI="$TOOLS/cli/arduino-cli"
CORE="$TOOLS/data/packages/WCH/hardware/ch32v/$CORE_VERSION"

if [ ! -x "$CLI" ]; then
  mkdir -p "$TOOLS/download" "$TOOLS/cli"
  curl -sSfL -o "$TOOLS/download/cli.tar.gz" "https://github.com/arduino/arduino-cli/releases/download/v$CLI_VERSION/arduino-cli_${CLI_VERSION}_Linux_64bit.tar.gz"
  echo "$CLI_SHA256  $TOOLS/download/cli.tar.gz" | sha256sum --check --quiet
  tar -xzf "$TOOLS/download/cli.tar.gz" -C "$TOOLS/cli"
fi
cat > "$TOOLS/arduino-cli.yaml" <<YAML
board_manager:
  additional_urls:
    - https://github.com/openwch/board_manager_files/raw/main/package_ch32v_index.json
directories:
  data: $TOOLS/data
  downloads: $TOOLS/download/staging
  user: $TOOLS/user
metrics:
  enabled: false
updater:
  enable_notification: false
YAML
cli() { "$CLI" --config-file "$TOOLS/arduino-cli.yaml" --no-color "$@"; }
if [ ! -d "$CORE" ]; then
  cli core update-index
  cli core install "WCH:ch32v@$CORE_VERSION" --skip-post-install   # (checks the sums of the package index)
fi

if [ "${1:-}" = --sources ]; then
  VENDOR="$HERE/../vendor/arduino_core_ch32"
  while read -r file; do
    mkdir -p "$VENDOR/$(dirname "$file")"
    cp "$CORE/$file" "$VENDOR/$file"
  done < "$VENDOR/files.txt"
  echo "$(wc -l < "$VENDOR/files.txt") files of the commit $CORE_COMMIT"
  exit 0
fi

# The paths in the debug information: the core as in a usual installation, so that they do not depend on this computer
MAP="-ffile-prefix-map=$TOOLS/data=/Arduino15 -ffile-prefix-map=$TOOLS/build=/build -ffile-prefix-map=$HERE=/firmware/arduino"
cd "$HERE"
build() { # <sketch>
  echo "== $1"
  local out="$TOOLS/build/$1"   # (always the same folder: the compiled core is taken from the cache)
  rm -rf "$out"
  # (build.usb_flags is empty for this chip and goes to C, C++ and the start-up code alike)
  cli compile --quiet -b "$BOARD" --build-path "$out" --build-property "build.usb_flags=$MAP" "$HERE/$1"
  cp "$out/$1.ino.elf" "$HERE/../prebuilt/arduino_$1.elf"
}
if [ $# -gt 0 ]; then for s in "$@"; do build "$s"; done
else
  build blink   # (the first one compiles the core, the others take it from the cache)
  for d in "$HERE"/*/; do n="$(basename "$d")"; [ "$n" = blink ] || echo "$n"; done | xargs -P 3 -n 1 "$HERE/build.sh"
fi
