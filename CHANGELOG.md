# Journal des modifications

Toutes les évolutions notables de **Planete Plan** sont consignées ici.
Format inspiré de [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/), versionnage [SemVer](https://semver.org/lang/fr/).

## [Non publié]

## [0.7.3] — 2026-12-10

### Ajouté

- **Reprendre un tracé terminé** : un barriérage, une voie d’accès secours, une zone ou une
  barge se prolonge désormais après coup. Le panneau de l’élément sélectionné propose un
  bouton **« Poursuivre le tracé »** (aussi dans le menu contextuel) : les sommets existants
  deviennent le tracé en cours, chaque clic sur la carte en ajoute à la suite, **Entrée** ou
  **double-clic** l’enregistre, **Échap** l’annule sans rien modifier.
- **Points d’insertion** : sur un tracé sélectionné, un point discret apparaît au milieu de
  chaque segment. Le glisser (ou le cliquer) ajoute un sommet à cet endroit ; sur une voie ou
  un barriérage, celui du dernier segment s’ajoute en queue de tracé.

### Modifié

- Le bouton « Poursuivre le tracé » est mis en avant (pleine largeur, fond accent, icône) :
  c’est l’action principale du panneau dès qu’un tracé est sélectionné.

## [0.7.2] — 2026-12-10

### Corrigé

- **Légende : voies d’accès secours** : elles n’y figurent plus qu’**une seule fois**, quel
  que soit le nombre de tracés sur le plan. Chaque voie ajoutait sa propre ligne ; c’est
  désormais une ligne unique pour le type, comme le barriérage et les autres équipements
  répétés.

### Modifié

- **Écran « Nouveautés »** : l’illustration animée des quatre fonds de carte (introduite en
  0.7.0) est de nouveau affichée pour cette version — elle ne s’affichait qu’en passant
  directement de 0.6.0 à 0.7.0.

## [0.7.1] — 2026-12-10

### Ajouté

- **Noms de commerces au choix** : un réglage (Réglages → Affichage → « Noms de commerces
  (Google) ») retire les noms de magasins et autres points d'intérêt incrustés dans
  l'hybride Google. La carte bascule alors sur l'imagerie nue (`lyrs=s`) et les noms de rues
  reviennent par la couche transparente Esri, si « Noms de rues » est actif.

## [0.7.0] — 2026-12-10

### Ajouté

- **Quatre fonds de carte** : au plan OpenStreetMap et au satellite Esri s'ajoutent
  l'**hybride Google** (imagerie, routes et noms incrustés dans la tuile) et l'**orthophoto
  IGN** (open data Etalab, la référence en France sur un site de tir). Bascule d'un clic dans
  le sélecteur de la carte, fond par défaut réglable dans les préférences.
- **Inscription des cartes par QR (salons)** : l'organisateur ouvre un salon temporaire,
  l'artificier scanne avec sa carte et son `sub` est inscrit sur le plan, sans copier-coller
  de jeton. Salon fermé ou expiré (12 h) : l'inscription est refusée (410).
- **Menu des cartes autorisées** : `GET /api/cards` liste les cartes connues (nom, rôles,
  plans, dernier accès) ; la page 403 propose « M'inscrire avec ma carte » dès qu'un salon
  est ouvert sur le plan.
- **Journal du plan** : ouvertures, inscriptions, ajouts et retraits sont tracés
  (5000 lignes, un an) et exposés par `GET /api/plans/:id/events`.

### Modifié

- Un seul type de fond (`BaseKey`, dans `elements.ts`) au lieu d'une union recopiée à quatre
  endroits : un fond inconnu relu depuis un fichier de plan ou des réglages retombe sur le
  plan OSM au lieu de casser la carte.
- La couche transparente « noms de rues » ne s'active plus que sur une imagerie nue (Esri,
  IGN) : inutile sur le plan OSM, redondante sur l'hybride Google qui porte déjà ses noms.

### Corrigé

- `Cargo.lock` : la version du crate `planfeu` était restée à 0.5.7 depuis le bump 0.6.0.

## [0.6.0] — 2026-12-03

### Ajouté

- **Authentification des plans par carte CarteV** : l'artificier n'a plus besoin d'un lien public
  qui ouvre tout — il s'authentifie avec sa carte CarteV, et le serveur vérifie la signature hors
  ligne (aucun appel à CarteV après la connexion). Un lien de partage ne suffit plus à voir un plan.
- **Deux rôles distincts portés par la signature** : « terrain » (lecture seule + localisation) et
  « bureau » (envoi des plans en temps réel). Une carte terrain ne peut pas publier.
- **Ayants droit par plan** : `POST/DELETE /api/plans/:id/members` inscrit ou retire un `sub` de
  carte. L'appartenance est vérifiée à chaque requête : retirer quelqu'un coupe l'accès
  immédiatement, sans attendre l'expiration de sa session.
- **Mise à jour en temps réel** : la page terrain se rafraîchit d'elle-même quand une nouvelle
  version du plan est publiée (flux SSE authentifié).

### Modifié

- La page terrain redirige vers CarteV quand la carte n'est pas (ou plus) authentifiée, et explique
  clairement quand la carte n'est pas inscrite sur le plan.
- Sans variables `CARTEV_*`, le serveur se comporte comme avant : la bascule se fait plan par plan.

### Sécurité

- Le rôle est porté par l'audience de l'assertion (`aud`), signée par CarteV : impossible de
  publier avec une carte « terrain » en modifiant la requête.
- Une session locale n'autorise que les plans où la personne est inscrite ; créer un plan reste
  réservé au jeton du poste de conception.
- Assertion expirée, signature invalide ou jeton d'échange refusé : aucun cookie posé.

## [0.5.7] — 2026-12-03

### Corrigé

- **Étiquette de distance de sécurité par artifice** : le masquage du libellé « 20 m »
  du rayon s'applique à l'artifice sélectionné (conservé dans le plan), et non plus à
  tous les libellés du poste.

## [0.5.6] — 2026-12-03

### Ajouté

- **Répartition équidistante** : en tracé d'artifices (Tab), choix entre « tous les X m » et « N engins » — les N engins sont répartis à intervalles réguliers sur toute la longueur du tracé, extrémités comprises.
- **Étiquette de distance de sécurité masquable** : dans le panneau d'édition d'un artifice, bouton « Étiquette DS » pour afficher ou masquer le libellé « 20 m » du rayon (s'applique aussi au PDF).

## [0.5.5] — 2026-12-02

### Ajouté

- **Un jeton d’API par poste** : Réglages → Localisation terrain → Jetons d’accès permet de créer, lister et révoquer les jetons du serveur. Un poste perdu se coupe sans gêner les autres.
- **Plusieurs plans exposés en même temps** : chaque plan publié garde son propre QR et sa propre plage d’activation ; fermer l’un n’affecte pas les autres.

### Modifié

- Les jetons sont stockés hachés sur le serveur et ne sont affichés qu’une fois, à leur création. Le dernier jeton actif ne peut pas être révoqué.
- `ADMIN_TOKEN` ne sert plus qu’à amorcer une base vide.

## [0.5.4] — 2026-12-02

### Ajouté

- **Plage d’activation du lien terrain** : début et fin (date et heure) dans le panneau Terrain. En dehors de cette plage, le lien ne répond plus et la page indique les horaires d’ouverture — le plan n’est exposé que le temps du tir.
- **PDF** : la plage d’activation est rappelée sous le QR code.

## [0.5.3] — 2026-12-02

### Ajouté

- **Nouveautés** : illustration animée pour la localisation terrain — un QR code scanné, puis la boussole qui se cale sur le point, en boucle dans l’écran « Nouveautés ».
- **Boussole de terrain** : vibration courte quand on arrive face au point.

## [0.5.2] — 2026-12-02

### Modifié

- **Boussole plus réactive** : le cap du téléphone n’arrive qu’à quelques hertz, la flèche lissait par sauts. Elle interpole désormais à chaque image (87 % du chemin en 50 ms) et vibre brièvement quand on arrive face au point.

## [0.5.1] — 2026-12-02

### Modifié

- **Boussole de la page terrain** : interface reprise de « Localiser » d’Apple — fond noir, flèche blanche épaisse qui reste dans son anneau, point de direction sur l’anneau, distance et guidage (« sur votre gauche », « derrière vous », « vous y êtes ») en bas à gauche.

### Corrigé

- La flèche sortait de son cadran : elle tournait autour de l’origine du dessin au lieu du centre. Rotation désormais centrée, sur le chemin le plus court et rendue à la fréquence de l’écran.

## [0.5.0] — 2026-12-02

### Ajouté

- **Localisation terrain** : un outil « Terrain » dans le rail publie une copie en lecture seule du plan sur un serveur. L’artificier scanne le QR imprimé en deuxième page du PDF, touche un point du plan et une boussole plein écran indique la direction et la distance depuis sa position GPS (iOS et Android).
- **Réglages → Localisation terrain** : URL du serveur et jeton d’API, avec test de connexion.
- **Deux jetons distincts** : le jeton d’API autorise l’envoi des plans depuis l’application ; le jeton du QR (un par plan) ne donne que la lecture du plan publié. Le lien est révocable et les QR déjà imprimés cessent alors de fonctionner.
- **Page terrain** : bouton « Activer la localisation », distance et direction en continu, bouton d’itinéraire vers Plans / Google Maps quand la boussole n’est pas disponible.
- **PDF** : deuxième page « Localisation terrain » avec le QR du plan, le lien et le mode d’emploi de la boussole.

### Modifié

- **Envoi au serveur** : une fois le partage actif, chaque modification du plan met à jour la copie du serveur sans action supplémentaire.

## [0.4.3] — 2026-11-26

### Ajouté

- **Carte** : réglage « Noms de rues » dans les paramètres, activé par défaut ; les noms sont affichés sur le fond satellite.

### Corrigé

- **Noms de rues en mode satellite** : la couche CARTO qui renvoyait « API KEY REQUIRED » est remplacée par la couche Esri des routes et libellés, visible au-dessus de l’imagerie satellite.
- **Fond de carte** : le plan reste visible sans clé API grâce à un fournisseur de tuiles OpenStreetMap compatible avec l’application desktop.

## [0.4.2] — 2026-10-30

### Modifié

- **Plan PDF** : typo de l'entreprise agrandie (nom 9,2 pt, coordonnées 8,2 pt) ; cadre noir du cartouche retiré et bloc entreprise remonté pour exploiter la hauteur.
- **Logo entreprise** : taille doublée (boîte 28 mm, plafonnée à 17,6 mm de haut pour ne pas déborder du filet) et pleine largeur exploitée.
- **Cartouche** : date du tir sur la même ligne que la commune, même taille, en normal (moins gras).
- **Plan** : l'étiquette du rayon de sécurité affiche la valeur seule (« 40 m », sans « DS »), en typographie agrandie (24 px).

## [0.4.1] — 2026-10-29

### Ajouté

- **Nouveaux éléments** : Bouche incendie, Camion pompier, Engin, Personnel JCO et Électricité. Ils n'ont pas de touche par défaut ; leur raccourci se configure dans les réglages.
- **Sous-menus du rail** : « Moyens » (camion pompier, engin) et « Personnel » (agent de surveillance, personnel JCO). Un appui prolongé sur le bouton ouvre le choix des outils du groupe.
- **Couleur personnalisable** pour l'agent de surveillance, le personnel JCO, le son, la régie de tir et la barrière.
- **Tracé réparti** : avec `Tab`, l'artifice, l'extincteur, le son, la barge et la zone perso se posent le long d'un tracé, réparti tous les X m (pas, DS et couleur réglables pour les artifices). `Tab` revient au mode normal.
- **Réglage « Taille des icônes »** (60 % à 200 %) dans les réglages.
- **Réglage « Fond rond des icônes »** dans les réglages, section Interface.

### Modifié

- Les icônes de la carte n'ont plus de fond rond par défaut ; le réglage « Fond rond » les remet dans un cercle blanc.
- **Nouvelles icônes** pour Point d'eau (goutte), Bouche incendie, Extincteur, Accueil secours, Agent de surveillance, Son, Camion pompier, Engin et Électricité. Les icônes tracées sont pleines, pour rester lisibles sur la vue satellite.
- **Régie de tir** : icône de PC portable, écran évidé.
- **Artifice** : icône carré ; l'ancienne icône est archivée dans `src/lib/icons/archive/`.
- **Fond de bateau** renommé **Barge**.
- **Titre par défaut** d'un nouveau plan : « Schéma de mise en oeuvre ».
- **Carte** : zoom jusqu'au niveau 22 ; au-delà de 19, les fonds de carte sont agrandis.
- **Étiquettes** : au survol en 20 px, DS des artifices en 19,33 px, avec la valeur de la distance en noir.
- **Légende PDF** : police de 7,2 à 8,2 pt selon la place disponible, sur 2 à 4 colonnes ; libellés et détails sur plusieurs lignes ; sur une deuxième page « Légende (suite) » si elle ne tient pas ; contour noir autour des icônes claires ; en-tête remonté.
- **Cartouche PDF** : 100 mm de large au lieu de 122 mm ; la légende gagne la place.
- **PDF** : le picto de barrière n'est pas imprimé sur la carte (le tracé reste).

### Corrigé

- Le bouton « Fond rond » était tronqué dans l'en-tête de la légende.
- Le fond de carte disparaissait au-delà du zoom 19.
- La légende PDF ne recouvre plus le pied de page « Coordonnées WGS84 · page ».

## [0.4.0] — 2026-10-27

### Ajouté

- **Raccourci** `⌘N` / `Ctrl+N` pour créer un nouveau plan.
- **Régie de tir** : nouvel élément (raccourci `c`) représenté par un écran d'ordinateur, fusionné en une seule ligne de légende dans le PDF.

### Modifié

- **Plan PDF** : la carte gagne encore 20 mm en hauteur (160 mm). Le cartouche et la légende cèdent cette place.
- **Cartouche PDF** : l'interligne du bloc entreprise est resserré et le filet passe sous le site web (plus de chevauchement).
- La suppression d'un élément ne demande plus de confirmation (le réglage correspondant est retiré).

## [0.3.9] — 2026-10-26

### Ajouté

- Raccourci **Réglages** : `⌘,` (Mac) ou `Ctrl+,` (Windows) ouvre le panneau des réglages.
- **Zone public en icône** : `Tab` alterne entre la zone tracée et l'icône (un clic), et un appui prolongé sur l'outil Zone public ouvre le choix des deux, comme les outils cachés de Photoshop.
- **Voie accès secours** : l'icône de la voie peut être masquée (la pointe de flèche reste visible), et le bouton « Inverser le sens » retourne le tracé (la flèche suit).
- **Format de fichier `.pplan`** : les plans s'enregistrent avec l'extension `.pplan` et une icône de document dédiée (macOS). Les anciens fichiers `.json` restent ouvrables.
- **Raccourcis** `⌘S` / `Ctrl+S` pour enregistrer et `⌘O` / `Ctrl+O` pour ouvrir un plan.
- **Ouverture depuis le Finder / l'Explorateur** : un double-clic sur un fichier `.pplan` ouvre le plan dans l'application, qu'elle soit fermée ou déjà lancée. Si un plan contient des éléments, une confirmation demande avant de remplacer le plan courant.

### Modifié

- **Export PDF plus rapide** : la carte est capturée directement à la résolution imprimée (2000 px) en canvas, sans passer par un PNG intermédiaire. Le fichier produit est inchangé.
- **Légende PDF** : les zones public en icône ne sont plus dupliquées ; une seule ligne les représente, sans surface.

## [0.3.8] — 2026-10-26

### Corrigé

- **Cartouche PDF** : l'adresse du spectacle n'est plus imprimée deux fois quand aucune commune n'est identifiable (par exemple « 12 Rue de la Loge », sans code postal). Elle apparaît une seule fois, en gros sous le titre.

### Modifié

- **Plan PDF** : la carte gagne 10 mm en hauteur (140 mm au lieu de 130). Le cartouche et la zone de légende cèdent cette place en bas de page.

## [0.3.7] — 2026-10-23

### Ajouté

- **Copier / coller / dupliquer** un élément : `⌘C`, `⌘V`, `⌘D` (Ctrl sur Windows) et menu contextuel au clic droit sur la carte — Dupliquer, Copier, Coller, Supprimer ; sur une zone vide, « Coller ici » pose la copie à l'endroit cliqué. La copie est décalée d'environ 8 m pour ne pas se superposer à l'original.

### Modifié

- **Légende PDF** : le barriérage tient sur une seule ligne, avec la **somme** des longueurs à couvrir ; les artifices sont regroupés **par couleur** (une ligne par teinte, avec les DS rencontrées).
- **Cartouche PDF** plus compact (44 mm au lieu de 51, bloc entreprise 19 mm au lieu de 22) : la carte récupère la place gagnée.
- **Adresse** : la commune est extraite aussi bien d'un libellé BAN (« 12 Rue de la Loge, 34000 Montpellier ») que Nominatim, et l'adresse complète est imprimée sous le nom de la commune (jusqu'à deux lignes).
- Les raccourcis d'édition ne se déclenchent plus quand le curseur est dans un champ de saisie (⌘C y copie le texte, pas l'élément).

## [0.3.6] — 2026-10-23

### Ajouté

- Nouvel élément **Bouée** (raccourci `u`, orange) : icône de bouée de sauvetage, point déplaçable, fusionnée en une seule ligne de légende dans le PDF quand elle est posée plusieurs fois.

## [0.3.5] — 2026-10-23

### Corrigé

- La fenêtre « Nouveautés » ne s'affichait pas lors de la **première** mise à jour qui introduit le suivi de version (l'ancienne version ne pouvait pas laisser de trace). Trois cas déclenchent désormais l'annonce : marqueur posé par l'application avant son redémarrage, version différente de celle vue au lancement précédent, ou première version après une mise à jour depuis une release antérieure au suivi (détectée par le plan autosauvegardé). Une installation neuve n'affiche rien.

## [0.3.4] — 2026-10-23

### Ajouté

- **Fenêtre « Nouveautés »** à la première ouverture qui suit une mise à jour : le journal des modifications est embarqué dans le binaire et la section de la version installée s'affiche une seule fois, avec un bouton « J'ai lu ». Un CHANGELOG livré sans section pour la version courante ne bloque rien.
- Les notes publiées dans `latest.json` reprennent désormais le contenu du CHANGELOG : l'encart de mise à jour annonce les vraies nouveautés au lieu d'un simple numéro de version.

## [0.3.3] — 2026-10-23

### Modifié

- Les binaires macOS sont désormais signés en **ad-hoc** (`signingIdentity: "-"`) : le bundle est signé dans son ensemble, ce qui évite les variantes « application endommagée » et rend l'ouverture par clic droit fiable.
- Les notes de release rappellent la procédure de première ouverture sur macOS (clic droit → Ouvrir, ou `xattr -dr com.apple.quarantine`) et sur Windows (SmartScreen), et précisent que les mises à jour suivantes ne redéclenchent pas l'alerte.

## [0.3.2] — 2026-10-23

### Modifié

- En-tête du plan : **titre**, **lieu** et **date** sont maintenant des champs encadrés avec libellé, lisibles en permanence. Avant, les deux premiers étaient transparents et n'apparaissaient qu'au survol, et la date se perdait dans la barre.

## [0.3.1] — 2026-10-22

### Ajouté

- Déplacement d'une **zone entière** en glissant son icône : le contour et les poignées suivent le geste, tous les sommets sont translatés ensemble.
- La **bulle du rayon de sécurité** (« DS 40 m ») reste affichée sur le plan, dans la couleur de l'artifice, au lieu de n'apparaître qu'à la souris.

## [0.3.0] — 2026-10-22

### Ajouté

- Notification discrète quand une mise à jour est disponible : « Installer maintenant » / « Plus tard » (report jusqu'au prochain lancement), avec progression du téléchargement.
- Revérification automatique toutes les 4 h en plus du contrôle au démarrage.
- Couleur personnalisable sur un artifice : le cercle de sécurité, l'icône et la ligne de légende du PDF suivent la teinte choisie.
- Zone public (et zone perso, fond de bateau) : bascule **Zone / Icône** dans le panneau — la zone reste enregistrée, seule son icône s'affiche.
- Nouvel élément **Son** et nouvel élément **Fond de bateau** (zone de fond, dessinée sous les autres).
- Le rayon de sécurité et son trait restent visibles sur le plan, même sans sélection (donc à l'impression).

### Modifié

- L'application s'appelle désormais **Planete Plan** (nom de fenêtre, bundle macOS, installateur Windows, titres des releases).
- Rail : icône de l'application suivie du nom, en Inter Black ; les libellés longs passent sur deux lignes.
- « Voie de sortie » devient **Voie accès secours**.
- Le champ Date du plan est plus lisible (icône de calendrier visible, focus accentué).

### Retiré

- Élément **Échelle**.
- Élément **Accès secours**.

### Corrigé

- Les plans enregistrés contenant un type d'élément disparu sont nettoyés à l'ouverture au lieu de casser l'affichage.

## [0.1.1] — 2026-10-22

### Ajouté

- Mise à jour automatique depuis l'application : vérification au démarrage, téléchargement, installation puis redémarrage (Réglages → Mises à jour).
- Garde-fou de redémarrage : un second redémarrage est refusé pendant 20 s, avec compte à rebours.
- Publication automatisée des binaires et du manifeste de mise à jour dans un dépôt public.

## [0.1.0] — 2026-10-22

### Ajouté

- Édition d'un plan de feu sur carte : artifices avec distance de sécurité réglable à la poignée, barriérages, zones public et personnalisées, points d'eau, extincteurs, échelles, accès et accueil secours, agents de surveillance, marqueurs.
- Outil **voie de sortie** : tracé point par point, extrémité terminée par une flèche orientée.
- Déplacement des éléments et des sommets, annulation/rétablissement (⌘Z), raccourcis clavier personnalisables.
- Enregistrement local (autosave) et fichiers `.json` ouvrables/enregistrables.
- Recherche d'adresse avec suggestions en temps réel (Base Adresse Nationale, repli Nominatim).
- Export PDF A4 paysage sur une page : plan, cartouche « schéma de mise en œuvre », échelle mesurable, légende par type, notes des éléments, logo d'entreprise et QR code de contact (vCard).
- Réglages : échelle d'interface, fond de carte, cercles de sécurité, légende, étiquettes, confirmation de suppression, raccourcis, coordonnées d'entreprise.
