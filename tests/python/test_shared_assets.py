"""Check that pages sharing one asset cache never see or delete each other's partial files."""

import ast
import asyncio
import contextlib
import hashlib
import os
from pathlib import Path
import sys
import tempfile
from types import ModuleType, SimpleNamespace
import unittest
from unittest.mock import patch

worker = Path(__file__).resolve().parents[2] / "server/kernels/python/kernel-worker.py"
names = {"asset_lock", "install_shared_downloads", "install_shared_optimized_model"}
functions = [
    node
    for node in ast.parse(worker.read_text(encoding="utf-8")).body
    if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name in names
]
namespace = {
    "asyncio": asyncio,
    "contextlib": contextlib,
    "hashlib": hashlib,
    "os": os,
    "Path": Path,
    "sys": sys,
    "tempfile": tempfile,
}
exec(compile(ast.Module(body=functions, type_ignores=[]), str(worker), "exec"), namespace)

CONTENT = b"complete asset"


def verify_file(path, digest):
    return path.exists() and hashlib.sha3_256(path.read_bytes()).hexdigest() == digest


class SharedAssetTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.directory = Path(directory.name)
        temporary = patch.object(tempfile, "gettempdir", return_value=directory.name)
        temporary.start()
        self.addCleanup(temporary.stop)

    def test_concurrent_pages_download_an_asset_once_and_never_show_part_of_it(self):
        target = self.directory / "model.onnx"
        target.write_bytes(b"left by an interrupted run")
        downloads, seen = [], set()

        async def download_file(client, url, path, sha3_256):
            downloads.append(url)
            for end in range(len(CONTENT) + 1):
                path.write_bytes(CONTENT[:end])
                seen.add(target.read_bytes())
                await asyncio.sleep(0)

        # Each page has its own copy of upstream's module, as each is a process.
        pages = []
        for _ in range(3):
            assets = SimpleNamespace(download_file=download_file, verify_file=verify_file)
            package = ModuleType("babeldoc.assets")
            package.assets = assets
            modules = {"babeldoc": ModuleType("babeldoc"), "babeldoc.assets": package}
            with patch.dict(sys.modules, modules):
                namespace["install_shared_downloads"]()
            pages.append(assets.download_file)

        async def translate():
            digest = hashlib.sha3_256(CONTENT).hexdigest()
            await asyncio.gather(*(page(None, "url", target, digest) for page in pages))

        asyncio.run(asyncio.wait_for(translate(), 10))
        self.assertEqual(downloads, ["url"])
        self.assertEqual(seen, {b"left by an interrupted run"})
        self.assertEqual(target.read_bytes(), CONTENT)
        self.assertFalse(target.with_name("model.onnx.part").exists())

    def test_optimized_model_is_published_whole_and_rebuilt_when_damaged(self):
        model = self.directory / "model.onnx"
        model.write_bytes(CONTENT)
        optimized = self.directory / "model.onnx.optimized"
        loaded = []

        class Session:
            def __init__(self, path, sess_options=None, providers=None):
                loaded.append(path)
                if Path(path).read_bytes() != CONTENT:
                    raise ValueError("Protobuf parsing failed.")
                if sess_options.optimized_model_filepath:
                    Path(sess_options.optimized_model_filepath).write_bytes(CONTENT)
                    assert not optimized.exists()

        with patch.dict(sys.modules, {"onnxruntime": SimpleNamespace(InferenceSession=Session)}):
            namespace["install_shared_optimized_model"]()
        options = SimpleNamespace(optimized_model_filepath=str(optimized))
        Session(str(model), options, providers=[])
        self.assertEqual(optimized.read_bytes(), CONTENT)
        self.assertEqual(len(list(self.directory.iterdir())), 2)

        optimized.write_bytes(CONTENT[:4])
        options.optimized_model_filepath = ""
        Session(str(optimized), options, providers=[])
        self.assertEqual(loaded[-2:], [str(optimized), str(model)])
        self.assertFalse(optimized.exists())
        model.write_bytes(b"damaged")
        with self.assertRaises(ValueError):
            Session(str(model), options, providers=[])


if __name__ == "__main__":
    unittest.main()
