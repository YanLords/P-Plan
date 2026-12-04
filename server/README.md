# Backend « Localisation terrain » (VPS)

Sert la copie du plan consultée sur le téléphone des artificiers et reçoit les plans de l'application
de bureau. Node ≥ 22.5 (utilise `node:sqlite`), **aucune dépendance à installer**.

## Variables d'environnement

| Variable | Rôle |
| --- | --- |
| `ADMIN_TOKEN` | jeton créé au **premier démarrage** sur une base vide ; ensuite les jetons se gèrent depuis l'application |
| `PORT` | port d'écoute (défaut `8080`) |
| `HOST` | interface d'écoute (défaut `0.0.0.0`) |
| `DB_PATH` | fichier SQLite (défaut `./plans.db`) |
| `PUBLIC_URL` | URL publique du site (`https://plans.mondomaine.fr`) ; sinon déduite de la requête |
| `CARTEV_BASE` | URL de CarteV (`https://card.planete-pyro.com`) — active l'authentification par carte |
| `CARTEV_REDIRECT` | URL de retour déclarée dans CarteV (`https://plans.mondomaine.fr/auth/carte/callback`) |
| `CARTEV_TERRAIN_ID` / `CARTEV_TERRAIN_SECRET` | application CarteV « terrain » : lecture seule + localisation |
| `CARTEV_BUREAU_ID` / `CARTEV_BUREAU_SECRET` | application CarteV « bureau » : envoi des plans en temps réel |
| `CARTEV_SESSION_TTL` | durée d'une session locale en secondes (défaut `7200`) |
| `ROOM_TTL_SECONDS` | durée de sécurité d'un salon d'inscription (défaut `43200`, soit 12 h) |

## Démarrage

```bash
ADMIN_TOKEN="$(openssl rand -hex 32)" DB_PATH=/var/lib/planete/plans.db node server/server.mjs
```

Le jeton d'API est généré une fois puis conservé : le même doit être saisi dans
**Réglages → Localisation terrain → Jeton d'API**.

### systemd

```ini
# /etc/systemd/system/planete-plan.service
[Unit]
Description=Planete Plan — plans terrain
After=network.target

[Service]
WorkingDirectory=/opt/planete-plan
# le jeton ne figure pas ici : il est lu depuis un fichier lisible par le seul compte du service
EnvironmentFile=/etc/planete-plan.env
Environment=DB_PATH=/var/lib/planete/plans.db
Environment=PUBLIC_URL=https://plans.mondomaine.fr
Environment=HOST=127.0.0.1
ExecStart=/usr/bin/node server/server.mjs
Restart=always

# durcissement : compte sans privilège, système de fichiers en lecture seule sauf la base
User=planete-plan
Group=planete-plan
NoNewPrivileges=yes
PrivateTmp=yes
PrivateDevices=yes
ProtectSystem=strict
ProtectHome=yes
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectControlGroups=yes
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX
ReadWritePaths=/var/lib/planete

[Install]
WantedBy=multi-user.target
```

Fichier de jeton, hors du dépôt et lisible par le seul service :

```bash
sudo install -d -o root -g planete-plan -m 750 /etc/planete-plan
sudo install -o root -g planete-plan -m 640 /dev/null /etc/planete-plan.env
printf 'ADMIN_TOKEN=%s\n' "$(openssl rand -hex 32)" | sudo tee /etc/planete-plan.env >/dev/null
sudo install -d -o planete-plan -g planete-plan -m 750 /var/lib/planete
```

Le jeton affiché par cette commande est celui à saisir dans
**Réglages → Localisation terrain → Jeton d'API**.

### HTTPS obligatoire

Le GPS et la boussole du navigateur ne fonctionnent **que sur une origine sécurisée** : mettez le
service derrière un reverse proxy TLS (Caddy, nginx, Traefik). Exemple Caddy :

```
plans.mondomaine.fr {
    reverse_proxy 127.0.0.1:8080
}
```

## Jetons d'API : un par poste

Chaque poste (ordinateur du concepteur, portable de secours…) reçoit **son propre jeton**, créé depuis
**Réglages → Localisation terrain → Jetons d'accès**. Un jeton perdu se révoque sans toucher aux
autres, et un poste ne peut pas en révoquer un autre par accident.

- Les jetons sont stockés **hachés** (SHA-256) : la base ne contient aucun secret utilisable.
- Le jeton en clair n'est affiché **qu'une fois**, à sa création.
- Le dernier jeton actif ne peut pas être révoqué (pas de verrouillage dehors) ; il faut en créer un
  autre d'abord.
- `ADMIN_TOKEN` ne sert qu'à amorcer une base vide ; une fois des jetons créés, la variable peut être
  retirée de l'environnement.

## Deux jetons, deux rôles

- **Jeton d'API** (`ADMIN_TOKEN`) : réservé à l'application de conception. Il autorise l'envoi des
  plans et l'ouverture/fermeture du partage. Il ne doit jamais figurer dans un PDF.
- **Jeton de partage** : une valeur aléatoire par plan, générée par le serveur, présente dans le QR
  du PDF. Elle donne uniquement la copie en lecture seule du plan. Connaître le jeton d'un plan ne
  permet pas d'en modifier un autre.

## Authentification par carte CarteV (facultative)

Sans `CARTEV_BASE`, le serveur se comporte comme avant : le lien de partage suffit. Dès que
l'authentification est configurée, **le lien seul ne donne plus accès** — il faut une carte CarteV
inscrite sur le plan.

Deux applications distinctes sont déclarées dans CarteV (**Administration → Applications**) :

| Rôle | Ce qu'il autorise | Effet |
| `terrain` | lecture seule du plan + localisation | ouvre `/p/<share>` sur le téléphone |
| `bureau` | envoi des plans en temps réel | publie sur les plans où la personne est inscrite |

Chaque application a sa propre URL de retour (`…/auth/carte/callback`) et son secret. Le rôle est
porté par l'audience de l'assertion (`aud`), donc impossible à falsifier : une carte « terrain » ne
peut pas publier.

### Inscrire une personne sur un plan

Le `sub` d'une carte est **le jeton de son lien public CarteV** (`https://…/c/<sub>`). L'organisateur
l'inscrit avec le jeton d'API du poste de conception :

```bash
curl -X POST https://plans.mondomaine.fr/api/plans/<plan>/members \
  -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"sub":"<sub>","name":"Alice Martin","role":"terrain"}'
```

Retirer une personne coupe l'accès **immédiatement** (l'appartenance est vérifiée à chaque requête) :

```bash
curl -X DELETE https://plans.mondomaine.fr/api/plans/<plan>/members/<sub> \
  -H "Authorization: Bearer $TOKEN"
```

### Salon d'inscription (enrôlement des cartes)

Plutôt que de saisir des `sub` à la main, l'organisateur ouvre un **salon** depuis l'application
(bouton Terrain → Inscription des cartes). Le salon est un lien temporaire, valable tant qu'il est
ouvert (12 h maximum par sécurité) :

```bash
# ouvrir (ou retrouver) le salon du plan
curl -X POST https://plans.mondomaine.fr/api/plans/<plan>/room -H "Authorization: Bearer $TOKEN"
# { "open": true, "id": "…", "url": "https://plans.mondomaine.fr/r/…", "exp": 1767… }

# suivre les arrivées
curl https://plans.mondomaine.fr/api/plans/<plan>/room -H "Authorization: Bearer $TOKEN"
# { "open": true, …, "arrivals": [{ "sub": "…", "name": "Marie Dupont", "ts": … }] }

# fermer
curl -X DELETE https://plans.mondomaine.fr/api/plans/<plan>/room -H "Authorization: Bearer $TOKEN"
```

L'artificier scanne le QR : il s'authentifie avec sa carte, **son `sub` est inscrit
automatiquement** sur le plan, et il peut ouvrir le plan. Le salon n'accorde aucun autre droit.

Un ajout **manuel en amont** reste possible, avec le lien de carte ou le `sub` seul :

```bash
curl -X POST …/api/plans/<plan>/members -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"sub":"https://card.planete-pyro.com/c/<sub>","name":"Marie Dupont","role":"terrain"}'
```

`GET /api/cards` liste toutes les cartes connues (nom, rôles, plans, dernier accès) — c'est ce
qu'affiche le menu « Cartes » du studio.

### Journal

Chaque inscription, ajout, retrait et ouverture de plan est journalisé (`plan_events`, 5 000
dernières lignes, un an) : `GET /api/plans/:id/events`. Les authentifications elles-mêmes restent
dans CarteV (`/admin/audit` et l'onglet « Connexions » de la personne) : chaque journal appartient à
qui possède l'événement.

### Ce que voit l'artificier

Il ouvre le QR du PDF → le serveur le renvoie vers CarteV → il autorise (une fois) → il arrive sur le
plan. S'il n'est pas inscrit, il voit « votre carte n'est pas inscrite sur ce plan ». La page se
rafraîchit d'elle-même quand une nouvelle version est publiée (flux SSE).

### Révoquer

| Levier | Effet |
| retirer le membre du plan | coupe l'accès en cours, immédiatement |
| retirer l'autorisation dans CarteV (onglet « Connexions ») | la prochaine connexion redemandera l'autorisation |
| révoquer l'application dans CarteV (ou régénérer le jeton d'une carte) | plus aucun échange possible |
| rotation du lien de partage (`/rotate`) | rend l'ancien QR inutilisable |

Une session locale dure 2 h par défaut : une révocation côté CarteV n'interrompt pas une session
déjà ouverte — c'est le retrait du membre qui coupe net.

## API

Toutes les routes `/api/plans/…` exigent `Authorization: Bearer $ADMIN_TOKEN`.

| Route | Effet |
| --- | --- |
| `GET /healthz` | contrôle de disponibilité (sans jeton) |
| `PUT /api/plans/:id` | crée ou met à jour la copie serveur du plan |
| `POST /api/plans/:id/publish` | ouvre le lien terrain (jeton conservé) ; corps facultatif `{"from":<ms>,"to":<ms>}` = plage d'activation |
| `POST /api/plans/:id/unpublish` | ferme le lien terrain |
| `POST /api/plans/:id/rotate` | nouveau jeton : les QR déjà imprimés cessent de fonctionner |
| `GET /api/tokens` | liste des jetons d'API (sans les secrets) |
| `POST /api/tokens` | crée un jeton `{"label":"Bureau Yannick"}` — le secret n'est renvoyé qu'ici |
| `DELETE /api/tokens/:id` | révoque un jeton (refusé pour le dernier actif) |
| `GET /api/public/:share` | plan publié, expurgé des champs internes |
| `GET /p/:share` | page terrain (boussole) |

## Sécurité du serveur

Le service détient les plans de tir : il se traite comme une donnée sensible.

### Ce que fait déjà le logiciel

- **Deux jetons séparés** : le jeton d'API (envoi/publication) n'est jamais dans un PDF ; le jeton de
  partage ne donne que la lecture d'un plan publié et ne permet aucune écriture.
- Comparaison du jeton en temps constant, corps de requête limité à 8 Mo, plan validé avant stockage,
  projection publique expurgée des champs internes (`ref`, notes libres…).
- Aucun accès direct à la base : pas de fichier statique, pas de route d'administration de la base.
- Toute route non listée répond 404 ; les routes d'écriture répondent 401 sans jeton.

### Règles à appliquer sur le VPS

1. **Jamais de HTTP en clair.** Le proxy TLS est le seul point d'entrée ; `HOST=127.0.0.1` et le
   pare-feu fermé sur le port applicatif.
2. **Un jeton long et unique** : 32 octets aléatoires (`openssl rand -hex 32`), jamais réutilisé
   ailleurs, jamais commité, jamais envoyé par courriel ni collé dans un ticket.
3. **Fichier de jeton en `640 root:planete-plan`**, dans `/etc` hors du dépôt (voir plus haut).
4. **Compte système dédié** (`User=planete-plan`) et durcissement systemd ci-dessus.
5. **Pare-feu** : n'ouvrir que 22, 80 et 443.

```bash
sudo ufw default deny incoming
sudo ufw allow 22/tcp && sudo ufw allow 80/tcp && sudo ufw allow 443/tcp
sudo ufw enable
```

6. **Base et sauvegardes** : `/var/lib/planete` en `750 planete-plan:planete-plan`. Sauvegarde à froid,
   qui produit une copie cohérente sans arrêter le service :

```bash
sqlite3 /var/lib/planete/plans.db ".backup '/var/backups/plans-$(date +%F).db'"
```

   Les copies de sauvegarde contiennent les jetons de partage : même confidentialité que la base.
7. **En-têtes et limitation de débit au proxy** (Caddy) :

```
plans.mondomaine.fr {
    encode zstd gzip
    header {
        Strict-Transport-Security "max-age=31536000; includeSubDomains"
        X-Content-Type-Options "nosniff"
        Referrer-Policy "no-referrer"
        X-Frame-Options "DENY"
    }
    # la page terrain n'a besoin de rien d'autre que sa propre origine
    header /p/* Content-Security-Policy "default-src 'self'; img-src 'self' data: https:; style-src 'self' 'unsafe-inline' https://unpkg.com; script-src 'self' 'unsafe-inline' https://unpkg.com; connect-src 'self'; frame-ancestors 'none'"
    rate_limit {
        zone api {
            key {remote_host}
            events 60
            window 1m
        }
    }
    reverse_proxy 127.0.0.1:8080
}
```

8. **Mises à jour** : suivre les versions de Node (le service utilise `node:sqlite`), `apt upgrade`
   régulier, redémarrage du service après mise à jour.
9. **Surveillance** : `curl -fsS https://plans.mondomaine.fr/healthz` depuis un moniteur externe ;
   journal via `journalctl -u planete-plan -f`.

### Révocation et rotation

- **Fermer un plan au public** : Réglages → Terrain → désactiver le partage (effet immédiat, les QR
  déjà imprimés cessent de fonctionner).
- **N'exposer que le jour du tir** : plage d'activation (début et fin) dans le panneau Terrain. Hors
  bornes, `GET /api/public/:share` répond 403 et la page terrain affiche les horaires au lieu du plan.
- **QR perdu ou diffusé** : « Nouveau lien » dans le panneau Terrain — réimprimer le PDF.
- **Jeton d'API compromis** : créer un jeton neuf dans **Réglages → Jetons d'accès**, le saisir sur le
  poste concerné, puis révoquer l'ancien. Aucun redémarrage, les jetons de partage restent valables et
  les QR déjà imprimés continuent de fonctionner.

### À ne pas faire

- Exposer `plans.db` par un serveur web ou un partage réseau.
- Mettre `ADMIN_TOKEN` dans le dépôt, un script partagé ou l'historique du shell.
- Laisser `HOST=0.0.0.0` sur une machine sans pare-feu.
- Réutiliser le jeton de partage d'un plan comme jeton d'API, ou l'inverse.

## Développement local

```bash
ADMIN_TOKEN=dev-local-2026 PORT=8080 DB_PATH=/tmp/plans-dev.db node server/server.mjs
```

Dans l'application : **Réglages → Localisation terrain**, URL `http://127.0.0.1:8080`, jeton
`dev-local-2026`.

### Tester sur un téléphone (réseau local ou tailnet)

Le GPS et la boussole du navigateur exigent une **origine sécurisée** : `localhost` et `127.0.0.1`
en font partie, une IP de réseau local (`http://192.168.x.x`) ou de tailnet (`http://100.64.x.x`) non.
Pour ces adresses, le serveur écoute aussi en HTTPS avec un certificat auto-signé :

```bash
mkdir -p server/certs
openssl req -x509 -newkey rsa:2048 -nodes -days 365 \
  -keyout server/certs/key.pem -out server/certs/cert.pem \
  -subj "/CN=planete-plan" \
  -addext "subjectAltName=DNS:mac-mini,IP:100.64.0.8,IP:192.168.0.24,IP:127.0.0.1"

ADMIN_TOKEN=dev-local-2026 PORT=8080 DB_PATH=/tmp/plans-dev.db \
PUBLIC_URL=https://100.64.0.8:8443 \
TLS_CERT=server/certs/cert.pem TLS_KEY=server/certs/key.pem TLS_PORT=8443 \
node server/server.mjs
```

- `PUBLIC_URL` détermine l'URL qu'auront **le QR du PDF et le panneau Terrain** : elle doit être
  l'adresse HTTPS que le téléphone utilise. L'application peut continuer à envoyer ses plans sur
  `http://127.0.0.1:8080` : seul le lien du QR change.
- L'IP doit figurer dans `subjectAltName` du certificat ; régénérer le certificat si l'adresse change.
- Sur le téléphone, ouvrir `https://100.64.0.8:8443/p/<jeton>` : l'avertissement de certificat
  auto-signé apparaît une fois, l'accepter. La page est alors en contexte sécurisé, la localisation
  fonctionne.
- `server/certs/` est ignoré par Git.

## Vérification

```bash
node --test server/selftest.mjs
```
