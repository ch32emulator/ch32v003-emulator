#!/usr/bin/env bash
# Runs one image of a two-board probe (docs/PRUZKUM-PERIFERII.md 9) on both boards at once and captures both outputs:
#   twoboard.sh <elf> <log prefix> [prefix of the lines] [timeout s]
# -> <log prefix>-e8f1abcd5331be73.log (board A, LinkE 7DBE8F06035B) and <log prefix>-db0dabcd454dbe73.log (board B, LinkE 69618F06EEFE), appended.
set -u
ELF="$1"; OUT="$2"; PFX="${3:-I2CPROBE}"; TMO="${4:-600}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
riscv64-unknown-elf-objcopy -O binary "$ELF" "$TMP/p.bin"
python3 "$HERE/bench.py" 7DBE8F06035B "$TMP/p.bin" "$OUT-e8f1abcd5331be73.log" --append --end "$PFX.END" --prefix "$PFX" --timeout "$TMO" &
A=$!
python3 "$HERE/bench.py" 69618F06EEFE "$TMP/p.bin" "$OUT-db0dabcd454dbe73.log" --append --end "$PFX.END" --prefix "$PFX" --timeout "$TMO" &
B=$!
wait $A; RA=$?
wait $B; RB=$?
exit $(( RA | RB ))
