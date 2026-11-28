#!/usr/bin/env bash
# Builds the test firmwares (Linux / WSL only; the prebuilt .elf files are versioned,
# so Windows users do not need this script). ZADANI.md §3.1 bod 4, §13.
#
#   firmware/build.sh            build everything
#   firmware/build.sh calibration  build one firmware
#
# Needs a RISC-V GCC (riscv64-unknown-elf-gcc from apt, or xPack riscv-none-elf-gcc),
# newlib headers (libnewlib-dev) and make. ch32fun is cloned at the verified commit
# into firmware/.deps (not versioned).
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CH32FUN_COMMIT="6fb28a82eaa47915455ba239a20692c90d2bb26d"   # ZADANI.md §2.1
DEPS="$HERE/.deps"
CH32FUN_DIR="$DEPS/ch32fun"

if [ ! -d "$CH32FUN_DIR/.git" ]; then
  mkdir -p "$DEPS"
  git clone --quiet https://github.com/cnlohr/ch32fun.git "$CH32FUN_DIR"
fi
git -C "$CH32FUN_DIR" checkout --quiet "$CH32FUN_COMMIT"

export CH32FUN_ROOT="$CH32FUN_DIR"
export CH32FUN_COMMIT

build_own() { # <dir name> <elf name> [<name in prebuilt/>]
  local dir="$HERE/$1"
  echo "== $1"
  make -C "$dir" clean >/dev/null 2>&1 || true
  make -C "$dir" -s all
  mkdir -p "$HERE/prebuilt"
  cp "$dir/$2.elf" "$HERE/prebuilt/${3:-$2}.elf"
  make -C "$dir" clean >/dev/null 2>&1 || true
}

build_example() { # <ch32fun example name>
  local dir="$CH32FUN_DIR/examples/$1"
  echo "== ch32fun example $1"
  make -C "$dir" clean >/dev/null 2>&1 || true
  make -C "$dir" -s "$1.elf"
  mkdir -p "$HERE/prebuilt"
  cp "$dir/$1.elf" "$HERE/prebuilt/$1.elf"
  make -C "$dir" clean >/dev/null 2>&1 || true
}

WHAT="${1:-all}"
if [ "$WHAT" = all ] || [ "$WHAT" = calibration ]; then build_own calibration calibration; fi
if [ "$WHAT" = all ] || [ "$WHAT" = printf_probe ]; then build_own printf_probe printf_probe; fi
if [ "$WHAT" = all ] || [ "$WHAT" = button_input ]; then build_own button_input button_input; fi
if [ "$WHAT" = all ] || [ "$WHAT" = debug_target ]; then build_own debug_target debug_target; fi
# pio_blink.elf is built by PlatformIO with the WCH compiler (docs/GDB.md); this is its GCC substitute (raw XW halfword), kept as pio_blink_gcc.elf
if [ "$WHAT" = all ] || [ "$WHAT" = pio_blink ]; then build_own pio_blink pio_blink pio_blink_gcc; fi
for ex in blink debugprintfdemo self_modify_code function_in_ram; do
  if [ "$WHAT" = all ] || [ "$WHAT" = "$ex" ]; then build_example "$ex"; fi
done
git -C "$CH32FUN_DIR" checkout --quiet -- . 2>/dev/null || true
echo "done: $(ls "$HERE/prebuilt")"
