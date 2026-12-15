#!/usr/bin/env bash
# Moodle Client — première installation du serveur (à lancer SUR le serveur).
#
#   cd moodle-client/deploy
#   sudo ./scripts/install.sh
#
# 1. vérifie Docker ;
# 2. crée .env depuis .env.prod.example s'il n'existe pas, demande le domaine
#    et l'adresse de Moodle, génère tous les secrets vides (openssl) ;
# 3. construit les images et démarre la pile (docker compose up -d) ;
# 4. attend que le serveur réponde en HTTPS.
# Relancer le script est sans danger : rien de ce qui est déjà rempli n'est modifié.
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"

say "Vérification des prérequis"
require_docker
command -v openssl >/dev/null 2>&1 || die "openssl manque :  sudo apt install -y openssl"
command -v curl >/dev/null 2>&1 || die "curl manque :  sudo apt install -y curl"
ok "Docker $(docker version --format '{{.Server.Version}}'), compose $(docker compose version --short)"

# ----------------------------------------------------------------------------- .env
if [ ! -f "$ENV_FILE" ]; then
  cp .env.prod.example "$ENV_FILE"
  ok "fichier $ENV_FILE créé depuis .env.prod.example"
fi
chmod 600 "$ENV_FILE"

ask() { # ask KEY "question" (only when the value is still the example one or empty)
  local key="$1" question="$2" current answer
  current="$(env_get "$key")"
  case "$current" in ""|*example.cm*)
    if [ -t 0 ]; then
      read -r -p "    $question " answer
      [ -n "$answer" ] || die "$key est obligatoire."
      env_set "$key" "$answer"
    else
      die "$key n'est pas rempli dans $ENV_PATH (valeur actuelle : '${current}'). Modifiez-le puis relancez."
    fi
  esac
}
say "Configuration ($ENV_FILE)"
if [ -z "$(env_get SITE_ADDRESS)" ]; then
  ask DOMAIN "Nom de domaine du serveur (ex. mc.monecole.cm) :"
  domain="$(env_get DOMAIN)"
  domain="${domain#https://}"; domain="${domain#http://}"; domain="${domain%%/*}"
  env_set DOMAIN "$domain"
fi
ask MOODLE_URL "Adresse du Moodle de l'établissement (ex. https://moodle.monecole.cm) :"
env_set MOODLE_URL "$(env_get MOODLE_URL | sed 's|/*$||')"

gen_if_empty() { # gen_if_empty KEY command...
  local key="$1"; shift
  if [ -z "$(env_get "$key")" ]; then
    env_set "$key" "$("$@")"
    ok "$key généré"
  fi
}
gen_if_empty CENTRAL_DB_PASSWORD openssl rand -hex 24
gen_if_empty JWT_SECRET openssl rand -hex 32
gen_if_empty TOKEN_ENC_KEY openssl rand -base64 32
gen_if_empty LIVEKIT_API_KEY sh -c 'printf "mc%s" "$(openssl rand -hex 6)"'
gen_if_empty LIVEKIT_API_SECRET openssl rand -hex 32
gen_if_empty MOODLE_DB_PASSWORD openssl rand -hex 24
# Moodle's password policy: upper, lower, digit and a non-alphanumeric character.
gen_if_empty MOODLE_ADMIN_PASSWORD sh -c 'printf "Mc%s-Z9" "$(openssl rand -hex 8)"'

bundled=false
case "$(env_get COMPOSE_PROFILES)" in *moodle*) bundled=true ;; esac
if $bundled; then
  moodle_domain="$(env_get MOODLE_DOMAIN)"; moodle_domain="${moodle_domain:-moodle.$(env_get DOMAIN)}"
  if [ -z "$(env_get MOODLE_SITE_ADDRESS)" ] && [ "$(env_get MOODLE_URL)" != "https://$moodle_domain" ]; then
    warn "Moodle intégré activé : MOODLE_URL devrait être https://$moodle_domain (actuellement $(env_get MOODLE_URL))."
  fi
  [ -f ../infra/moodle/local_mcauthoring/version.php ] \
    || warn "plugin ../infra/moodle/local_mcauthoring introuvable : l'édition de cours par les enseignants ne marchera pas."
fi

chmod +x moodle/90-moodle-client.sh scripts/*.sh central/entrypoint.sh 2>/dev/null || true

# ----------------------------------------------------------------------------- DNS (online mode)
if [ -z "$(env_get SITE_ADDRESS)" ] && command -v getent >/dev/null 2>&1; then
  domain="$(env_get DOMAIN)"
  dns_ip="$(getent ahostsv4 "$domain" 2>/dev/null | awk 'NR==1{print $1}' || true)"
  my_ip="$(curl -4 -fsS --max-time 5 https://api.ipify.org 2>/dev/null || true)"
  if [ -z "$dns_ip" ]; then
    warn "$domain ne pointe vers aucune adresse : créez l'enregistrement DNS A (voir le guide). Le certificat HTTPS ne pourra pas être obtenu avant."
  elif [ -n "$my_ip" ] && [ "$dns_ip" != "$my_ip" ]; then
    warn "$domain pointe vers $dns_ip mais ce serveur a l'adresse $my_ip. Vérifiez l'enregistrement DNS A."
  else
    ok "DNS : $domain -> $dns_ip"
  fi
fi

# ----------------------------------------------------------------------------- build + start
say "Construction des images (5 à 15 minutes la première fois)"
compose build
say "Démarrage"
compose up -d --remove-orphans

say "Attente du serveur central (migrations de la base, démarrage)"
if wait_central_healthy 300; then
  ok "serveur central démarré"
else
  compose logs --tail 50 central || true
  die "le serveur central ne démarre pas (journal ci-dessus). Vérifiez MOODLE_URL et les secrets dans $ENV_FILE."
fi

url="$(public_url)"
say "Vérification de $url (le premier certificat HTTPS peut prendre une minute)"
if wait_public_health "$url" 180; then
  ok "$url/api/v1/health répond"
else
  warn "$url ne répond pas encore. Causes fréquentes : DNS pas encore propagé, ports 80/443 fermés dans le pare-feu."
  warn "Journal de Caddy :  docker compose -f docker-compose.prod.yml logs caddy"
fi

# ----------------------------------------------------------------------------- summary
cat <<EOF

────────────────────────────────────────────────────────────────────────────
 Moodle Client est installé.

   Application web          : $url
   Adresse pour l'installeur : $url
       (sur le PC de build :  MC_CENTRAL_URL=$url pnpm package:desktop)
   Superadmin(s)            : $(env_get SUPERADMIN_USERNAMES) (comptes Moodle)
EOF
if $bundled; then
cat <<EOF

   Moodle intégré           : $(env_get MOODLE_URL)
       administrateur : $(env_get MOODLE_ADMIN_USERNAME)   mot de passe : dans $ENV_PATH (MOODLE_ADMIN_PASSWORD)
       La première installation de Moodle prend 3 à 10 minutes. Suivre :
         docker compose -f docker-compose.prod.yml logs -f moodle
       Puis le jeton serveur pour la console d'administration :
         docker compose -f docker-compose.prod.yml exec moodle php /opt/moodle-client/moodle-client-setup.php --create-token
EOF
fi
cat <<EOF

 Sauvegardez $ENV_PATH en lieu sûr (il contient les clés du serveur).
 Sauvegardes automatiques : voir le guide (scripts/backup.sh + cron).
────────────────────────────────────────────────────────────────────────────
EOF
