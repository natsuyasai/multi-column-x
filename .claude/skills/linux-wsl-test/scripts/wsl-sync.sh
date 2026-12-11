#!/usr/bin/env bash
# Windows 側のリポジトリにあるブランチ（コミット済みのもの）を WSL の試験用クローンへ取り込み、依存と inject を整える。
#   使い方: wsl-sync.sh <ブランチ名 または コミット> [--no-install]
#   環境変数: MCX_WIN_REPO（Windows 側リポジトリの WSL パス。既定はこのスクリプトがあるチェックアウトの
#             本体リポジトリ。worktree のブランチも本体の .git に入っているので本体を指せばよい）
#   未コミットの変更は取り込まれない。先に Windows 側でコミットする（WIP コミットでよい）。
#   クローンが無ければ MCX_WIN_REPO から作る。
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=wsl-env.sh
. "$here/wsl-env.sh"

ref="${1:-}"
install=1
[ "${2:-}" = "--no-install" ] && install=0
if [ -z "$ref" ]; then
  echo "usage: wsl-sync.sh <ブランチ名 または コミット> [--no-install]" >&2
  exit 2
fi
if [ -n "${MCX_WIN_REPO:-}" ]; then
  win_repo="$MCX_WIN_REPO"
else
  # このスクリプトがあるチェックアウト（worktree でもよい）の本体リポジトリ。
  # worktree の .git ファイルは Windows パス（X:/...）を指すため WSL の git はリポジトリと認識できない。
  # そこで親ディレクトリをたどって .git を探し、worktree なら .git ファイルの gitdir から本体を求める
  top="$here"
  while [ "$top" != / ] && [ ! -e "$top/.git" ]; do top="$(dirname "$top")"; done
  win_repo="$top"
  if [ -f "$top/.git" ]; then
    gitdir="$(sed -n 's/^gitdir: //p' "$top/.git" | tr -d '\r')"
    case "$gitdir" in
      [A-Za-z]:/*) gitdir="$(wslpath -u "$gitdir")" ;;
    esac
    # <本体>/.git/worktrees/<名前> → <本体>
    win_repo="${gitdir%/.git/worktrees/*}"
  fi
fi
if [ ! -d "$win_repo/.git" ]; then
  echo "Windows 側リポジトリが見つからない: $win_repo（MCX_WIN_REPO で指定する）" >&2
  exit 1
fi

if [ ! -d "$MCX_WSL_REPO/.git" ]; then
  mkdir -p "$(dirname "$MCX_WSL_REPO")"
  git clone -q "$win_repo" "$MCX_WSL_REPO"
fi
cd "$MCX_WSL_REPO"
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo "試験用クローンに未コミットの変更がある。確認してから戻す: $MCX_WSL_REPO" >&2
  git status --short --untracked-files=no >&2
  exit 1
fi

git fetch -q "$win_repo" "$ref"
git checkout -q --detach FETCH_HEAD
echo "HEAD=$(git log -1 --format='%h %ci %s')"

if [ "$install" = 1 ]; then
  pnpm install --frozen-lockfile 2>&1 | tail -2
  pnpm build:inject 2>&1 | tail -1
fi
