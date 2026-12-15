#!/bin/sh
# Bundled Moodle only (docker-compose.prod.yml, profile "moodle").
# Mounted into the erseco/alpine-moodle image's /docker-entrypoint-init.d/, so it
# runs at every container start, AFTER the image has installed/upgraded Moodle
# (02-configure-moodle.sh). Runs as the image user (nobody). Idempotent.
#
#   1. installs/updates the Moodle Client authoring plugin (local_mcauthoring)
#   2. runs the production setup (web services, admin service): see
#      moodle-client-setup.php
set -eu

SRC=/opt/moodle-client
HTML=/var/www/html
# Moodle >= 5.1 serves from public/ (the image moves plugins there too).
if [ -d "$HTML/public" ]; then WEBROOT="$HTML/public"; else WEBROOT="$HTML"; fi

# ---------------------------------------------------------------- authoring plugin
# TODO(local_mcauthoring): the teacher-authoring Moodle plugin is developed in
# infra/moodle/local_mcauthoring and mounted here read-only by
# docker-compose.prod.yml. Once it ships as a release zip, it can instead be
# installed with the image's PLUGINS variable, e.g.
#   PLUGINS="local_mcauthoring=https://example.cm/local_mcauthoring.zip"
# and this block removed.
PLUGIN_SRC="$SRC/local_mcauthoring"
PLUGIN_DST="$WEBROOT/local/mcauthoring"
if [ -f "$PLUGIN_SRC/version.php" ]; then
  if ! diff -rq "$PLUGIN_SRC" "$PLUGIN_DST" >/dev/null 2>&1; then
    echo "[moodle-client] installing local_mcauthoring..."
    rm -rf "$PLUGIN_DST"
    cp -r "$PLUGIN_SRC" "$PLUGIN_DST"
  fi
  # No-op when nothing changed; installs/upgrades the plugin otherwise.
  php -d max_input_vars=10000 "$HTML/admin/cli/upgrade.php" --non-interactive >/dev/null
  echo "[moodle-client] local_mcauthoring: up to date"
else
  echo "[moodle-client] WARNING: $PLUGIN_SRC not found: teacher authoring (add sections, quizzes...) will not work" >&2
fi

# ---------------------------------------------------------------- web services
php "$SRC/moodle-client-setup.php"
