#!/usr/bin/env bash
# The bench of the core probes (docs/PRUZKUM-PERIFERII.md 8) on one board, from the prebuilt ELFs:
#   core_bench.sh <programmer serial> <out dir> [probes|cold|e4|all]
# probes: probe_core_a1 … a3 and probe_core_b1, b3, two runs each   -> <out>/probe-core-a-<UID>.log, probe-core-b-<UID>.log
# cold:   probe_core_b2: upload (prints the attached record), five cold starts (power off 4 s, on without the debugger: minichlink -ktf, -k3), a terminal prints all
#                                                                      -> <out>/probe-core-b2-<UID>.log
# e4:     probe_core_e4_0 … 7: the counters when the programmer halts the core (minichlink -kr) and 0.5 s behind the resume (-e), with the wall clock of the bench
#                                                                      -> <out>/probe-core-e4-<UID>.log (raw SRAM dumps, docs/PROGRAMATOR.md)
# The programmer is always chosen by its serial number. Only one minichlink at a time per programmer.
set -u
S="$1"; OUT="$2"; WHAT="${3:-all}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PRE="$HERE/../prebuilt"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
bin() { riscv64-unknown-elf-objcopy -O binary "$PRE/$1.elf" "$TMP/$1.bin"; echo "$TMP/$1.bin"; }
uid() { minichlink -l "$S" -i 2>&1 | awk '/R32_ESIG_UNIID1/ {a=$2} /R32_ESIG_UNIID2/ {b=$2} END {print a b}'; }
U="$(uid)"
[ -n "$U" ] || { echo "no chip behind $S" >&2; exit 2; }
mkdir -p "$OUT"
probe() { # <elf> <log>
  python3 "$HERE/bench.py" "$S" "$(bin "$1")" "$2" --append --timeout 240 || echo "$1: no end" >&2
}
if [ "$WHAT" = probes ] || [ "$WHAT" = all ]; then
  for run in 1 2; do
    for p in a1 a2 a3; do probe "probe_core_$p" "$OUT/probe-core-a-$U.log"; done
    for p in b1 b3; do probe "probe_core_$p" "$OUT/probe-core-b-$U.log"; done
  done
fi
if [ "$WHAT" = cold ] || [ "$WHAT" = all ]; then
  L="$OUT/probe-core-b2-$U.log"
  python3 "$HERE/bench.py" "$S" "$(bin probe_core_b2)" "$L" --append --timeout 60
  for i in 1 2 3 4 5; do
    minichlink -ktf -l "$S" >/dev/null 2>&1; sleep 4; minichlink -k3 -l "$S" >/dev/null 2>&1; sleep 3
  done
  python3 "$HERE/bench.py" "$S" "$TMP/probe_core_b2.bin" "$L" --no-write --append --timeout 60
fi
if [ "$WHAT" = e4 ] || [ "$WHAT" = all ]; then
  L="$OUT/probe-core-e4-$U.log"
  rd() { minichlink -kr + 0x20000640 48 -l "$S" 2>&1 | grep "^2000" | tr '\n' ' '; }
  go() { minichlink -e -l "$S" >/dev/null 2>&1; }
  for c in 0 1 2 3 4 5 6 7; do
    python3 -c "import sys; d=open(sys.argv[1],'rb').read(); open(sys.argv[2],'wb').write(d+b'\xff'*(16384-len(d)))" "$(bin "probe_core_e4_$c")" "$TMP/e4.bin"
    minichlink -l "$S" -w "$TMP/e4.bin" flash -b >/dev/null 2>&1
    minichlink -l "$S" -h >/dev/null 2>&1 # sets the interface up without the exit: the -k commands work behind it
    sleep 2; rd >/dev/null; go; sleep 2
    t0=$(date +%s%N); a=$(rd); sleep 1; go; sleep 0.5; t1=$(date +%s%N); b=$(rd); go
    { echo "cfg $c wall_ms $(( (t1 - t0) / 1000000 ))"; echo "A $a"; echo "B $b"; } >> "$L"
  done
fi
echo "$U"
