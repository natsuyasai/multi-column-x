#!/usr/bin/env bash
# WSL の試験用クローンで Linux ターゲットの Rust 品質チェックを実行する（CI の rust ジョブ相当）。
#   使い方: wsl-check.sh [fmt|clippy|test ...]（省略時は fmt clippy test の順にすべて）
#   先に wsl-sync.sh で対象ブランチを取り込んでおく（inject のビルドが cargo test の前提）。
#   成果物は $MCX_WSL_REPO/src-tauri/target（Windows 側の target とは別）。
set -uo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=wsl-env.sh
. "$here/wsl-env.sh"
cd "$MCX_WSL_REPO" || exit 1

steps=("$@")
[ ${#steps[@]} -eq 0 ] && steps=(fmt clippy test)
manifest=src-tauri/Cargo.toml
echo "HEAD=$(git log -1 --format='%h %s')"
fail=0
for s in "${steps[@]}"; do
  echo "=== $s"
  case "$s" in
    fmt) cargo fmt --manifest-path "$manifest" --check ;;
    clippy) cargo clippy --manifest-path "$manifest" --all-targets -- -D warnings ;;
    test) cargo test --manifest-path "$manifest" ;;
    *) echo "不明なステップ: $s" >&2; false ;;
  esac
  rc=$?
  echo "=== $s exit=$rc"
  [ $rc -ne 0 ] && fail=1
done
exit $fail
