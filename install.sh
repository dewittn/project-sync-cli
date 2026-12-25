#!/bin/bash
set -euo pipefail

RELEASES="https://github.com/dewittn/project-sync-cli/releases/latest/download"
ASSET="prjsync-macos-arm64"

stop() {
  echo "prjsync was not installed: $1" >&2
  exit 1
}

fetch() {
  curl --fail --silent --show-error --location --proto-redir '=https' \
    --output "$2" "$1" || stop "$1 could not be downloaded."
}

install_prjsync() {
  local source="${PRJSYNC_DOWNLOAD_URL:-$RELEASES}"
  [ "$(uname -s)" = "Darwin" ] || stop "it runs only on macOS."
  [ "$(sysctl -n hw.optional.arm64 2>/dev/null || echo 0)" = "1" ] ||
    stop "it needs a Mac with Apple silicon."
  [ "$(id -u)" != "0" ] ||
    stop "run this as yourself, without sudo. It goes in your own folder."
  [ -n "${HOME:-}" ] || stop "HOME is not set."

  local folder="$HOME/.local/bin"
  local target="$folder/prjsync"
  [ ! -d "$target" ] || stop "$target is a folder."

  work="$(mktemp -d)"
  staged=""
  trap 'rm -rf "$work" ${staged:+"$staged"}' EXIT

  echo "Downloading prjsync from $source"
  fetch "$source/$ASSET" "$work/$ASSET"
  fetch "$source/$ASSET.sha256" "$work/$ASSET.sha256"

  local expected actual
  read -r expected _ < "$work/$ASSET.sha256" || true
  [[ "$expected" =~ ^[0-9a-f]{64}$ ]] ||
    stop "the file with the SHA-256 does not hold one."
  actual="$(shasum -a 256 "$work/$ASSET")"
  actual="${actual%% *}"
  [ "$actual" = "$expected" ] ||
    stop "the download is damaged. Its SHA-256 is $actual, not $expected."

  chmod 755 "$work/$ASSET"
  local version
  version="$(HOME="$work" "$work/$ASSET" --version)" ||
    stop "the downloaded program does not start on this Mac."

  mkdir -p "$folder"
  staged="$(mktemp "$folder/.prjsync-XXXXXX")"
  cp "$work/$ASSET" "$staged"
  chmod 755 "$staged"
  mv -f "$staged" "$target"
  staged=""
  echo "Installed prjsync $version in $target"
  check_path "$folder" "$target"
}

check_path() {
  local folder="$1" target="$2" found
  case ":$PATH:" in
    *":$folder:"*) ;;
    *)
      echo "$folder is not in your PATH. To type only \"prjsync\", add this line to ~/.zshrc and open a new terminal:"
      echo "  export PATH=\"\$HOME/.local/bin:\$PATH\""
      return
      ;;
  esac
  found="$(command -v prjsync || true)"
  [ -z "$found" ] || [ "$found" = "$target" ] ||
    echo "Another prjsync comes first in your PATH: $found. Remove it, or it is the one that starts."
}

install_prjsync
