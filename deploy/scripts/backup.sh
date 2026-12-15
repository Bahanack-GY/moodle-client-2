#!/usr/bin/env bash
# Moodle Client — sauvegarde du serveur (à lancer SUR le serveur, ou par cron).
#
#   cd moodle-client/deploy
#   sudo ./scripts/backup.sh
#
# Crée backups/<date>/ avec :
#   central.dump        base du serveur central (pg_dump, format custom)
#   moodle.dump         base du Moodle intégré       (seulement avec le profil moodle)
#   moodledata.tar.gz   fichiers du Moodle intégré   (idem ; caches exclus)
#   caddy-data.tar.gz   certificats HTTPS
#   registration.tar.gz justificatifs des candidatures enseignants en attente (ADR-013)
#   env                 copie du fichier .env (SECRETS : indispensable pour restaurer)
# Garde les MC_BACKUP_KEEP dernières (7 par défaut). Restauration : voir le guide.
# Copiez régulièrement le dossier backups/ HORS du serveur.
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"

[ -f "$ENV_FILE" ] || die "$ENV_FILE introuvable dans $DEPLOY_DIR."
BACKUP_ROOT="${MC_BACKUP_DIR:-$DEPLOY_DIR/backups}"
KEEP="${MC_BACKUP_KEEP:-7}"
dest="$BACKUP_ROOT/$(date +%Y%m%d-%H%M%S)"
umask 077
mkdir -p "$dest"

running() { [ -n "$(compose ps -q --status running "$1" 2>/dev/null || true)" ]; }

say "Sauvegarde dans $dest"

running central-db || die "le service central-db ne tourne pas (docker compose -f docker-compose.prod.yml ps)."
compose exec -T central-db pg_dump -U mc -d moodle_client_central -Fc > "$dest/central.dump"
ok "base centrale ($(du -h "$dest/central.dump" | cut -f1))"

if running moodle-db; then
  compose exec -T moodle-db pg_dump -U moodle -d moodle -Fc > "$dest/moodle.dump"
  ok "base Moodle ($(du -h "$dest/moodle.dump" | cut -f1))"
fi
if running moodle; then
  compose exec -T moodle tar -C /var/www/moodledata \
    --exclude=./cache --exclude=./localcache --exclude=./sessions --exclude=./temp --exclude=./trashdir \
    -czf - . > "$dest/moodledata.tar.gz"
  ok "fichiers Moodle ($(du -h "$dest/moodledata.tar.gz" | cut -f1))"
fi
if running central; then
  # Pending teacher applications' documents (deleted once decided): small.
  compose exec -T central tar -C /data/registration -czf - . > "$dest/registration.tar.gz"
  ok "justificatifs des candidatures ($(du -h "$dest/registration.tar.gz" | cut -f1))"
fi
if running caddy; then
  compose exec -T caddy tar -C /data -czf - . > "$dest/caddy-data.tar.gz"
  ok "certificats"
fi
cp "$ENV_FILE" "$dest/env" && chmod 600 "$dest/env"
ok "configuration (.env)"

# Rotation: keep the $KEEP most recent backups.
mapfile -t old < <(find "$BACKUP_ROOT" -mindepth 1 -maxdepth 1 -type d -name '20*' | sort | head -n "-$KEEP")
for d in "${old[@]}"; do rm -rf "$d"; done
[ "${#old[@]}" -eq 0 ] || ok "${#old[@]} ancienne(s) sauvegarde(s) supprimée(s)"

say "Sauvegarde terminée : $dest"
