"""Summarizes bench-run.sh results per phase.

usage: python3 bench-report.py <bench-dir> <label> [<label> ...]

For each phase: mean CPU in % of one core (from the change in cumulative CPU
seconds), WindowServer's CPU the same way, peak and last resident memory,
peak physical footprint and its graphics part, and the GPU driver's memory in
use. Prints CSV.
"""

import csv
import sys

PHASES = ["launch", "idle", "scroll_down", "scroll_up", "idle_after", "end"]


def load(directory, label):
    with open(f"{directory}/{label}.csv") as file:
        rows = list(csv.DictReader(file))
    marks = {}
    with open(f"{directory}/{label}.marks") as file:
        for line in file:
            parts = line.split()
            if len(parts) == 2:
                marks[parts[0]] = float(parts[1])
    return rows, marks


def number(value):
    return float(value) if value not in ("", None) else None


def summarize(rows, start, stop):
    inside = [row for row in rows if start <= float(row["epoch"]) < stop]
    if len(inside) < 2:
        return None
    first, last = inside[0], inside[-1]
    span = float(last["epoch"]) - float(first["epoch"])
    cpu = (float(last["cpu_s"]) - float(first["cpu_s"])) / span * 100
    server = (float(last["windowserver_cpu_s"]) - float(first["windowserver_cpu_s"])) / span * 100
    rss = [int(row["rss_kb"]) for row in inside]
    foot = [number(row["footprint_b"]) for row in inside if number(row["footprint_b"])]
    graphics = [number(row["graphics_b"]) for row in inside if number(row["footprint_b"])]
    gpu = [number(row["gpu_in_use_b"]) for row in inside if number(row["gpu_in_use_b"])]
    mib = 1024 * 1024
    return {
        "cpu_pct": round(cpu, 1),
        "windowserver_pct": round(server, 1),
        "procs": max(int(row["procs"]) for row in inside),
        "rss_peak_mib": round(max(rss) / 1024),
        "footprint_peak_mib": round(max(foot) / mib) if foot else "",
        "footprint_last_mib": round(foot[-1] / mib) if foot else "",
        "graphics_peak_mib": round(max(graphics) / mib) if graphics else "",
        "gpu_in_use_peak_mib": round(max(gpu) / mib) if gpu else "",
    }


def main():
    directory, labels = sys.argv[1], sys.argv[2:]
    writer = csv.writer(sys.stdout)
    header = None
    for label in labels:
        rows, marks = load(directory, label)
        for phase, following in zip(PHASES, PHASES[1:]):
            if phase not in marks or following not in marks:
                continue
            summary = summarize(rows, marks[phase], marks[following])
            if summary is None:
                continue
            if header is None:
                header = ["label", "phase", *summary]
                writer.writerow(header)
            writer.writerow([label, phase, *summary.values()])


if __name__ == "__main__":
    main()
