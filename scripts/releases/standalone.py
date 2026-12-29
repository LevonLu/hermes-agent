"""Integrate a published Hermes release with the Windows fork on GitHub Actions.

`main` carries only the fork's work since FORK_POINT. The original fork point
can be *ahead* of a release. Importing the exact release tree as a child of
that point gives Git a real three-way base, even for that first downgrade.
Subsequent imports and customizations each have their own lineage, so a merge
on standalone-stable retains earlier manual conflict resolutions.
"""
from __future__ import annotations

import json
import os
import subprocess
import tempfile
from pathlib import Path

from scripts.releases.semver import compare
from scripts.releases.versioning import published_release_identity, version_from_tag

FORK = "LevonLu/hermes-agent"
UPSTREAM = "NousResearch/hermes-agent"
FORK_POINT = "2bb5cbe51a6af41e236707a79454991a21a80d44"
IMPORT = "standalone-upstream"
STABLE = "standalone-stable"


def _output(*args: str, env: dict[str, str] | None = None) -> str:
    return subprocess.check_output(args, env=env, text=True, encoding="utf-8", timeout=300).strip()


def _remote(branch: str) -> str:
    return _output("git", "for-each-ref", "--format=%(objectname)", f"refs/remotes/origin/{branch}")


def _push(branch: str, commit: str) -> None:
    # A concurrent human edit must win. Never force-push the integration branches.
    if commit != _remote(branch):
        _output("git", "push", "origin", f"{commit}:refs/heads/{branch}")


def _commit(tree: str, message: str, *parents: str) -> str:
    return _output("git", "-c", "user.name=github-actions[bot]", "-c",
                   "user.email=41898282+github-actions[bot]@users.noreply.github.com",
                   "commit-tree", tree, "-m", message,
                   *(arg for parent in parents for arg in ("-p", parent)))


def _import_release(version: str, upstream: str, main: str) -> str:
    # Use a separate index. No imported code is checked out or run by this writer.
    with tempfile.TemporaryDirectory() as directory:
        env = dict(os.environ, GIT_INDEX_FILE=str(Path(directory) / "index"))
        _output("git", "read-tree", upstream, env=env)
        _output("git", "restore", "--staged", f"--source={main}", "--", ".github/workflows", env=env)
        tree = _output("git", "write-tree", env=env)
    previous = _remote(IMPORT)
    message = f"Import {UPSTREAM} v{version} ({upstream})"
    if previous and _output("git", "show", "-s", "--format=%T %s", previous) == f"{tree} {message}":
        return previous
    commit = _commit(tree, message, previous or FORK_POINT)
    _push(IMPORT, commit)
    return commit


def _report(message: str) -> None:
    print(message, flush=True)
    if summary := os.environ.get("GITHUB_STEP_SUMMARY"):
        with Path(summary).open("a", encoding="utf-8") as stream:
            print(message, file=stream)


def _conflict(version: str, current: str, incoming: str, side: str) -> None:
    # GitHub resolves conflicts by committing on the PR head. Give it a separate
    # branch so neither the release import nor the fork's main gets those edits.
    _push(STABLE, current)
    branch = f"standalone-resolve/v{version}-{side}-{incoming[:12]}"
    if not _remote(branch):
        _push(branch, incoming)
    link = f"https://github.com/{FORK}/compare/{STABLE}...{branch}?expand=1"
    body = (
        f"Resolve the conflicts on `{branch}` and merge into `{STABLE}` with a merge commit "
        "(do not squash or rebase). Then rerun the installer workflow.\n\n"
        "For a local resolution in a clean clone, run\n\n"
        f"```sh\ngit fetch origin {STABLE}:refs/remotes/origin/{STABLE} {branch}:refs/remotes/origin/{branch}\n"
        f"git switch {STABLE}\ngit pull --ff-only origin {STABLE}\n"
        f"git merge --no-ff origin/{branch}\n# Resolve the conflicts, then stage the resolved files.\n"
        f"git merge --continue\ngit push origin {STABLE}\n```"
    )
    _report(f"### Merge needed for v{version}\n\n[Compare changes or open a pull request]({link})\n\n{body}")
    try:
        pr = _output("gh", "pr", "list", "--repo", FORK, "--head", branch, "--base", STABLE,
                     "--json", "url", "--jq", ".[0].url // empty")
        if not pr:
            pr = _output("gh", "pr", "create", "--repo", FORK, "--head", branch, "--base", STABLE,
                         "--title", f"Resolve standalone v{version} conflicts ({side})", "--body", body)
        _report(f"[Resolve the pull request]({pr})")
    except subprocess.SubprocessError:
        _report("GitHub could not open the pull request automatically. Use the comparison link above.")
    raise RuntimeError(f"Resolve {branch} before building")


def _merge(version: str, current: str, incoming: str, side: str) -> str:
    base = _output("git", "merge-base", current, incoming)
    if base == incoming:
        return current
    if base == current:
        return incoming
    merge = subprocess.run(["git", "merge-tree", "--write-tree", "--name-only", current, incoming],
                           stdout=subprocess.PIPE, text=True, encoding="utf-8", check=False, timeout=120)
    if merge.returncode == 1:
        print(merge.stdout)
        _conflict(version, current, incoming, side)
    merge.check_returncode()
    return _commit(merge.stdout.splitlines()[0], f"Merge {side} for standalone v{version}", current, incoming)


def integrate(version: str, upstream: str, main: str) -> str:
    if _output("git", "merge-base", FORK_POINT, main) != FORK_POINT:
        raise ValueError("Fork main no longer descends from the configured customization base")
    imported = _import_release(version, upstream, main)
    current = _remote(STABLE) or imported
    current = _merge(version, current, imported, IMPORT)
    current = _merge(version, current, main, "main")
    _push(STABLE, current)
    return current


def _published(version: str) -> bool:
    pages = json.loads(_output("gh", "api", "--paginate", "--slurp", f"repos/{FORK}/releases?per_page=100"))
    for page in pages:
        for release in page:
            tag = release["tag_name"]
            if release["draft"] or release["prerelease"] or not tag.startswith("standalone-"):
                continue
            previous = version_from_tag(tag.removeprefix("standalone-"))
            if previous and compare(previous, version) >= 0:
                return True
    return False


def main() -> None:
    if os.environ["GITHUB_REPOSITORY"] != FORK or os.environ["GITHUB_REF"] != "refs/heads/main":
        raise ValueError(f"Release synchronization runs only on {FORK} main")
    head = _output("git", "rev-parse", "HEAD")
    if head != os.environ["GITHUB_SHA"] or head != _remote("main"):
        raise ValueError("Expected the current fork main checkout. Run the workflow again.")
    selected = published_release_identity(UPSTREAM)
    if selected is None:
        raise ValueError("No published upstream stable release found")
    version, upstream = selected
    with Path(os.environ["GITHUB_OUTPUT"]).open("a", encoding="utf-8") as outputs:
        print(f"version={version}\nupstream={upstream}", file=outputs)
        if _published(version):
            _report(f"Standalone v{version} or a newer version has already been published.")
            return
        _output("git", "fetch", "--no-tags", f"https://github.com/{UPSTREAM}.git", f"refs/tags/v{version}")
        if _output("git", "rev-parse", "FETCH_HEAD^{commit}") != upstream:
            raise ValueError("Upstream release tag changed during synchronization")
        commit = integrate(version, upstream, head)
        print(f"commit={commit}", file=outputs)
        _report(f"Upstream v{version} `{upstream}` + fork `{head}` → `{STABLE}` `{commit}`.")


if __name__ == "__main__":
    main()
