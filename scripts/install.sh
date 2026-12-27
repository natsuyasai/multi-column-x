#!/usr/bin/env bash
# install.sh — MultiColumnX Linux インストールスクリプト
#
# 使い方:
#   ./scripts/install.sh             # 最新版をインストール
#   ./scripts/install.sh --uninstall # アンインストール
#
# 動作:
#   インストール: GitHub 最新リリースから AppImage をダウンロードし
#                 ~/.local/bin に配置、Desktop Entry を作成する
#   アンインストール: AppImage・アイコン・Desktop Entry を削除する

set -euo pipefail

readonly APP_NAME="MultiColumnX"
readonly APP_ID="multi-column-x"
readonly REPO="natsuyasai/multi-column-x"
readonly INSTALL_DIR="$HOME/.local/bin"
readonly ICON_DIR="$HOME/.local/share/icons/hicolor/128x128/apps"
readonly DESKTOP_DIR="$HOME/.local/share/applications"
readonly APPIMAGE_PATH="$INSTALL_DIR/${APP_NAME}.AppImage"
readonly ICON_PATH="$ICON_DIR/${APP_ID}.png"
readonly DESKTOP_FILE="$DESKTOP_DIR/${APP_ID}.desktop"

# --- ユーティリティ ---------------------------------------------------

require_cmd() {
  if ! command -v "$1" &>/dev/null; then
    echo "エラー: $1 が見つかりません。インストールしてください。" >&2
    exit 1
  fi
}

# GitHub API JSON から値を取得（jq 優先、なければ grep/sed フォールバック）
parse_json_field() {
  local json="$1" key="$2"
  if command -v jq &>/dev/null; then
    echo "$json" | jq -r ".$key"
  else
    echo "$json" | grep -o "\"${key}\"[[:space:]]*:[[:space:]]*\"[^\"]*\"" | grep -o '"[^"]*"$' | tr -d '"'
  fi
}

parse_appimage_url() {
  local json="$1"
  if command -v jq &>/dev/null; then
    echo "$json" | jq -r '.assets[] | select(.name | endswith(".AppImage")) | .browser_download_url' | head -n1
  else
    # .AppImage.tar.gz を除外するため .AppImage" (末尾クォート) で絞り込む
    echo "$json" | grep -o '"browser_download_url"[[:space:]]*:[[:space:]]*"[^"]*\.AppImage"' | grep -o 'https://[^"]*' | head -n1
  fi
}

# --- アンインストール -------------------------------------------------

uninstall() {
  echo "MultiColumnX をアンインストールします..."

  local removed=0

  if [ -f "$APPIMAGE_PATH" ]; then
    rm -f "$APPIMAGE_PATH"
    echo "  削除: $APPIMAGE_PATH"
    removed=1
  fi
  if [ -f "$ICON_PATH" ]; then
    rm -f "$ICON_PATH"
    echo "  削除: $ICON_PATH"
    removed=1
  fi
  if [ -f "$DESKTOP_FILE" ]; then
    rm -f "$DESKTOP_FILE"
    echo "  削除: $DESKTOP_FILE"
    removed=1
  fi

  if [ "$removed" -eq 0 ]; then
    echo "MultiColumnX はインストールされていません。"
    exit 0
  fi

  if command -v update-desktop-database &>/dev/null; then
    update-desktop-database "$DESKTOP_DIR"
  fi

  echo "アンインストール完了"
}

# --- アイコン抽出 -----------------------------------------------------

extract_icon() {
  local appimage_path="$1" dest="$2"
  local extract_tmp
  extract_tmp="$(mktemp -d)"
  # shellcheck disable=SC2064
  trap "rm -rf '$extract_tmp'" RETURN

  echo "AppImage からアイコンを抽出中..."

  # Tauri AppImage には usr/share/icons/hicolor/ 以下に PNG が含まれる
  (cd "$extract_tmp" && "$appimage_path" --appimage-extract 'usr/share/icons' 2>/dev/null) || true

  local icon_src
  # 128x128 を優先、なければ他のサイズ（展開結果が無いときも set -e で終了させず、下の警告へ進める）
  icon_src=$(find "$extract_tmp/squashfs-root/usr/share/icons/hicolor" \
    -name "*.png" -path "*/128x128/*" 2>/dev/null | head -n1) || true
  if [ -z "$icon_src" ]; then
    icon_src=$(find "$extract_tmp/squashfs-root/usr/share/icons/hicolor" \
      -name "*.png" 2>/dev/null | head -n1) || true
  fi

  if [ -n "$icon_src" ]; then
    cp "$icon_src" "$dest"
    echo "  アイコン: $dest"
  else
    echo "警告: AppImage 内にアイコンが見つかりませんでした。Desktop Entry のアイコンは表示されない場合があります。" >&2
  fi
}

# --- コーデック案内 ---------------------------------------------------

print_codec_hint() {
  # /etc/os-release からディストロ系統を判定（存在しない場合は判定不能として扱う）
  local os_id="" os_id_like=""
  if [ -f /etc/os-release ]; then
    # shellcheck disable=SC1091
    . /etc/os-release 2>/dev/null || true
    os_id="${ID:-}"
    os_id_like="${ID_LIKE:-}"
  fi

  local is_debian=0 is_fedora=0 is_arch=0
  if [[ "$os_id $os_id_like" =~ (debian|ubuntu) ]]; then
    is_debian=1
  fi
  if [[ "$os_id $os_id_like" =~ (fedora|rhel) ]]; then
    is_fedora=1
  fi
  if [[ "$os_id $os_id_like" =~ (arch) ]]; then
    is_arch=1
  fi

  # 判定できなかった場合は全系統を表示する
  if [ "$is_debian" -eq 0 ] && [ "$is_fedora" -eq 0 ] && [ "$is_arch" -eq 0 ]; then
    is_debian=1
    is_fedora=1
    is_arch=1
  fi

  echo "注意: AppImage版はH.264(動画)コーデックの実体を同梱していません（AAC音声は同梱済みです）。"
  echo "      アプリ内の案内ダイアログから「ダウンロードして有効化」を選ぶか、"
  echo "      以下のいずれかのコマンドでインストールしてください:"
  echo ""

  if [ "$is_debian" -eq 1 ]; then
    echo "  Debian/Ubuntu系:"
    echo "    sudo apt install gstreamer1.0-plugins-bad gstreamer1.0-libav"
    echo ""
  fi
  if [ "$is_fedora" -eq 1 ]; then
    echo "  Fedora系:"
    echo "    sudo dnf install gstreamer1-plugins-bad-free gstreamer1-libav"
    echo ""
  fi
  if [ "$is_arch" -eq 1 ]; then
    echo "  Arch系:"
    echo "    sudo pacman -S gst-plugins-bad gst-libav"
    echo ""
  fi
}

# --- インストール -----------------------------------------------------

install() {
  require_cmd curl

  echo "GitHub から最新バージョンを確認中..."
  local release_info
  release_info=$(curl -fsSL "https://api.github.com/repos/${REPO}/releases/latest")

  # 見つからないときも set -e で終了させず、下のエラー表示へ進める
  local appimage_url version
  appimage_url=$(parse_appimage_url "$release_info") || true
  version=$(parse_json_field "$release_info" "tag_name") || true

  if [ -z "$appimage_url" ]; then
    echo "エラー: AppImage のダウンロード URL が見つかりません。" >&2
    exit 1
  fi

  echo "バージョン: $version"
  echo "URL: $appimage_url"
  echo ""

  # すでにインストール済みの場合は確認
  if [ -f "$APPIMAGE_PATH" ]; then
    echo "警告: MultiColumnX はすでにインストールされています。上書きしますか？ [y/N]"
    read -r answer
    if [[ ! "$answer" =~ ^[Yy]$ ]]; then
      echo "キャンセルしました。"
      exit 0
    fi
  fi

  mkdir -p "$INSTALL_DIR" "$ICON_DIR" "$DESKTOP_DIR"

  # AppImage をダウンロードして実行権限を付与する。途中で失敗しても既存のアプリを壊さないよう、
  # 同じフォルダの一時ファイルに保存し、成功してから置き換える
  echo "AppImage をダウンロード中..."
  local download_tmp
  download_tmp="$(mktemp "$INSTALL_DIR/.${APP_NAME}.AppImage.XXXXXX")"
  # shellcheck disable=SC2064
  trap "rm -f '$download_tmp'" EXIT
  curl -fSL --progress-bar -o "$download_tmp" "$appimage_url"
  chmod 755 "$download_tmp"
  mv -f "$download_tmp" "$APPIMAGE_PATH"
  echo "  配置: $APPIMAGE_PATH"

  # アイコンを AppImage から抽出
  extract_icon "$APPIMAGE_PATH" "$ICON_PATH"

  # Desktop Entry を作成
  echo "Desktop Entry を作成中..."
  cat > "$DESKTOP_FILE" <<EOF
[Desktop Entry]
Version=1.0
Type=Application
Name=MultiColumnX
Comment=TweetDeck スタイルの Twitter/X クライアント
Exec=${APPIMAGE_PATH} %U
Icon=${ICON_PATH}
Terminal=false
Categories=Network;InstantMessaging;
Keywords=twitter;x;tweetdeck;multicolumn;
StartupWMClass=MultiColumnX
EOF
  echo "  デスクトップエントリ: $DESKTOP_FILE"

  # Desktop データベースを更新
  if command -v update-desktop-database &>/dev/null; then
    update-desktop-database "$DESKTOP_DIR"
  fi

  echo ""
  echo "インストール完了！"
  echo "  バージョン: $version"
  echo ""

  # ~/.local/bin が PATH に含まれていない場合は案内
  if ! echo "$PATH" | tr ':' '\n' | grep -qx "$INSTALL_DIR"; then
    echo "注意: $INSTALL_DIR が \$PATH に含まれていません。"
    echo "      ~/.bashrc または ~/.profile に以下を追記してください:"
    echo "      export PATH=\"\$HOME/.local/bin:\$PATH\""
    echo ""
  fi

  echo "アプリケーションメニューから MultiColumnX を起動できます。"

  print_codec_hint
}

# --- エントリポイント -------------------------------------------------

case "${1:-}" in
  --uninstall) uninstall ;;
  "")          install ;;
  *)
    echo "使い方: $0 [--uninstall]" >&2
    exit 1
    ;;
esac
