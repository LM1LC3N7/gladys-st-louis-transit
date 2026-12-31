# St. Louis Transit

Les **prochains passages des bus** en temps réel, les **horaires du métro
léger** et l’**état de ses deux lignes** (rouge et bleue) près de chez vous à
Saint-Louis (Missouri et rive de l’Illinois), dans Gladys.

Intégration non officielle : elle n’est ni affiliée à la Bi-State Development
Agency, ni approuvée par elle. Elle ne porte aucun logo de l’agence et aucun
nom affiché ne porte sa marque : les conditions des données n’autorisent
aucune marque de l’agence, ni de variante qui prête à confusion, en
association avec les données. « St. Louis » dans le nom des appareils désigne
la ville.

**Données : Bi-State Development Agency**
([page des développeurs](https://www.metrostlouis.org/developer-resources/)),
fournies « en l’état ». MetroLink et MetroBus sont ou peuvent être des marques
de la Bi-State Development Agency ; elles ne sont citées ici que pour dire
d’où viennent les données.

Elle a été testée sur les flux réels de l’agence, jamais dans une vraie
maison : dites-nous sur le forum Gladys comment elle se comporte chez vous.

## Démarrer en 3 étapes

Aucune connaissance technique n’est nécessaire, et aucun compte : il n’y a
**rien à créer, aucune clé**.

1. **Vérifiez l’adresse de votre maison dans Gladys** : _Paramètres →
   Maisons_. La maison doit avoir une position sur la carte. L’intégration
   s’en sert pour trouver les arrêts près de chez vous. La position reste dans
   votre Gladys.
2. **Installez l’intégration** depuis le catalogue des intégrations, et
   acceptez l’accès à la position de la maison. Ouvrez sa page de
   configuration et cliquez sur **Enregistrer**, sans rien remplir.
3. Ouvrez l’onglet **Découverte** de l’intégration. Les 3 arrêts les plus
   proches de chez vous y sont proposés, avec leur nom et la direction de
   leurs lignes, par ex. « St. Louis – Central West End Transit Center (42 →
   …) », ainsi que l’appareil **St. Louis – Métro léger**. Cliquez sur
   **Ajouter** sur chacun de ceux que vous voulez.

C’est tout. Vous avez maintenant les **prochains passages** à chaque arrêt et
l’état du métro léger.

Le message en haut de la page de configuration dit quoi faire ensuite. Par
exemple : « Prêt : 3 arrêts et les lignes à ajouter. Ouvrez l’onglet
Découverte… ». Une fois les appareils ajoutés, il se termine par la source
des données.

Le nom des appareils commence par **St. Louis –** : ils sont faciles à
retrouver dans la liste des appareils de Gladys. Vous pouvez les renommer
librement dans Gladys.

### Afficher les passages sur le tableau de bord

1. Ouvrez le tableau de bord, puis cliquez sur **Modifier**.
2. Ajoutez un widget et choisissez **Passages St. Louis**.
3. Choisissez l’arrêt, puis enregistrez.

Le widget **État du métro léger** s’ajoute de la même façon.

Les passages suivis en temps réel sont en vert. Les horaires prévus portent
un **~** et sont en gris : « ~12 min » veut dire « prévu dans
12 minutes ». Quand il manque quelque chose à la liste, la carte le dit sous les
passages.

## D’où viennent les passages

- **Bus** : les prévisions en temps réel de l’agence (GTFS-Realtime, ouvert,
  sans clé, en HTTPS), lues une fois par minute pour tous vos arrêts à la
  fois. L’agence les reconstruit environ toutes les minutes : une minute est
  aussi l’intervalle le plus court.
- **Bus pas encore partis** : le flux temps réel ne contient que les bus qui ont
  déjà quitté leur premier arrêt. Les autres viennent des **horaires** de l’arrêt
  (en gris, avec un **~**), lus chez Transitous toutes les demi-heures. Un bus
  n’apparaît qu’une fois : dès qu’il est suivi, sa prévision remplace l’heure
  prévue. Un bus qui part en retard de son premier arrêt quitte la liste
  30 secondes après son heure prévue, et y revient quand il roule et qu’il est
  suivi : entre les deux, la source ne dit pas qu’il est en retard. Un trajet
  annulé par l’agence est retiré de la liste, et un bus qui
  termine son trajet à votre arrêt n’est pas affiché : personne n’y monte.
- **Si les horaires ne répondent pas**, les bus suivis restent affichés, avec
  « (liste incomplète) » dans le résumé. Si aucun bus suivi n’arrive non plus,
  l’arrêt échoue avec un message, jamais un faux « aucun passage ».
- **Métro léger** : le flux temps réel ne contient aucune rame (vérifié en
  décembre 2026). Une station desservie seulement par le métro léger affiche
  l’**horaire prévu** (en gris, avec un **~**), fourni par
  Transitous. Si l’agence ajoute les rames à son flux, une nouvelle version de
  l’intégration les lira.
- **Directions et descriptions des arrêts** : les mêmes horaires. Transitous est
  un service communautaire gratuit : il n’est interrogé que pour vos arrêts,
  ceux qui sont proposés et ceux que vous cherchez.
- **Numéros de ligne** : l’agence renumérote ses lignes en interne à chaque
  changement de service. L’intégration relit la liste des lignes une fois par
  jour (quelques octets quand rien n’a changé) pour qu’elles gardent leur
  numéro (« 70 », « 12X »). Le jour d’un changement, une ligne peut
  s’afficher « ? » et un arrêt filtré sur une ligne peut afficher 999 avec
  « Pas de données pour l’instant », en général moins d’une heure (plus si
  l’agence publie sa nouvelle liste en retard), jamais un faux « aucun
  passage ».
- **État du métro léger** : les alertes de service de l’agence, lues toutes
  les 2 minutes.

Quand le serveur répond par une erreur, est surchargé (HTTP 429, 5xx) ou ne
répond pas, l’intégration le laisse tranquille une minute, puis 2, 4… jusqu’à 6
heures, ou plus longtemps si le serveur le demande (`Retry-After`, plafonné à 6
heures). Cette pause survit à un redémarrage de l’intégration. Une lecture ratée
ne change rien aux appareils ; après environ 3 minutes (3 lectures ratées de
suite au moins), ils affichent 999 et une ligne vide (arrêts), `Inconnu`
(lignes) et « Pas de données pour l’instant » dans le résumé, et la ligne d’état
de l’intégration dit quand aura lieu le prochain essai, jusqu’à la prochaine
bonne lecture. Une ligne perturbée ou rétablie entre-temps lance ses scènes à
cette lecture. Au-delà de 5 minutes, le déclencheur de passage n’annonce pas en
retard les seuils franchis entre-temps. Les widgets et les actions de scène le
disent aussi.

**Les flux peuvent être retirés.** Les droits accordés par l’agence sont «
limités et révocables », et les données peuvent s’arrêter sans préavis. Si un
flux disparaît (HTTP 404 ou 410, une page web ou un document d’erreur servi à sa
place, une redirection en boucle) ou est refusé (HTTP 401 ou 403), les appareils
affichent 999 / `Inconnu` après environ 3 minutes, jamais les derniers passages,
et la ligne d’état dit que le flux a disparu ou est refusé, avec le lien vers la
page des développeurs. L’intégration le relit ensuite après 5 minutes, 10, 30,
puis une fois par heure, jusqu’à son retour. Surveillez alors les mises à jour
de cette intégration.

**Un flux arrêté.** Si le flux temps réel n’est plus mis à jour depuis plus de 10
minutes, ou n’est pas daté, aucun passage n’est affiché et les arrêts échouent
avec un message (999 après environ 3 minutes) : les horaires seuls ne diraient
pas que les bus sont en retard ou annulés. La nuit, un flux sans aucun trajet est
normal : les arrêts affichent les premiers passages du matin, en horaire prévu.

## Surveiller d’autres arrêts (travail, école…)

Pour un arrêt loin de chez vous :

1. En bas de la page de configuration, cliquez sur **Chercher un arrêt**.
   Tapez une rue, une station ou le numéro de l’arrêt, par ex. « Civic
   Center » ou « Grand Magnolia ».
2. La réponse liste les arrêts avec leur numéro et la direction de leurs
   lignes, par ex. `4088 — Grand at Magnolia SB (70 → …)`.
3. Copiez le numéro (`4088`) dans **Arrêts**, enregistrez, puis ajoutez
   l’arrêt dans l’onglet **Découverte**.

Chaque quai d’un pôle de bus a son propre numéro : Civic Center Transit Center
est `249`, `7653`, `7852`, `14496` et `15707`, chacun avec ses lignes. Une
station de métro léger a aussi le sien (`10622` pour Civic Center Station).

### Pour aller plus loin

Le champ **Arrêts** accepte plusieurs numéros séparés par des virgules, un
filtre de lignes après `@` et un nom après `:`.

| Saisie                   | Signification                                |
| ------------------------ | -------------------------------------------- |
| `4088`                   | toutes les lignes qui passent à l’arrêt 4088 |
| `4088@70`                | la ligne 70 seulement                        |
| `14496@10\|30`           | les lignes 10 et 30                          |
| `4088@70:Bus du travail` | la ligne 70, affichée « Bus du travail »     |
| `10622`                  | Civic Center Station (métro léger)           |

Les lignes sont nommées par leur numéro, comme sur les panneaux : `70`, `12X`.
Les lignes de métro léger sont `Red Line` et `Blue Line`.

## Ce que contient chaque appareil

**Arrêt :**

- **Prochain passage**, **Passage 2**… : les minutes d’attente, en temps
  réel ou selon l’horaire (un nombre ne peut pas porter le « ~ » : le résumé le
  porte). 999 veut dire qu’il n’y a aucun passage dans les 16 prochaines heures,
  ou pas de données pour l’instant : le résumé dit lequel.
- **Ligne du prochain passage**… : la ligne (« 70 », « Red Line »), « ? »
  quand son numéro n’est pas encore connu.
- **Prochains passages** : un résumé, par ex. `70 3 min · 10 ~11 min`, où
  « ~ » marque une heure prévue.

**Métro léger :** pour chaque ligne (rouge, bleue), un **état** (`Normal`,
`Perturbé`, `Avis` ou `Inconnu`) et le **message** de l’alerte, en anglais. Les
alertes de l’agence ne portent ni effet ni gravité, et nomment les stations
autant que les lignes (voie unique, station fermée, bus de remplacement). Donc :

- une alerte qui nomme une ligne est un **avis** pour cette ligne, avec son
  texte ;
- c’est une **perturbation** seulement quand son titre (sa description, quand le
  titre ne dit rien ou parle d’un ascenseur) dit clairement que les rames ne circulent pas en ce
  moment : « Red Line service suspended », « trains not running », « no
  service »… ;
- dans le doute, elle reste un **avis** : autre chose est suspendu (travaux, voie
  unique, contrôles, le WiFi ou un autre service), une seule rame est annulée, seul l’horaire habituel est
  suspendu, c’est pour ce week-end ou à une heure donnée, ou le service a repris ;
- « tonight » et « this evening » (ce soir) sont lus avec l’heure de Saint-Louis :
  un avis jusqu’à 18 h, une perturbation de 18 h à 3 h (« not operating
  tonight », « will not operate tonight ») ;
- quand le texte ne nomme qu’une ligne, l’autre reçoit au plus un avis ;
- une alerte sur un **ascenseur ou un escalator** est écartée, sauf si elle nomme
  les rames, le service ou une ligne, quoi qu’elle en dise, ou parle d’un retard,
  d’une voie unique, d’un arrêt sauté, d’une station ou d’un quai fermé : c’est
  alors un avis aussi, même si seul l’ascenseur est finalement concerné ;
- une alerte qui ne nomme aucune ligne compte pour les deux quand elle parle du
  métro léger, des rames ou d’une de ses stations ; les autres sont ignorées ;
- `Inconnu` : le flux des alertes a plus de 10 minutes (son message le dit),
  une alerte nomme une ligne que les horaires ne connaissent pas encore, ou le
  flux n’a pas été lu depuis un moment.

## Scènes

**Déclencheurs :**

- **Passage imminent** : un passage arrive dans moins de 1, 2, 3, 5, 10 ou
  15 minutes. Exemple : « quand le 70 est à 5 minutes, allumer l’entrée ».
  - **Passages pris en compte** : « Suivis en direct seulement », le réglage de
    départ, ne lance la scène que pour un bus suivi. « Aussi les passages prévus,
    non suivis » compte aussi les heures marquées **~** : la scène peut alors
    partir pour un bus qui passera bien plus tard. Un bus déjà vu en direct ne
    compte plus que par son heure suivie.
  - **Une station de métro léger ne lance jamais cette scène avec le réglage de
    départ** : elle n’a que des horaires. Choisissez pour elle « Aussi les passages
    prévus, non suivis ».
  - Une course ne lance qu’une fois la scène pour un même nombre de minutes, même
    si son heure oscille, ou si elle est d’abord prévue puis suivie (redémarrer
    l’intégration ou changer sa configuration l’oublie). Si Gladys refuse
    l’événement, il est renvoyé une seule fois, à la lecture suivante, s’il est
    encore vrai : pas pour un bus parti, de nouveau plus loin, ou déjà passé sous
    un nombre de minutes plus petit.
  - Un bus déjà parti ne lance jamais la scène, même si l’intégration ne l’a pas lu
    entre-temps (un bus à 6 minutes, puis parti à la lecture suivante).
  - **Ligne** : écrivez-la exactement comme sur le tableau, majuscules comprises
    (`70`, `12X`, `Red Line`). « red line » ou « 12x » ne lance jamais la scène.
  - Près du premier arrêt d’une ligne, un bus n’est souvent suivi que déjà en
    dessous du nombre de minutes choisi : la scène part alors à ce moment, si le
    bus était dans la liste avant, en horaire prévu, plus loin.
  - La scène reçoit l’arrêt, la ligne, les minutes, **Suivi en direct** (oui/non)
    et **Suivi ou prévu** (en toutes lettres).
- **État d’une ligne modifié** : une ligne est perturbée, revient à la normale
  ou reçoit un avis. Exemple : « si la ligne rouge est perturbée, m’envoyer un
  message ».

**Actions :**

- **Lire les prochains passages** : par ex. un message chaque matin « Votre 70
  passe dans {{minutes}} minutes ({{timing}}) ». Elle donne aussi le premier
  passage quand il est seulement prévu : **Suivi en direct** et **Suivi ou prévu**
  le disent, **Suivant suivi en direct** le dit pour le suivant. L’action échoue, plutôt que de répondre
  « 0 passage », quand la ligne demandée peut manquer à une liste incomplète.
- **Lire l’état d’une ligne** : renvoie l’état, le message et
  `normal` (vrai ou faux).

## Dépannage

| Message ou symptôme                                                          | Que faire                                                                                                                                                                                          |
| ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| « indiquez l’adresse de votre maison »                                       | _Paramètres → Maisons_ : placez la maison sur la carte, puis enregistrez à nouveau la configuration.                                                                                               |
| « Gladys n’a pas partagé la position de votre maison »                       | Réinstallez l’intégration en acceptant l’accès à la position, ou tapez des numéros d’arrêt.                                                                                                        |
| Rien dans l’onglet Découverte                                                | Lisez le message de la page de configuration : il dit ce qui manque.                                                                                                                               |
| « L’arrêt … n’est pas dans la liste des arrêts St. Louis »                   | Vérifiez le numéro. Un arrêt tout neuf arrive avec la version suivante de l’intégration.                                                                                                           |
| « St. Louis a mal répondu ces derniers temps : prochain essai dans … »       | Rien à faire : l’intégration réessaie seule à ce moment ; les appareils affichent 999 / `Inconnu`.                                                                                                 |
| « Le flux de données ouvertes de St. Louis a disparu »                       | L’agence a retiré ou déplacé le flux : surveillez les mises à jour de cette intégration.                                                                                                           |
| « Le serveur de données ouvertes de St. Louis refuse le flux »               | L’agence a restreint l’accès au flux : surveillez les mises à jour de cette intégration.                                                                                                           |
| « Numéros de ligne … pas encore connus (nouveau service) »                   | Un changement de service : rien à faire, c’est réglé en général en moins d’une heure.                                                                                                              |
| « … n’est plus mis à jour depuis … min »                                     | Le flux de l’agence est arrêté : rien à faire, les appareils reviennent avec lui.                                                                                                                  |
| « (liste incomplète) », « Le service d’horaires (Transitous) ne répond pas » | Rien à faire : les bus suivis restent affichés. Les horaires sont redemandés après 5 minutes, puis de moins en moins souvent tant que la panne dure (6 heures au plus), même après un redémarrage. |
| Un arrêt reste à 999                                                         | Aucun passage dans les 16 prochaines heures, ou un filtre de lignes qui ne correspond à aucune ligne de l’arrêt.                                                                                   |
| La scène « Passage imminent » ne part pas                                    | Le bus n’était pas suivi en direct (**~**), ou c’est une station de métro léger : voyez **Passages pris en compte**. Ou la **Ligne** n’est pas écrite comme sur le tableau (`12X`, pas `12x`).     |

## Vie privée, données et licences

- La position de la maison sert seulement à chercher les arrêts proches, dans
  la liste d’arrêts livrée avec l’intégration : elle n’est envoyée nulle part.
- Transitous reçoit le numéro des arrêts sur lesquels il est interrogé (les
  vôtres, ceux qui sont proposés et les résultats d’une recherche), rien d’autre.
- Données : le GTFS statique (la liste des arrêts, mise à jour à chaque version,
  et la liste des lignes, relue une fois par jour), le temps réel et les alertes
  de service, publiés par la Bi-State Development Agency sur sa
  [page des développeurs](https://www.metrostlouis.org/developer-resources/),
  qui accorde des droits « non exclusifs, limités et révocables » d’utiliser,
  de reproduire et de redistribuer les données, fournies « en l’état » ;
  l’agence en reste titulaire.
- MetroLink et MetroBus sont ou peuvent être des marques de la Bi-State
  Development Agency ; cette intégration est non officielle, ni affiliée à
  l’agence, ni approuvée par elle.
- Directions, descriptions des arrêts et horaires :
  [Transitous](https://transitous.org/sources/), un service communautaire
  gratuit.
- Code de l’intégration : licence Apache 2.0.
