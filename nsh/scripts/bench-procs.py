"""Per-process breakdown of an app's tree inside the Tart VM over a window.

usage: python3 bench-procs.py <main-executable-substring> <seconds>

Prints each process's role, CPU in % of one core over the window and its
physical footprint (with the graphics part) at the end.
"""

import importlib.util
import os
import re
import sys
import time

spec = importlib.util.spec_from_file_location("sample", os.path.expanduser("~/bench-sample.py"))
sample = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sample)


def role(command):
    match = re.search(r"--type=(\S+)", command)
    if match:
        sub = re.search(r"--utility-sub-type=(\S+)", command)
        return match.group(1) + (f" ({sub.group(1).split('.')[-1]})" if sub else "")
    if "serve.mjs" in command:
        return "node backend"
    return "main"


def main():
    needle, seconds = sys.argv[1], float(sys.argv[2])
    before = {row[0]: row for row in sample.processes()}
    members = sample.tree(list(before.values()), needle)
    time.sleep(seconds)
    after = {row[0]: row for row in sample.processes()}
    for pid in sorted(members):
        if pid not in after:
            continue
        cpu = (after[pid][3] - before[pid][3]) / seconds * 100
        total, graphics = sample.footprint([pid])
        print(
            f"{role(after[pid][4]):28} cpu {cpu:5.1f}%  footprint {total / 2**20:6.0f} MiB  graphics {graphics / 2**20:5.0f} MiB"
        )


if __name__ == "__main__":
    main()
