"""Exercise release synchronization with two unrelated local Git histories."""

import json
import subprocess
import tempfile
import unittest
from contextlib import chdir
from pathlib import Path

from sync_light import integrate


def git(*args: str) -> str:
    return subprocess.check_output(["git", *args], text=True, encoding="utf-8").strip()


def write(path: str, text: str) -> None:
    file = Path(path)
    file.parent.mkdir(parents=True, exist_ok=True)
    file.write_text(text + "\n", encoding="utf-8", newline="\n")


def commit(message: str) -> str:
    git("add", "-A")
    git("commit", "-qm", message)
    return git("rev-parse", "HEAD")


class SyncLightTest(unittest.TestCase):
    screen = "apps/desktop/src/screen.ts"
    removed = "apps/shared/src/obsolete.ts"
    added = "apps/shared/src/protocol.ts"
    workflow = ".github/workflows/build.yml"
    desktop = "apps/desktop/package.json"
    body = "\n".join(f"// row {i}" for i in range(12))

    def setUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        agent, light = root / "agent", root / "light"
        for repo in (agent, light):
            repo.mkdir()
            with chdir(repo):
                git("init", "-q", "-b", "main")
                git("config", "user.name", "Light tests")
                git("config", "user.email", "light@example.invalid")
                git("config", "commit.gpgsign", "false")
                git("config", "core.autocrlf", "false")

        with chdir(agent):
            write(self.screen, f"// stock\n{self.body}\n// old")
            write(self.removed, "// obsolete")
            write(self.desktop, '{"version":"0.0.0"}')
            write("package.json", '{"name":"hermes-agent"}')
            write("pnpm-lock.yaml", "original")
            self.old = commit("First release")
            write(self.screen, f"// stock\n{self.body}\n// new")
            Path(self.removed).unlink()
            write(self.added, "// added")
            write(self.workflow, "upstream")
            write("gateway/server.py", "# server")
            write("pnpm-lock.yaml", "upstream")
            self.new = commit("Second release")

        self.enterContext(chdir(light))
        git("fetch", "-q", "--no-tags", str(agent), "main")
        write(self.screen, f"// Light\n{self.body}\n// old")
        write(self.removed, "// obsolete")
        write(self.workflow, "light")
        write("pnpm-lock.yaml", "light")
        write(self.desktop, '{"version":"1.1.2","scripts":{"pack":"light"}}')
        write("package.json", json.dumps({
            "name": "hermes-light-client",
            "version": "1.1.2",
            "upstream": {
                "repository": "https://github.com/NousResearch/hermes-agent",
                "revision": self.old,
                "version": "1.1.2",
            },
        }))
        self.head = commit("Extract Light")

    def test_scoped_merge_preserves_customizations(self):
        result = integrate(self.old, self.new, "1.1.3")
        self.assertEqual(git("show", "-s", "--format=%P", result), self.head)

        def show(path):
            return git("show", f"{result}:{path}")

        self.assertEqual(show(self.screen), f"// Light\n{self.body}\n// new")
        self.assertEqual(show(self.added), "// added")
        self.assertEqual(git("ls-tree", "-r", result, "--", self.removed, "gateway"), "")
        self.assertEqual(show(self.workflow), "light")
        self.assertEqual(show("pnpm-lock.yaml"), "light")
        root = json.loads(show("package.json"))
        self.assertEqual(root["version"], "1.1.3")
        self.assertEqual(root["upstream"]["version"], "1.1.3")
        self.assertEqual(root["upstream"]["revision"], self.new)
        desktop = json.loads(show(self.desktop))
        self.assertEqual(desktop["version"], "1.1.3")
        self.assertEqual(desktop["scripts"]["pack"], "light")

    def test_overlapping_edits_abort_without_moving_head(self):
        write(self.screen, f"// Light\n{self.body}\n// custom")
        before = commit("Customize the same line")
        with self.assertRaises((RuntimeError, subprocess.CalledProcessError)):
            integrate(self.old, self.new, "1.1.3")
        self.assertEqual(git("rev-parse", "HEAD"), before)


if __name__ == "__main__":
    unittest.main()
