"""Check that a kernel whose backend is killed stops and removes what its job wrote."""

import ast
import os
from pathlib import Path
import signal
import subprocess
import sys
import tempfile
import time
import unittest

worker = Path(__file__).resolve().parents[2] / "server/kernels/python/kernel-worker.py"
source = worker.read_text(encoding="utf-8")
functions = "\n\n".join(
    ast.get_source_segment(source, node)
    for node in ast.parse(source).body
    if isinstance(node, ast.FunctionDef)
    and node.name in {"stop_abandoned_job", "stop_with_backend"}
)
KERNEL = f"""
import contextlib, os, re, shutil, signal, subprocess, sys, tempfile, threading
from pathlib import Path
from time import sleep

{functions}

job, models = map(Path, sys.argv[1:])
tempfile.tempdir = str(models)
child = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"])
for pid in (os.getpid(), child.pid):
    (job / f"worker-{{pid}}.pid").touch()
    name = f"onnxruntime-C83B5F6F-2987-498F-9493-F433C912243F-{{pid}}-000000BBD99D40D9.model"
    (models / f"{{name}}.mlmodel").touch()
    (models / f"{{name}}.mlmodelc" / "weights").mkdir(parents=True)
stop_with_backend(job, 0.05)
(models / "ready").write_text(f"{{os.getpid()}} {{child.pid}}")
sleep(60)
"""
BACKEND = """
import subprocess, sys, time
subprocess.Popen([sys.executable, "-c", *sys.argv[1:]], start_new_session=True)
time.sleep(60)
"""


def running(pid):
    state = subprocess.run(["ps", "-o", "stat=", "-p", str(pid)], capture_output=True, text=True)
    return bool(state.stdout.strip()) and not state.stdout.startswith("Z")


@unittest.skipIf(sys.platform == "win32", "Windows does not report a parent that is gone")
class AbandonedJobTests(unittest.TestCase):
    def wait(self, condition):
        deadline = time.monotonic() + 10
        while not condition():
            self.assertLess(time.monotonic(), deadline)
            time.sleep(0.02)

    def test_a_killed_backend_stops_the_kernel_and_removes_its_files(self):
        with tempfile.TemporaryDirectory() as root:
            job, models = Path(root, "job-test"), Path(root, "models")
            job.mkdir()
            models.mkdir()
            other = models / (
                "onnxruntime-C83B5F6F-2987-498F-9493-F433C912243F-1-000000BBD99D40D9.model.mlmodel"
            )
            other.touch()
            ready = models / "ready"
            backend = subprocess.Popen(
                [sys.executable, "-c", BACKEND, KERNEL, str(job), str(models)]
            )
            try:
                self.wait(lambda: ready.exists() and ready.read_text())
                pids = [int(pid) for pid in ready.read_text().split()]
                time.sleep(0.3)
                self.assertTrue(all(running(pid) for pid in pids) and job.exists())
            finally:
                backend.kill()
                backend.wait()
            try:
                self.wait(lambda: not any(running(pid) for pid in pids))
            finally:
                for pid in pids:
                    if running(pid):
                        os.kill(pid, signal.SIGKILL)
            self.assertFalse(job.exists())
            self.assertEqual({path.name for path in models.iterdir()}, {"ready", other.name})


if __name__ == "__main__":
    unittest.main()
