# Moodle Client 2

**Client Moodle qui fonctionne hors connexion.** ENSPY, Département de Génie Informatique, Groupe 7, cours d'IHM (Pr Batchakui, 2026–2027).

🇬🇧 English version: [README.en.md](README.en.md)

Moodle Client 2 permet aux étudiants et aux enseignants de travailler sur leurs cours Moodle même sans Internet :
- consulter les cours ;
- rendre des devoirs et répondre aux quiz ;
- corriger ;
- échanger des messages.

Tout ce qui est fait hors ligne part automatiquement vers Moodle dès que la connexion revient. L'application existe en deux versions qui partagent la même interface : une **application de bureau Windows** (installateur `.exe`) et une **application web**.

---

## Sommaire

1. [Fonctionnalités](#fonctionnalités)
2. [Exigences de l'évaluation (Computer Clinic 2)](#exigences-de-lévaluation-computer-clinic-2)
3. [Installation en une seule commande](#installation-en-une-seule-commande)
4. [Environnement de développement pré-configuré](#environnement-de-développement-pré-configuré)
5. [Variables d'environnement](#variables-denvironnement)
6. [Lancer l'application](#lancer-lapplication)
7. [Construire (build)](#construire-build)
8. [Tests](#tests)
9. [Dépendances et versionnage](#dépendances-et-versionnage)
10. [Environnements virtuels (Docker)](#environnements-virtuels-docker)
11. [Fichiers de routage](#fichiers-de-routage)
12. [Diagrammes](#diagrammes)
13. [Structure du dépôt](#structure-du-dépôt)
14. [Questions de recherche](#questions-de-recherche)
15. [Documentation complémentaire](#documentation-complémentaire)

---

## Fonctionnalités

| Rôle | Ce qu'il peut faire |
|---|---|
| **Étudiant** | Tableau de bord « À faire », cours et contenus (lisibles hors ligne sur le bureau), devoirs (texte + fichiers, brouillons hors ligne), quiz (hors ligne si autorisé), notes, calendrier, médiathèque, messagerie, appels audio/vidéo avec partage d'écran et de fichiers, inscription autonome et demandes d'inscription aux cours (catalogue) |
| **Enseignant** | Tout ce qui précède, plus : **création de ses propres cours**, correction des devoirs (« À corriger »), carnet de notes avec export CSV, création de contenus et de quiz, résultats des quiz, participants du cours, page **Demandes** (accepter/refuser des étudiants, en masse) et **période d'inscription** par cours. Un enseignant peut aussi postuler depuis la page de connexion, avec pièces justificatives (KYC) |
| **Superadmin** | Console d'administration : comptes et rôles, création de cours et affectation des enseignants, validation des candidatures enseignants (KYC), appareils, journal d'activité, annonce, token serveur Moodle, ouverture des inscriptions |

Synchronisation automatique (M1), console Superadmin (M2), interface soignée (M3 : clair/sombre, français/anglais, clavier et lecteurs d'écran), messagerie (M4), exécutable installable (M5), token serveur Moodle (M6). Les scénarios S6 à S12 du cahier des charges sont couverts par des tests de bout en bout.

## Exigences de l'évaluation (Computer Clinic 2)

Ce que l'évaluation demande, et où le trouver dans ce dépôt :

| # | Exigence | Où / comment |
|---|---|---|
| 1 | **Environnement de développement pré-configuré** | [`.devcontainer/devcontainer.json`](.devcontainer/devcontainer.json) (VS Code Dev Containers ou GitHub Codespaces : Node 24 + Docker, ports et extensions préréglés) et [`.vscode/extensions.json`](.vscode/extensions.json). Voir [la section dédiée](#environnement-de-développement-pré-configuré) |
| 2 | **Fichier des variables d'environnement** | [`.env.example`](.env.example) (développement) et [`deploy/.env.prod.example`](deploy/.env.prod.example) (production). Le vrai `.env` n'est jamais versionné. Voir [Variables d'environnement](#variables-denvironnement) |
| 3 | **Dépendances et versionnage** (dépendances, outils utilisés et leurs caractéristiques) | Section [Dépendances et versionnage](#dépendances-et-versionnage). Versions verrouillées par [`pnpm-lock.yaml`](pnpm-lock.yaml), version de Node dans [`.nvmrc`](.nvmrc), version de pnpm dans `package.json` (`packageManager`) |
| 4 | **Environnements virtuels** (exécuter le projet sur n'importe quelle machine) | [`docker-compose.yml`](docker-compose.yml) : Moodle, 2 × PostgreSQL, LiveKit et Mailpit en conteneurs. [`deploy/`](deploy/) : pile de production complète en Docker. Le conteneur de développement (exigence 1) isole aussi Node. Voir [Environnements virtuels](#environnements-virtuels-docker) |
| 5 | **Fichiers de routage** | Routes de l'interface : [`apps/web/src/app/router.tsx`](apps/web/src/app/router.tsx). Routes de l'API : les fichiers `*.controller.ts`. Voir [Fichiers de routage](#fichiers-de-routage) |
| 6 | **Script d'installation en une seule commande** | [`scripts/setup.mjs`](scripts/setup.mjs) : `node scripts/setup.mjs`. Voir [Installation](#installation-en-une-seule-commande) |
| 7 | **Diagrammes à jour** (au minimum le diagramme de classes métier) | [`docs/architecture/diagrammes.pdf`](docs/architecture/diagrammes.pdf) : diagramme de classes métier, architecture 3 niveaux, séquences « hors ligne puis resynchronisation » et « demande d'inscription » (PDF, diagrammes Mermaid) |
| 8 | **README en anglais et en français** | Ce fichier (français) et [`README.en.md`](README.en.md) (anglais) |
| — | **À chercher** : les étapes entre l'appui sur une touche (ex. « A ») et son affichage ; ce qu'est le formatage d'une mémoire et ce qui se passe pendant le formatage | [`docs/rapport/questions-recherche.pdf`](docs/rapport/questions-recherche.pdf) |

## Installation en une seule commande

**Prérequis :** [Node.js](https://nodejs.org/) ≥ 22.18 (24 recommandé, voir `.nvmrc`), [Docker](https://docs.docker.com/get-docker/) avec Docker Compose v2 et Git. pnpm est installé automatiquement par Corepack s'il manque.

```bash
git clone https://github.com/Bahanack-GY/moodle-client-2.git
cd moodle-client-2
node scripts/setup.mjs
```

Le script fait tout, et on peut le relancer sans risque :

1. vérifie Node et Docker ;
2. installe pnpm (version figée) si nécessaire ;
3. installe les dépendances (`pnpm install --frozen-lockfile`) ;
4. crée `.env` à partir de `.env.example` avec des secrets générés aléatoirement (un `.env` existant n'est jamais écrasé) ;
5. génère les clients Prisma ;
6. démarre les conteneurs (Moodle, PostgreSQL, LiveKit, Mailpit), attend Moodle, puis le configure : services web, plugin d'édition `local_mcauthoring`, comptes de test. Il migre aussi la base centrale ;
7. compile tout le projet.

Options : `--no-docker` (sans conteneurs : dépendances, `.env`, Prisma et compilation seulement) et `--no-build`.

> Le tout premier démarrage de Moodle installe Moodle dans son conteneur : comptez plusieurs minutes.

**Comptes de test**, uniquement pour le Moodle local de développement (personnes fictives) :

| Identifiant | Mot de passe | Rôle |
|---|---|---|
| `etu.mbarga` | `Etu_Dev_2026!` | étudiante |
| `prof.ngono` | `Prof_Dev_2026!` | enseignant (IHM et GL) |
| `admin` | `Moodle_Dev_2026!` | Superadmin |

## Environnement de développement pré-configuré

Deux possibilités :

- **Conteneur de développement** (recommandé pour une machine vierge). Ouvrez le dossier dans VS Code avec l'extension *Dev Containers*, puis choisissez **« Reopen in Container »**. Vous pouvez aussi créer un **GitHub Codespace** depuis le dépôt. Le conteneur fournit Node 24 et Docker. Il lance `node scripts/setup.mjs` à sa création, redirige les ports (5000 API, 5173 web, 8080 Moodle, 8025 Mailpit, 7880 LiveKit) et installe les extensions utiles (Prisma, Tailwind, Playwright, Mermaid). L'application de bureau Electron, qui a besoin d'un écran, se lance plutôt hors du conteneur.
- **Sur votre machine** : installez Node (version de `.nvmrc`, par exemple `nvm use`) et Docker, puis `node scripts/setup.mjs`. VS Code propose les extensions recommandées (`.vscode/extensions.json`).

## Variables d'environnement

Toutes les variables sont documentées dans [`.env.example`](.env.example), qui sert de modèle au fichier `.env` (créé par le script d'installation). Les principales :

| Variable | Rôle | Valeur de développement |
|---|---|---|
| `CENTRAL_PORT` | Port du serveur central | 5000 |
| `DATABASE_URL` | Base PostgreSQL du serveur central | `postgresql://mc:…@localhost:5434/moodle_client_central` |
| `JWT_SECRET`, `JWT_TTL_SECONDS` | Signe les jetons de session de l'application ; durée de validité | généré par le script |
| `TOKEN_ENC_KEY` | Chiffre (AES-256-GCM) les tokens Moodle stockés | généré par le script |
| `MOODLE_URL` / `MOODLE_SERVICE` | Moodle utilisé et service web | `http://localhost:8080` / `moodle_mobile_app` |
| `WEB_ORIGINS` | Origines autorisées (CORS) | `http://localhost:5173` |
| `SUPERADMIN_USERNAMES` | Comptes Moodle qui deviennent Superadmin | `admin` |
| `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | Messagerie temps réel et appels | valeurs du mode `--dev` de LiveKit |
| `AUTH_RATE_LIMIT_PER_MIN`, `REGISTRATION_RATE_LIMIT_PER_HOUR` | Limites anti-abus (connexion, inscriptions) | 5 / 5 |
| `MIRROR_MAX_AGE_SEC` | Fraîcheur de la copie Moodle pour le web | 180 |
| `CALL_RING_TIMEOUT_SEC` | Durée de sonnerie d'un appel | 30 |
| `REGISTRATION_FILES_DIR` | Dossier des pièces justificatives des candidatures | voir `.env.example` |
| `LOCAL_PORT`, `LOCAL_DATA_DIR`, `CENTRAL_SYNC_URL` | Backend local de l'application de bureau | 5174, `./data`, `http://localhost:5000/api/v1` |
| `VITE_API_URL`, `VITE_MOODLE_URL` | Adresses utilisées par l'interface web | `http://localhost:5000/api/v1`, `http://localhost:8080` |

Production : [`deploy/.env.prod.example`](deploy/.env.prod.example) (domaine, mots de passe des bases, LiveKit public…). Le fichier `.env` réel contient des secrets : il est exclu de Git (`.gitignore`).

## Lancer l'application

Après l'installation, dans deux terminaux :

```bash
pnpm server:dev     # serveur central  → http://localhost:5000/api/v1/health
pnpm web:dev        # application web  → http://localhost:5173
```

Application de bureau (en développement, avec `web:dev` lancé) :

```bash
pnpm desktop:dev
```

Autres commandes utiles :

| Commande | Effet |
|---|---|
| `pnpm stack:up` / `pnpm stack:down` | démarrer / arrêter les conteneurs |
| `pnpm moodle:setup` | (re)configurer le Moodle de développement (idempotent) |
| `pnpm --filter @mc/db migrate:central:deploy` | appliquer les migrations de la base centrale |
| `pnpm db:generate` | régénérer les clients Prisma |

Moodle de développement : http://localhost:8080. Les e-mails envoyés par Moodle sont capturés par Mailpit : http://localhost:8025.

## Construire (build)

| Objectif | Commande | Résultat |
|---|---|---|
| Tout compiler | `pnpm build` | `dist/` de chaque paquet + `apps/web/dist` |
| **Installateur Windows** (M5) | `MC_CENTRAL_URL=https://sync.mon-ecole.cm pnpm package:desktop` | `apps/desktop/release/<version>/MoodleClient-Setup-<version>.exe` |
| Application de bureau décompressée (test rapide) | `pnpm package:desktop -- --dir` | `apps/desktop/release/<version>/win-unpacked/` |
| Serveur en ligne (production) | voir [`docs/deploy/serveur-en-ligne.pdf`](docs/deploy/serveur-en-ligne.pdf) | pile Docker : Caddy (HTTPS), serveur central, PostgreSQL, LiveKit, Moodle optionnel |

L'installateur est fait pour des utilisateurs non techniciens. Il installe sans droits administrateur, sans aucun prérequis (Electron embarque Node et SQLite), et l'adresse du serveur en ligne est déjà remplie. Une école disposant de son propre serveur sur un réseau privé peut la modifier. Installation silencieuse : `MoodleClient-Setup.exe /S /SERVER=<url>`. Détails : [`docs/install/windows.pdf`](docs/install/windows.pdf).

## Tests

| Commande | Ce qui est testé |
|---|---|
| `pnpm test` | tests unitaires et de composants (Vitest, Node test runner) |
| `pnpm e2e` | 14 suites de bout en bout contre le **vrai** Moodle : connexion, synchronisation hors ligne (S6, S7, S9, S12), console Superadmin (S8), correction, fichiers, messagerie temps réel, appels, quiz, création de contenus, devoirs (création, remise, correction), création de cours, inscriptions et candidatures, périodes d'inscription. Le serveur central doit tourner avec `AUTH_RATE_LIMIT_PER_MIN=100 REGISTRATION_RATE_LIMIT_PER_HOUR=100` |
| `pnpm --filter @mc/web test:e2e` | Playwright avec données simulées : accessibilité (axe), clavier, captures d'écran (clair/sombre, 1280 et 375 px) |
| `pnpm e2e:ui` | Playwright sur la vraie pile : parcours par rôle dans le navigateur et application de bureau **empaquetée** avec coupure réseau |
| `node scripts/sandbox/run-s10.mjs` | S10 : installation sur une machine Windows vierge (Windows Sandbox), première synchronisation, travail hors ligne, resynchronisation automatique |

## Dépendances et versionnage

**Versionnage**
- Version de l'application : `0.1.0` (SemVer), dans `package.json` et dans le nom de l'installateur.
- Les versions exactes de toutes les dépendances sont figées par `pnpm-lock.yaml`. L'installation utilise `--frozen-lockfile`, si bien que tout le monde installe exactement les mêmes versions.
- Node est fixé par `.nvmrc` (24) et `engines` (≥ 22.18) ; pnpm par `packageManager` (`pnpm@12.4.1`, via Corepack).
- Les images Docker sont figées par étiquette dans `docker-compose.yml` (sauf `erseco/alpine-moodle`).
- Base de données : schéma versionné par migrations Prisma (`packages/db/prisma/*/migrations/`).
- Décisions d'architecture tracées dans [`docs/architecture/decisions.pdf`](docs/architecture/decisions.pdf) (ADR-001 à ADR-014).

**Outils et leurs caractéristiques**

| Outil | Version | Rôle / caractéristiques |
|---|---|---|
| Node.js | ≥ 22.18 (24 conseillé) | moteur JavaScript côté serveur ; ESM natif |
| pnpm | 12.4.1 | gestionnaire de paquets en *monorepo* (workspaces), stockage partagé, installations reproductibles |
| TypeScript | 7 | typage statique ; compilateur natif ; `tsc -b` compile tout le dépôt par références de projets |
| Docker + Compose | v2 | conteneurs pour Moodle, les bases et LiveKit (environnement identique partout) |
| Git + GitHub | — | gestion de versions |

**Principales dépendances**

| Partie | Dépendance | Version | Pourquoi |
|---|---|---|---|
| Serveur central | NestJS (`@nestjs/*`) | 12.6 | framework backend modulaire, injection de dépendances ; mêmes modules métier côté serveur et côté poste (`@mc/core`) |
| | Prisma (`prisma`, `@prisma/client`, adaptateurs pg / better-sqlite3) | 7.10 | ORM typé, migrations versionnées ; PostgreSQL au centre, SQLite sur le poste |
| | PostgreSQL | 16 (central), 17 (Moodle) | base de données du serveur central |
| | `@nestjs/jwt`, `@nestjs/throttler` | 12.0 / 6.8 | jetons de session, limitation de débit |
| | `class-validator`, `class-transformer` | 0.15 / 0.5 | validation des requêtes |
| | `livekit-server-sdk` | 2.20 | jetons LiveKit (messagerie temps réel, appels) |
| Application de bureau | Electron | 45.7 | fenêtre native Windows, embarque Node et Chromium |
| | `better-sqlite3` | 13.2 | SQLite local, un fichier par utilisateur |
| | `async-mutex`, `p-retry` | 0.5 / 9.0 | file de synchronisation, nouvelles tentatives |
| | electron-builder | 26.18 | installateur NSIS (`.exe`) |
| Interface (web + bureau) | React / React DOM | 19.3 | interface |
| | Vite | 8.4 | serveur de développement et compilation |
| | React Router | 8.5 | routage de l'interface |
| | TanStack Query | 5.108 | cache des données, requêtes |
| | Tailwind CSS | 4.3 | styles (jetons de couleur clair/sombre) |
| | Radix UI | 1.8 | composants accessibles (dialogues, menus…) |
| | i18next / react-i18next | 27 / 18 | traduction français / anglais |
| | Hugeicons | 4.5 | icônes |
| | `livekit-client`, `@livekit/components-react` | 2.26 / 2.9.26 | appels audio/vidéo, partage d'écran |
| | DOMPurify | 3.5 | nettoyage du HTML venant de Moodle |
| Tests | Vitest | 5.1 | tests unitaires et de composants |
| | Testing Library, jsdom, MSW | 16 / 31 / 3.0 | rendu, DOM simulé, API simulée |
| | Playwright | 1.66 | tests de bout en bout dans un vrai navigateur et dans Electron |
| | axe-core | 4.14 | contrôles d'accessibilité automatiques |
| Services (Docker) | Moodle (`erseco/alpine-moodle`) | 5.x | Moodle de développement |
| | LiveKit server | 1.14.0 | serveur WebRTC (temps réel, appels) |
| | Mailpit | 1.29 | capture des e-mails de développement |

Les versions exactes installées sont celles de `pnpm-lock.yaml`.

## Environnements virtuels (Docker)

Le projet s'exécute de la même manière sur n'importe quelle machine grâce aux conteneurs :

| Service (`docker-compose.yml`) | Image | Port hôte | Rôle |
|---|---|---|---|
| `moodle` | `erseco/alpine-moodle` | 8080 | Moodle de développement |
| `moodle-db` | `postgres:17-alpine` | — | base de Moodle |
| `central-db` | `postgres:16-alpine` | 5434 | base du serveur central |
| `livekit` | `livekit/livekit-server:v1.14.0` | 7880 | messagerie temps réel et appels |
| `mailpit` | `axllent/mailpit:v1.29` | 8025 | boîte de réception de test |

Production : [`deploy/docker-compose.prod.yml`](deploy/docker-compose.prod.yml), avec les images du serveur central et de l'application web ([`deploy/Dockerfile.central`](deploy/Dockerfile.central), [`deploy/Dockerfile.web`](deploy/Dockerfile.web)), Caddy pour HTTPS, et les scripts `install.sh`, `update.sh` et `backup.sh`.

Côté Node, l'isolation est assurée par pnpm (dépendances locales au projet) et par le [conteneur de développement](#environnement-de-développement-pré-configuré).

## Fichiers de routage

**Routes de l'interface** (React Router) : [`apps/web/src/app/router.tsx`](apps/web/src/app/router.tsx)

| Route | Page |
|---|---|
| `/login`, `/register`, `/register/student`, `/register/teacher` | connexion, création de compte, candidature enseignant |
| `/` | tableau de bord (selon le rôle) |
| `/courses`, `/courses/catalogue`, `/courses/:courseId` | mes cours, catalogue, détail d'un cours (contenu, devoirs, quiz, notes, participants, demandes) |
| `/assignments`, `/assignments/:assignmentId` | devoirs / « À corriger », remise ou correction |
| `/quizzes`, `/quizzes/:quizId` | quiz (réponse pour l'étudiant, résultats pour l'enseignant) |
| `/courses/:courseId/quizzes/new`, `/courses/:courseId/quizzes/:moduleId/edit` | éditeur de quiz |
| `/courses/:courseId/assignments/new`, `/courses/:courseId/assignments/:moduleId/edit` | éditeur de devoir (ADR-015) |
| `/grades`, `/calendar`, `/media`, `/messages`, `/messages/:conversationKey` | notes, calendrier, médiathèque, messagerie |
| `/demandes` | demandes d'inscription (enseignants, administrateurs) |
| `/admin`, `/admin/:section` | console d'administration |
| `/settings`, `/profile` | paramètres, profil |

**Routes de l'API** (NestJS, préfixe `/api/v1`). Chaque fichier `*.controller.ts` déclare ses routes :

| Fichier | Préfixe | Contenu |
|---|---|---|
| [`packages/core/src/courses/courses.controller.ts`](packages/core/src/courses/courses.controller.ts) | `/courses` | cours, détail, participants (serveur **et** poste) |
| [`packages/core/src/domain/domain.controllers.ts`](packages/core/src/domain/domain.controllers.ts) | `/assignments`, `/quizzes`, `/quiz-attempts`, `/grading`, `/grades`, `/events`, `/chat`, `/files` | domaine partagé (serveur **et** poste) |
| [`packages/core/src/health/health.controller.ts`](packages/core/src/health/health.controller.ts) | `/health` | état du service |
| [`apps/server/src/auth/auth.controller.ts`](apps/server/src/auth/auth.controller.ts), [`devices.controller.ts`](apps/server/src/auth/devices.controller.ts) | `/auth`, `/auth/devices` | connexion via Moodle, appareils |
| [`apps/server/src/courses/course-import.controller.ts`](apps/server/src/courses/course-import.controller.ts) | `/courses` | import de cours (serveur central) |
| [`apps/server/src/sync/sync.controller.ts`](apps/server/src/sync/sync.controller.ts) | `/sync` | synchronisation `pull` / `push` |
| [`apps/server/src/admin/admin.controller.ts`](apps/server/src/admin/admin.controller.ts) | `/admin`, `/teaching` | console Superadmin ; création d'un cours par un enseignant |
| [`apps/server/src/registration/registration.controller.ts`](apps/server/src/registration/registration.controller.ts) | `/registration`, `/catalogue`, `/enrolment-requests`, `/enrolment-windows`, `/admin/teacher-applications` | inscriptions, demandes, périodes, candidatures |
| [`apps/server/src/authoring/authoring.controller.ts`](apps/server/src/authoring/authoring.controller.ts) | `/authoring` | création de contenus, de quiz et de devoirs (`POST /authoring/courses/:courseId/assignments`, `GET`/`PUT /authoring/assignments/:moduleId`, ADR-015) |
| [`apps/server/src/realtime/realtime.controller.ts`](apps/server/src/realtime/realtime.controller.ts), [`calls/calls.controller.ts`](apps/server/src/calls/calls.controller.ts) | `/chat`, `/calls` | temps réel, fichiers de conversation, appels |
| `apps/desktop/src/**/*.controller.ts` | mêmes préfixes | backend local du poste (hors ligne), relais vers le serveur central |

La liste complète des routes de l'API, avec les droits et les codes d'erreur, se trouve dans [`README.en.md`, section « Central API »](README.en.md#central-api-phase-1).

## Diagrammes

[`docs/architecture/diagrammes.pdf`](docs/architecture/diagrammes.pdf) contient :
- **le diagramme de classes métier** ;
- l'architecture en 3 niveaux ;
- la séquence « travail hors ligne puis resynchronisation » ;
- la séquence « demande d'inscription ».

Ils sont écrits en Mermaid et publiés en PDF.

## Structure du dépôt

```
apps/
  server/      serveur central NestJS (PostgreSQL, seul niveau qui parle à Moodle)
  desktop/     application Electron + backend NestJS local (SQLite, hors ligne)
  web/         interface React (Vite), utilisée par le navigateur ET par la fenêtre de bureau
packages/
  core/        modules métier NestJS partagés par le serveur et le poste
  sync/        logique de synchronisation (diagnostic, conflits, curseur)
  moodle/      client typé des services web Moodle
  types/       contrats partagés (DTO, codes d'erreur)
  db/          schémas Prisma (central PostgreSQL, local SQLite) + migrations
infra/moodle/  configuration du Moodle de dev + plugin local_mcauthoring
deploy/        pile de production (Docker, Caddy, scripts)
scripts/       installation (setup.mjs), empaquetage, tests e2e, test Windows Sandbox
docs/          architecture (ADR, diagrammes), déploiement, installation, tests utilisateurs
```

## Questions de recherche

Les deux questions « à chercher » de l'évaluation sont traitées dans [`docs/rapport/questions-recherche.pdf`](docs/rapport/questions-recherche.pdf) :
1. Que se passe-t-il entre l'appui sur une touche (par exemple « A ») et son affichage à l'écran ?
2. Qu'est-ce que formater une mémoire, et que se passe-t-il pendant le formatage ?

## Documentation complémentaire

- [Décisions d'architecture (ADR)](docs/architecture/decisions.pdf)
- [Mettre le serveur en ligne](docs/deploy/serveur-en-ligne.pdf)
- [Installation Windows](docs/install/windows.pdf) · [Plugin Moodle d'édition](docs/install/plugin-moodle.pdf)
- [Spécification de l'interface](docs/design/phase2-ui-spec.pdf) · [Plan de tests utilisateurs](docs/usability/plan-tests-utilisateurs.pdf)

---

Projet académique, ENSPY, Groupe 7 (2026–2027). Les données de test (noms, comptes, cours) sont fictives.
