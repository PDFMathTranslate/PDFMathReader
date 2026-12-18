"""Samples an app's whole process tree inside the Tart VM.

usage: python3 bench-sample.py <main-executable-substring> <out.csv> <seconds>

Every second it records, for the app's main process and all its descendants
(Electron helpers, the NSH app's Node backend): summed resident memory, summed
cumulative CPU seconds, and WindowServer's cumulative CPU seconds. Every fifth
second it also records summed physical footprint and its graphics part
(IOAccelerator and IOSurface regions) from `footprint`, and the GPU driver's
"In use system memory" from ioreg.
"""

import csv
import json
import os
import re
import subprocess
import sys
import tempfile
import time


def processes():
    out = subprocess.run(
        ["ps", "-axo", "pid=,ppid=,rss=,time=,command="], capture_output=True, text=True
    ).stdout
    rows = []
    for line in out.splitlines():
        parts = line.split(None, 4)
        if len(parts) < 5:
            continue
        pid, ppid, rss, cpu, command = parts
        rows.append((int(pid), int(ppid), int(rss), cpu_seconds(cpu), command))
    return rows


def cpu_seconds(text):
    days = 0
    if "-" in text:
        day, text = text.split("-", 1)
        days = int(day)
    parts = [float(part) for part in text.split(":")]
    seconds = 0.0
    for part in parts:
        seconds = seconds * 60 + part
    return days * 86400 + seconds


def tree(rows, needle):
    roots = [row[0] for row in rows if needle in row[4] and "bench-sample" not in row[4]]
    roots = [
        pid for pid in roots if not any(r[0] == pid and needle in by_pid(rows, r[1]) for r in rows)
    ]
    children = {}
    for pid, ppid, *_ in rows:
        children.setdefault(ppid, []).append(pid)
    members, stack = set(), list(roots)
    while stack:
        pid = stack.pop()
        if pid in members:
            continue
        members.add(pid)
        stack.extend(children.get(pid, []))
    return members


def by_pid(rows, pid):
    for row in rows:
        if row[0] == pid:
            return row[4]
    return ""


def footprint(pids):
    if not pids:
        return 0, 0
    handle, path = tempfile.mkstemp(suffix=".json")
    os.close(handle)
    args = ["footprint", "-j", path]
    for pid in pids:
        args += ["-p", str(pid)]
    subprocess.run(args, capture_output=True)
    try:
        with open(path) as file:
            data = json.load(file)
    except (OSError, ValueError):
        return 0, 0
    finally:
        os.unlink(path)
    total = graphics = 0
    for process in data.get("processes", []):
        total += process.get("footprint", 0)
        for name, region in (process.get("categories") or {}).items():
            if re.search(r"IOAccelerator|IOSurface|graphics", name, re.I):
                graphics += region.get("dirty", 0) + region.get("swapped", 0)
    return total, graphics


def gpu_in_use():
    out = subprocess.run(
        ["ioreg", "-r", "-c", "IOAccelerator", "-d", "1", "-l"], capture_output=True, text=True
    ).stdout
    match = re.search(r'"In use system memory"=(\d+)', out)
    return int(match.group(1)) if match else 0


def main():
    needle, out_path, seconds = sys.argv[1], sys.argv[2], float(sys.argv[3])
    start = time.time()
    with open(out_path, "w", newline="") as file:
        writer = csv.writer(file)
        writer.writerow(
            [
                "t",
                "epoch",
                "procs",
                "rss_kb",
                "cpu_s",
                "windowserver_cpu_s",
                "footprint_b",
                "graphics_b",
                "gpu_in_use_b",
            ]
        )
        tick = 0
        while time.time() - start < seconds:
            rows = processes()
            members = tree(rows, needle)
            rss = sum(row[2] for row in rows if row[0] in members)
            cpu = sum(row[3] for row in rows if row[0] in members)
            server = sum(
                row[3]
                for row in rows
                if row[4].endswith("WindowServer") or "WindowServer -daemon" in row[4]
            )
            total = graphics = gpu = ""
            if tick % 5 == 0:
                total, graphics = footprint(sorted(members))
                gpu = gpu_in_use()
            now = time.time()
            writer.writerow(
                [
                    round(now - start, 2),
                    round(now, 2),
                    len(members),
                    rss,
                    round(cpu, 2),
                    round(server, 2),
                    total,
                    graphics,
                    gpu,
                ]
            )
            file.flush()
            tick += 1
            time.sleep(max(0.0, start + tick - time.time()))


if __name__ == "__main__":
    main()
