#!/bin/sh
# Install or update Factory on a Linux server. Run the same command again to update; data is kept.
#
#   curl -fsSL https://raw.githubusercontent.com/miladd3/factory/main/install.sh | sh
#   sh install.sh --build .        # build from a source checkout instead of downloading the image
#
# Settings (environment): FACTORY_IMAGE, FACTORY_PORT (4317), FACTORY_BIND (address to listen on),
# FACTORY_TAILSCALE=yes|no (don't ask).
set -eu

# Built by .github/workflows/image.yml
DEFAULT_IMAGE="ghcr.io/miladd3/factory:latest"
DIR=/opt/factory

say() { printf '%s\n' "$*"; }
step() { printf '\033[1m→ %s\033[0m\n' "$*"; }
die() { printf '\033[31m✗ %s\033[0m\n' "$*" >&2; exit 1; }
have() { command -v "$1" >/dev/null 2>&1; }

root() { if [ "$(id -u)" = 0 ]; then "$@"; else sudo "$@"; fi; }
compose() { root docker compose --project-directory "$DIR" "$@"; }
saved() { root sed -n "s/^$1=//p" "$DIR/.env" 2>/dev/null || true; }

fetch() { if have curl; then curl -fsSL "$1"; else wget -qO- "$1"; fi; }
# Download fully before running: a cut connection must not run half a script.
run_remote() {
  tmp=$(mktemp)
  fetch "$1" >"$tmp" || die "Could not download $1"
  root sh "$tmp" </dev/null >"$tmp.log" 2>&1 || { tail -n 20 "$tmp.log" >&2; die "$1 failed"; }
  rm -f "$tmp" "$tmp.log"
}

# Under `curl | sh` stdin is the script, so questions go to the terminal. No terminal: no.
ask() {
  (: </dev/tty) 2>/dev/null || return 1
  printf '%s [y/N] ' "$1" >/dev/tty
  read -r answer </dev/tty || return 1
  case $answer in [Yy]*) return 0 ;; *) return 1 ;; esac
}

lan_ip() { ip -4 route get 1.1.1.1 2>/dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p' | head -n1; }
is_private() { case $1 in 10.* | 192.168.* | 172.1[6-9].* | 172.2[0-9].* | 172.3[01].*) return 0 ;; *) return 1 ;; esac; }

install_docker() {
  if ! have docker; then
    step "Installing Docker"
    have curl || have wget || die "Install curl first."
    run_remote https://get.docker.com
  fi
  root docker info >/dev/null 2>&1 || { have systemctl && root systemctl enable --now docker >/dev/null 2>&1; } || true
  root docker info >/dev/null 2>&1 || die "Docker is installed but not running. Start it and run this again."
  root docker compose version >/dev/null 2>&1 || die "Docker's compose plugin is missing. Install docker-compose-plugin and run this again."
}

# Puts Factory on the tailnet over HTTPS. Sets URL on success.
use_tailscale() {
  case ${FACTORY_TAILSCALE:-} in
    yes) ;;
    no) return 1 ;;
    *)
      if [ "$FIRST" = no ]; then
        # An update keeps the choice made at install time.
        [ "$(saved FACTORY_TAILSCALE)" = yes ] || return 1
      else
        ask "Reach Factory from anywhere, privately, with Tailscale?" || return 1
      fi ;;
  esac
  have tailscale || { step "Installing Tailscale"; run_remote https://tailscale.com/install.sh; }
  root tailscale status >/dev/null 2>&1 || { step "Open the link below to add this server to Tailscale"; root tailscale up || return 1; }
  config=$(root tailscale serve status 2>/dev/null || true)
  case $config in
    *"127.0.0.1:$PORT"*) ;;
    "" | *"No serve config"*)
      # If HTTPS is off for the tailnet this prints the link to turn it on, and waits.
      root timeout 180 tailscale serve --bg "http://127.0.0.1:$PORT" || return 1 ;;
    *) say "  Tailscale already serves something else on this machine; leaving it alone."; return 1 ;;
  esac
  name=$(root tailscale status --json | sed -n 's/.*"DNSName": *"\([^"]*\)\.".*/\1/p' | head -n1)
  [ -n "$name" ] || return 1
  URL="https://$name"
}

main() {
  BUILD=""
  while [ $# -gt 0 ]; do
    case $1 in
      --build) [ $# -ge 2 ] || die "--build needs a folder"; BUILD=$2; shift 2 ;;
      *) die "Unknown option: $1" ;;
    esac
  done

  [ "$(uname -s)" = Linux ] || die "This installer is for Linux servers."
  case $(uname -m) in x86_64 | aarch64 | arm64) ;; *) die "Unsupported processor: $(uname -m)" ;; esac
  [ "$(id -u)" = 0 ] || have sudo || die "Run this as root."

  FIRST=yes
  root test ! -f "$DIR/.env" || FIRST=no
  if [ -n "$BUILD" ]; then IMAGE=factory:local
  else
    IMAGE=${FACTORY_IMAGE:-$(saved FACTORY_IMAGE)}
    IMAGE=${IMAGE:-$DEFAULT_IMAGE}
    [ -n "$IMAGE" ] || die "Factory's image is not published yet. From a source checkout, run: sh install.sh --build ."
  fi
  PORT=${FACTORY_PORT:-$(saved FACTORY_PORT)}
  PORT=${PORT:-4317}

  install_docker

  if [ -n "$BUILD" ]; then
    step "Building Factory (a few minutes)"
    root docker build -q -t "$IMAGE" "$BUILD" >/dev/null || die "The build failed."
  elif ! { step "Downloading Factory"; root docker pull -q "$IMAGE" >/dev/null 2>&1; }; then
    root docker image inspect "$IMAGE" >/dev/null 2>&1 || die "Could not download $IMAGE"
    say "  Not downloaded; using the copy of $IMAGE already here."
  fi

  URL=""
  TS=no
  BIND=${FACTORY_BIND:-}
  if use_tailscale; then
    TS=yes
    BIND=${BIND:-127.0.0.1}
  fi
  IP=$(lan_ip)
  BIND=${BIND:-$(saved FACTORY_BIND)}
  if [ -z "$BIND" ]; then
    # Home network: reachable from it. A public address: never on the open internet over plain http.
    if [ -n "$IP" ] && is_private "$IP"; then BIND=0.0.0.0; else BIND=127.0.0.1; fi
  fi

  step "Starting Factory"
  root mkdir -p "$DIR"
  root tee "$DIR/compose.yaml" >/dev/null <<'YAML'
# Written by Factory's install.sh; changes here are lost on update. Put yours in compose.override.yaml.
name: factory
services:
  factory:
    image: ${FACTORY_IMAGE}
    restart: unless-stopped
    init: true
    ports: ["${FACTORY_BIND}:${FACTORY_PORT}:4317"]
    volumes: ["data:/data"]
volumes:
  data:
    name: factory-data
YAML
  printf 'FACTORY_IMAGE=%s\nFACTORY_PORT=%s\nFACTORY_BIND=%s\nFACTORY_TAILSCALE=%s\n' "$IMAGE" "$PORT" "$BIND" "$TS" | root tee "$DIR/.env" >/dev/null
  compose --progress quiet up -d --wait || { compose logs --tail 20 || true; die "Factory did not start."; }

  if [ -z "$URL" ]; then
    case $BIND in
      0.0.0.0) URL="http://${IP:-localhost}:$PORT" ;;
      *) URL="http://$BIND:$PORT" ;;
    esac
  fi
  CODE=$(compose exec -T factory cat /data/setup-code </dev/null 2>/dev/null || true)
  say ""
  printf '\033[32m✓ Factory is running\033[0m\n'
  if [ "$BIND" = 127.0.0.1 ] && [ "$TS" = no ]; then
    say "  This server has no private address, so Factory only listens on the server itself."
    say "  On your computer:  ssh -L $PORT:127.0.0.1:$PORT $(id -un)@${IP:-this-server}"
  fi
  say "  Open  $URL"
  [ -z "$CODE" ] || say "  Code  $CODE"
}

main "$@"
