"""Exercise the standalone release graph with only local Git remotes."""
import subprocess
from pathlib import Path

import pytest

from scripts.releases import standalone


def _git(*args):
    return subprocess.check_output(["git", *args], encoding="utf-8").strip()


def _commit(label, **files):
    for name, text in files.items():
        Path(name).parent.mkdir(parents=True, exist_ok=True)
        Path(name).write_text(text + "\n", encoding="utf-8")
    _git("add", ".")
    _git("commit", "-m", label)
    return _git("rev-parse", "HEAD")


@pytest.fixture
def fork(tmp_path, monkeypatch):
    monkeypatch.setenv("GIT_ALLOW_PROTOCOL", "file")
    monkeypatch.setenv("GIT_CONFIG_GLOBAL", str(tmp_path / "empty-config"))
    monkeypatch.setenv("GITHUB_STEP_SUMMARY", str(tmp_path / "summary"))
    _git("init", "--bare", str(tmp_path / "origin"))
    _git("init", "-b", "main", str(tmp_path / "checkout"))
    monkeypatch.chdir(tmp_path / "checkout")
    _git("config", "user.name", "Test")
    _git("config", "user.email", "test@example.invalid")
    _git("remote", "add", "origin", str(tmp_path / "origin"))
    released = _commit("published", app="released", feature="default",
                       **{".github/workflows/old.yml": "obsolete"})
    base = _commit("upstream preview", app="unreleased", preview="private preview")
    monkeypatch.setattr(standalone, "FORK_POINT", base)
    _git("rm", ".github/workflows/old.yml")
    main = _commit("fork", feature="custom", **{".github/workflows/installer.yml": "custom workflow"})
    _git("push", "origin", "main")
    return released, main


def test_published_tree_keeps_fork_changes_and_skips_an_existing_release(fork, tmp_path, monkeypatch):
    released, main = fork
    _git("tag", "-a", "v1.2.3", released, "-m", "release")
    _git("config", f"url.{Path.cwd().as_uri()}.insteadOf", f"https://github.com/{standalone.UPSTREAM}.git")
    monkeypatch.setenv("GITHUB_REPOSITORY", standalone.FORK)
    monkeypatch.setenv("GITHUB_REF", "refs/heads/main")
    monkeypatch.setenv("GITHUB_SHA", main)
    output = tmp_path / "job-output"
    monkeypatch.setenv("GITHUB_OUTPUT", str(output))
    monkeypatch.setattr(standalone, "published_release_identity", lambda _: ("1.2.3", released))
    original = standalone._output
    pages = '[[{"tag_name":"standalone-v1.2.3","draft":true,"prerelease":false}]]'

    def run(*args, **kwargs):
        return pages if args[0] == "gh" else original(*args, **kwargs)

    monkeypatch.setattr(standalone, "_output", run)
    standalone.main()
    stable = _git("rev-parse", "origin/standalone-stable")
    assert set(output.read_text().splitlines()) == {"version=1.2.3", f"upstream={released}", f"commit={stable}"}
    assert _git("show", f"{stable}:app") == "released"
    assert _git("show", f"{stable}:feature") == "custom"
    assert _git("diff", "--name-only", released, stable) == (
        ".github/workflows/installer.yml\n.github/workflows/old.yml\nfeature"
    )
    assert _git("rev-parse", "origin/main") == main
    assert standalone.integrate("1.2.3", released, main) == stable
    output.write_text("")
    pages = '[[{"tag_name":"standalone-v1.2.3","draft":false,"prerelease":false}]]'
    standalone.main()
    assert "commit=" not in output.read_text()


def test_conflict_does_not_publish_and_resolution_survives_later_imports(fork, tmp_path, monkeypatch):
    released, main = fork
    stable = standalone.integrate("1.0.0", released, main)
    _git("switch", "-c", "upstream", released)
    changed = _commit("next release", feature="changed upstream")
    summary = tmp_path / "summary"
    original = standalone._output

    def deny_pr(*args, **kwargs):
        if args[0] == "gh":
            raise subprocess.CalledProcessError(1, args)
        return original(*args, **kwargs)

    monkeypatch.setattr(standalone, "_output", deny_pr)
    with pytest.raises(RuntimeError, match="Resolve standalone-resolve"):
        standalone.integrate("1.1.0", changed, main)
    assert _git("rev-parse", "origin/standalone-stable") == stable
    assert "/compare/standalone-stable...standalone-resolve/" in summary.read_text(encoding="utf-8")
    branch = _git("for-each-ref", "--format=%(refname)", "refs/remotes/origin/standalone-resolve")
    _git("switch", "-c", "resolve", stable)
    with pytest.raises(subprocess.CalledProcessError):
        _git("merge", "--no-ff", branch)
    resolved = _commit("resolved", feature="keep both")
    _git("push", "origin", "HEAD:refs/heads/standalone-stable")
    assert standalone.integrate("1.1.0", changed, main) == resolved
    _git("switch", "upstream")
    latest = _commit("later release", app="new version")
    _git("switch", "main")
    customization = _commit("new feature", local="extra customization")
    result = standalone.integrate("1.2.0", latest, customization)
    assert _git("show", f"{result}:feature") == "keep both"
    assert _git("show", f"{result}:app") == "new version"
    assert _git("show", f"{result}:local") == "extra customization"
