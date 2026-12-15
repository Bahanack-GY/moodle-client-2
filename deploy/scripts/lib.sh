# Shared helpers for install.sh / update.sh / backup.sh (sourced, not run).
# All scripts work from the deploy/ folder, whatever the current directory.

DEPLOY_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$DEPLOY_DIR"

# Overridable for tests: another .env file, extra compose files, project name.
ENV_FILE="${MC_ENV_FILE:-.env}"
case "$ENV_FILE" in /*) ENV_PATH="$ENV_FILE" ;; *) ENV_PATH="$DEPLOY_DIR/$ENV_FILE" ;; esac
export COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.prod.yml}"

say()  { printf '\n\033[1;34m==> %s\033[0m\n' "$*"; }
ok()   { printf '\033[32m    OK  %s\033[0m\n' "$*"; }
warn() { printf '\033[33m    ATTENTION : %s\033[0m\n' "$*" >&2; }
die()  { printf '\n\033[31mERREUR : %s\033[0m\n' "$*" >&2; exit 1; }

compose() { docker compose --env-file "$ENV_FILE" "$@"; }

# Value of KEY in the .env file (last definition wins; surrounding quotes removed).
env_get() {
  local line
  line="$(grep -E "^[[:space:]]*$1=" "$ENV_FILE" 2>/dev/null | tail -n 1 || true)"
  line="${line#*=}"
  line="${line%\"}"; line="${line#\"}"
  line="${line%\'}"; line="${line#\'}"
  printf '%s' "$line"
}

# Set KEY=VALUE in the .env file (replaces an active KEY= line, else appends one).
env_set() {
  local key="$1" value="$2"
  if grep -qE "^[[:space:]]*$key=" "$ENV_FILE"; then
    sed -i "s|^[[:space:]]*$key=.*|$key=$value|" "$ENV_FILE"
  else
    printf '%s=%s\n' "$key" "$value" >> "$ENV_FILE"
  fi
}

require_docker() {
  command -v docker >/dev/null 2>&1 \
    || die "Docker n'est pas installé. Installez-le avec :  curl -fsSL https://get.docker.com | sudo sh"
  docker info >/dev/null 2>&1 \
    || die "Docker ne répond pas. Lancez ce script avec sudo, ou ajoutez votre utilisateur au groupe docker."
  docker compose version >/dev/null 2>&1 \
    || die "Le plugin « docker compose » (v2) manque. Réinstallez Docker avec :  curl -fsSL https://get.docker.com | sudo sh"
  # configs.content (LiveKit configuration) needs Compose >= 2.23.
  local v major minor
  v="$(docker compose version --short 2>/dev/null | sed 's/^v//')"
  major="${v%%.*}"; minor="${v#*.}"; minor="${minor%%.*}"
  if [ -n "$major" ] && { [ "$major" -lt 2 ] || { [ "$major" -eq 2 ] && [ "${minor:-0}" -lt 23 ]; }; }; then
    die "docker compose $v est trop ancien (2.23 minimum). Mettez Docker à jour :  curl -fsSL https://get.docker.com | sudo sh"
  fi
}

# Wait until the central container reports healthy (migrations done, server up).
wait_central_healthy() {
  local timeout="${1:-300}" waited=0 id status
  while [ "$waited" -lt "$timeout" ]; do
    id="$(compose ps -q central 2>/dev/null || true)"
    if [ -n "$id" ]; then
      status="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$id" 2>/dev/null || true)"
      [ "$status" = "healthy" ] && return 0
    fi
    sleep 5; waited=$((waited + 5))
  done
  return 1
}

# Public URL of the server (what the installer and the browsers use).
public_url() {
  local url domain
  url="$(env_get PUBLIC_URL)"
  domain="$(env_get DOMAIN)"
  printf '%s' "${url:-https://$domain}"
}

# Wait until <public url>/api/v1/health answers through Caddy (certificate included).
wait_public_health() {
  local url="$1/api/v1/health" timeout="${2:-180}" waited=0
  while [ "$waited" -lt "$timeout" ]; do
    # shellcheck disable=SC2086
    if curl -fsS --max-time 10 ${MC_CURL_EXTRA:-} "$url" >/dev/null 2>&1; then return 0; fi
    sleep 5; waited=$((waited + 5))
  done
  return 1
}
