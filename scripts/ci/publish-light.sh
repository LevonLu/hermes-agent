#!/usr/bin/env bash
# Only runs after the read-only Windows job passed. Keep the trusted checkout
# at BASE. Never execute code from a candidate with release permissions.
set -euo pipefail
[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
[[ "$BUILD_COMMIT" =~ ^[0-9a-f]{40}$ && "$UPSTREAM" =~ ^[0-9a-f]{40}$ ]]
[[ "$SETUP" =~ ^[0-9a-f]{64}$ && "$PORTABLE" =~ ^[0-9a-f]{64}$ ]]
tag="light-v$VERSION"
prefix="Hermes-Light-$VERSION-win-x64"
exe="$prefix-Setup.exe"
archive="$prefix.7z"
(
  cd artifacts
  printf '%s  %s\n' "$SETUP" "$exe" "$PORTABLE" "$archive" > SHA256SUMS.txt
  sha256sum --check SHA256SUMS.txt
)

test "$(git rev-parse HEAD)" = "$BASE"
test "$(gh api "repos/$GH_REPO/commits/hermes-light" --jq .sha)" = "$BASE"
if [[ "$BUILD_COMMIT" != "$BASE" ]]; then
  git fetch --no-tags "$RUNNER_TEMP/light.bundle" HEAD
  test "$(git rev-parse FETCH_HEAD)" = "$BUILD_COMMIT"
  test "$(git show -s --format=%P "$BUILD_COMMIT")" = "$BASE"
fi

# Never overwrite a published release, reuse a foreign draft or retarget a tag.
draft=false
if existing=$(gh release view "$tag" --json isDraft,targetCommitish,url); then
  if jq -e '.isDraft' <<< "$existing"; then
    jq -e --arg commit "$BUILD_COMMIT" '.targetCommitish == $commit' <<< "$existing"
    draft=true
  else
    test "$(gh api "repos/$GH_REPO/commits/$tag" --jq .sha)" = "$BUILD_COMMIT"
    jq -r '.url' <<< "$existing" >> "$GITHUB_STEP_SUMMARY"
    exit 0
  fi
fi
tag_commit=$(git ls-remote --refs origin "refs/tags/$tag" | cut -f1)
[[ -z "$tag_commit" || "$tag_commit" == "$BUILD_COMMIT" ]]
if [[ "$BUILD_COMMIT" != "$BASE" ]]; then
  git push origin "$BUILD_COMMIT:refs/heads/hermes-light"
fi
test "$(gh api "repos/$GH_REPO/commits/hermes-light" --jq .sha)" = "$BUILD_COMMIT"

cat > "$RUNNER_TEMP/notes.md" <<EOF
Hermes Light 是独立维护的 Windows x64 桌面前端，通过 SSH 或 Gateway 地址连接已有的 Hermes。需要自行部署服务端。

- **安装版** 运行 \`$exe\`，按当前用户安装。
- **便携版** 完整解压 \`$archive\` 后运行 \`Hermes Light.exe\`。
- 两个版本均未签名。升级前请先退出客户端，手动安装新版或解压到新目录。文件校验值见 \`SHA256SUMS.txt\`。

[连接与使用](https://github.com/$GH_REPO/blob/$BUILD_COMMIT/RUNNING.md) · [前端源码](https://github.com/$GH_REPO/commit/$BUILD_COMMIT) · [上游基线](https://github.com/NousResearch/hermes-agent/commit/$UPSTREAM)
EOF
cd artifacts
if [[ "$draft" == true ]]; then
  gh release upload "$tag" "$exe" "$archive" SHA256SUMS.txt --clobber
else
  gh release create "$tag" --draft --target "$BUILD_COMMIT" \
    --title "Hermes Light $VERSION · Windows x64" --notes-file "$RUNNER_TEMP/notes.md" \
    "$exe" "$archive" SHA256SUMS.txt
fi
gh release edit "$tag" --draft=false --latest --notes-file "$RUNNER_TEMP/notes.md"
gh release view "$tag" --json url --jq .url >> "$GITHUB_STEP_SUMMARY"
