#!/usr/bin/env bash
# Moodle Client — mise à jour du serveur (à lancer SUR le serveur).
#
#   cd moodle-client/deploy
#   sudo ./scripts/update.sh              # sauvegarde, puis mise à jour
#   sudo ./scripts/update.sh --no-backup  # sans sauvegarde préalable
#
# 1. sauvegarde (scripts/backup.sh) ;
# 2. récupère le nouveau code (git pull, si le dossier est un dépôt git ;
#    sinon, remplacez d'abord le dossier par la nouvelle version, en gardant
#    deploy/.env et deploy/backups) ;
# 3. reconstruit les images et redémarre ce qui a changé (les migrations de la
#    base centrale s'appliquent toutes seules au démarrage) ;
# 4. attend que le serveur réponde.
# Les données (bases, fichiers Moodle, certificats) sont dans des volumes
# Docker : elles ne sont pas touchées.
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"

[ -f "$ENV_FILE" ] || die "$ENV_FILE introuvable dans $DEPLOY_DIR : lancez d'abord scripts/install.sh."
require_docker

if [ "${1:-}" != "--no-backup" ]; then
  say "Sauvegarde avant mise à jour"
  "$DEPLOY_DIR/scripts/backup.sh"
fi

if [ -d "$DEPLOY_DIR/../.git" ] && [ -z "${MC_SKIP_GIT_PULL:-}" ]; then
  say "Récupération du nouveau code (git pull)"
  git -C "$DEPLOY_DIR/.." pull --ff-only
fi

say "Construction des nouvelles images"
compose build --pull
say "Redémarrage des services modifiés"
compose up -d --remove-orphans

say "Attente du serveur central"
wait_central_healthy 300 || { compose logs --tail 80 central || true; die "le serveur central ne redémarre pas (journal ci-dessus)."; }
ok "serveur central démarré"

url="$(public_url)"
if wait_public_health "$url" 120; then ok "$url répond"; else warn "$url ne répond pas : docker compose -f docker-compose.prod.yml logs caddy"; fi

# Image layers left untagged by this stack's rebuild only (other projects' images are left alone).
docker image prune -f --filter "label=com.docker.compose.project=moodle-client-prod" >/dev/null 2>&1 || true
say "Mise à jour terminée"
