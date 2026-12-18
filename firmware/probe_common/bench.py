#!/usr/bin/env python3
"""Runs a probe on a board and captures its output (docs/PRUZKUM-PERIFERII.md, docs/PROGRAMATOR.md).

    bench.py <programmer serial> <probe.bin> <log> [--end COREPROBE.END] [--timeout 120] [--no-write]

The image is padded with 0xff to the whole flash (16 KB), so that a mark the probe leaves in the last page is erased by every new upload.
minichlink writes it and attaches the terminal in one run (-T restarts the chip); the capture ends when the end line arrives, then the terminal is
interrupted (SIGINT) and `minichlink -i` ends the session cleanly. The programmer is always chosen by its serial number.
"""
import argparse
import os
import signal
import subprocess
import sys
import tempfile
import time

ap = argparse.ArgumentParser()
ap.add_argument('serial')
ap.add_argument('image')
ap.add_argument('log')
ap.add_argument('--end', default='COREPROBE.END')
ap.add_argument('--timeout', type=float, default=120)
ap.add_argument('--no-write', action='store_true', help='only attach the terminal (restarts the chip)')
ap.add_argument('--append', action='store_true')
ap.add_argument('--prefix', action='append', help='keep the lines with this prefix (default: COREPROBE, PWRPROBE, CORE)')
a = ap.parse_args()

args = ['minichlink', '-l', a.serial]
tmp = None
if not a.no_write:
    data = open(a.image, 'rb').read()
    if len(data) > 16384:
        sys.exit('image larger than the flash')
    tmp = tempfile.NamedTemporaryFile(suffix='.bin', delete=False)
    tmp.write(data + b'\xff' * (16384 - len(data)))
    tmp.close()
    args += ['-w', tmp.name, 'flash']
args += ['-T']

t0 = time.time()
p = subprocess.Popen(args, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL)
out = bytearray()
ok = False
os.set_blocking(p.stdout.fileno(), False)
while time.time() - t0 < a.timeout:
    chunk = p.stdout.read()
    if chunk:
        out += chunk
        if a.end.encode() in out:
            ok = True
            time.sleep(0.3)
            out += p.stdout.read() or b''
            break
    elif p.poll() is not None:
        break
    else:
        time.sleep(0.05)
if p.poll() is None:
    p.send_signal(signal.SIGINT)
    try:
        p.wait(5)
    except subprocess.TimeoutExpired:
        p.kill()
        p.wait()
if tmp:
    os.unlink(tmp.name)
subprocess.run(['minichlink', '-l', a.serial, '-i'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
text = out.decode('utf-8', 'replace')
# only the lines of the probe, from its first line on
lines = [l for l in text.splitlines() if l.startswith(tuple(a.prefix or ('COREPROBE', 'PWRPROBE', 'CORE')))]
with open(a.log, 'a' if a.append else 'w') as f:
    f.write('\n'.join(lines) + '\n')
print(f'{"ok" if ok else "NO END"} {len(lines)} lines in {time.time() - t0:.1f} s', file=sys.stderr)
sys.exit(0 if ok else 1)
