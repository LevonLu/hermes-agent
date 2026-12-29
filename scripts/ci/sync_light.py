"""Prepare an unpublished, frontend-only candidate on an isolated CI checkout."""
import json
import os
import re
import subprocess
from pathlib import Path

UPSTREAM = "NousResearch/hermes-agent"
PACKAGE = Path("package.json")
DESKTOP = Path("apps/desktop/package.json")
# Only these two complete source trees admit new files. Auxiliary inputs are
# limited to the specific files already tracked in the standalone client.
TREES = ("apps/desktop", "apps/shared")
INPUTS = (
    "apps/bootstrap-installer/src", "apps/docs", "assets", "hermes_cli",
    "locales", "scripts/build", "scripts/msix-shared.mjs", "scripts/release-content-types.json",
    "scripts/vitest-worker-slots.*", "tests/fixtures", "tests/install", "tests-js",
)


def run(*args, **kwargs):
    return subprocess.check_output(args, **kwargs).decode("utf-8").strip()


def version_key(version):
    if not re.fullmatch(r"\d+\.\d+\.\d+", version):
        raise ValueError(f"Expected a stable version, got {version!r}")
    return tuple(map(int, version.split(".")))


def latest_release():
    release = json.loads(run("gh", "api", f"repos/{UPSTREAM}/releases/latest"))
    tag = release["tag_name"]
    if release["draft"] or release["prerelease"] or not tag.startswith("v"):
        raise ValueError(f"Not a published stable release: {tag}")
    version_key(tag[1:])
    return tag[1:], run("gh", "api", f"repos/{UPSTREAM}/commits/{tag}", "--jq", ".sha")


def integrate(old, new, version):
    version_key(version)
    if run("git", "status", "--porcelain"):
        raise RuntimeError("Use a clean, disposable checkout for synchronization")
    package = json.loads(PACKAGE.read_text(encoding="utf-8"))
    if package["upstream"]["revision"] != old:
        raise RuntimeError("Unexpected upstream baseline")
    # Preserve the client's build and test scripts. Dependency upgrades must
    # also update the reduced workspace lockfile in a reviewed change.
    before, after = [json.loads(run("git", "show", f"{rev}:{DESKTOP.as_posix()}")) for rev in (old, new)]
    for key in ("dependencies", "devDependencies", "optionalDependencies", "peerDependencies"):
        if before.get(key) != after.get(key):
            raise RuntimeError(f"Desktop {key} changed. Reconcile package.json and pnpm-lock.yaml first.")

    tracked = run("git", "ls-files", "--", *INPUTS).splitlines()
    scope = [*TREES, *tracked, ":(exclude)apps/desktop/pr-assets", ":(exclude)apps/desktop/package.json"]
    diff = ("git", "diff", "--no-renames", old, new, "--", *scope)
    for line in run(*diff[:2], "--raw", *diff[2:]).splitlines():
        if line.split()[1] not in {"100644", "100755", "000000"}:
            raise RuntimeError(f"Unsupported file type in frontend update: {line}")
    patch = subprocess.check_output((*diff[:2], "--binary", "--full-index", *diff[2:]))
    if patch:
        subprocess.run(["git", "apply", "--index", "--3way", "--whitespace=nowarn"], input=patch, check=True)
    package["upstream"].update(version=version, revision=new)
    desktop = json.loads(DESKTOP.read_text(encoding="utf-8"))
    for path, data in ((PACKAGE, package), (DESKTOP, desktop)):
        data["version"] = version
        path.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    run("git", "add", "--", str(PACKAGE), str(DESKTOP))
    run("git", "-c", "user.name=github-actions[bot]", "-c",
        "user.email=41898282+github-actions[bot]@users.noreply.github.com",
        "commit", "-m", f"chore(light): sync Hermes frontend v{version}", "-m", f"Upstream: {new}")
    return run("git", "rev-parse", "HEAD")


def prepare():
    base = commit = run("git", "rev-parse", "HEAD")
    package = json.loads(PACKAGE.read_text(encoding="utf-8"))
    upstream = package["upstream"]
    version, revision = package["version"], upstream["revision"]
    version_key(version)
    if os.environ["GITHUB_EVENT_NAME"] in ("schedule", "workflow_dispatch"):
        newest, target = latest_release()
        if not all(re.fullmatch("[0-9a-f]{40}", sha) for sha in (target, revision)):
            raise RuntimeError("Invalid upstream commit")
        if version_key(newest) < version_key(upstream["version"]):
            raise RuntimeError("Refusing an upstream downgrade")
        if newest == upstream["version"]:
            if target != revision:
                raise RuntimeError("Upstream moved a published tag. Review the new commit first.")
        else:
            run("git", "fetch", "--no-tags", "--depth=1", f"https://github.com/{UPSTREAM}.git", revision, target)
            commit = integrate(revision, target, newest)
            version, revision = newest, target
            run("git", "bundle", "create", os.path.join(os.environ["RUNNER_TEMP"], "light.bundle"),
                "HEAD", f"^{base}")
        if os.environ["GITHUB_EVENT_NAME"] == "schedule" and base == commit:
            releases = json.loads(run("gh", "api", "--paginate", "--slurp",
                                      f"repos/{os.environ['GITHUB_REPOSITORY']}/releases?per_page=100"))
            if any(r["tag_name"] == f"light-v{version}" and not r["draft"] for page in releases for r in page):
                print(f"Hermes Light {version} is already published.")
                return
    print(f"Hermes Light {version} at {commit}, upstream {revision}")
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as stream:
        print(f"base={base}\ncommit={commit}\nversion={version}\nrevision={revision}", file=stream)


if __name__ == "__main__":
    prepare()
