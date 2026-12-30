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
un **~** et sont en gris : « ~12 min » veut dire « prévu dans 12 minutes ».

## D’où viennent les passages

- **Bus** : les prévisions en temps réel de l’agence (GTFS-Realtime, ouvert,
  sans clé, en HTTPS), lues une fois par minute pour tous vos arrêts à la
  fois. L’agence les reconstruit environ toutes les minutes : une minute est
  aussi l’intervalle le plus court.
- **Métro léger** : le flux temps réel ne contient aucune rame (vérifié en
  décembre 2026). Une station desservie seulement par le métro léger affiche
  l’**horaire prévu** (en gris, avec un **~**), fourni par Transitous.
- **Directions et descriptions des arrêts** : Transitous, un service
  communautaire gratuit, interrogé environ une fois par jour et par arrêt (un
  redémarrage de l’intégration l’interroge à nouveau).
- **Numéros de ligne** : l’agence renumérote ses lignes en interne à chaque
  changement de service. L’intégration relit la liste des lignes une fois par
  jour (quelques octets quand rien n’a changé) pour qu’elles gardent leur
  numéro (« 70 », « 12X »). Le jour d’un changement, un arrêt filtré sur une
  ligne peut rester sans données jusqu’à une heure, jamais un faux « aucun
  passage ».
- **État du métro léger** : les alertes de service de l’agence, lues toutes
  les 2 minutes.

Quand le serveur répond par une erreur, est surchargé (HTTP 429, 5xx) ou ne
répond pas, l’intégration le laisse tranquille une minute, puis 2, 4… jusqu’à
6 heures, ou plus longtemps si le serveur le demande (`Retry-After`, plafonné
à 6 heures). Cette pause survit à un redémarrage de l’intégration. Une lecture
ratée ne change rien aux appareils ; après 3 lectures ratées d’affilée (ou 5
minutes), ils affichent 999 et une ligne vide (arrêts), `Inconnu` (lignes)
et « Pas de données pour l’instant » dans le résumé, et la ligne d’état de
l’intégration dit quand aura lieu le prochain essai, jusqu’à la prochaine
bonne lecture. Les widgets et les actions de scène le disent aussi.

**Les flux peuvent être retirés.** Les droits accordés par l’agence sont
« limités et révocables », et les données peuvent s’arrêter sans préavis. Si un
flux disparaît (HTTP 404 ou 410, une page web ou un document d’erreur servi à
sa place, une redirection en boucle) ou est refusé (HTTP 401 ou 403), les
appareils affichent 999 / `Inconnu` après 3 lectures, jamais les derniers
passages, et la ligne d’état dit que le flux a disparu ou est refusé, avec le
lien vers la page des développeurs. L’intégration le relit ensuite après
5 minutes, 10, 30, puis une fois par heure, jusqu’à son retour. Surveillez
alors les mises à jour de cette intégration.

**Un flux arrêté.** Si le flux temps réel n’est plus mis à jour depuis plus de
10 minutes, ou n’est pas daté, aucun passage n’est affiché et les arrêts
échouent avec un message
(999 après 3 lectures). La nuit, un flux sans aucun trajet est normal : les
arrêts n’affichent aucun passage, sans erreur.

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

- **Prochain passage**, **Passage 2**… : les minutes d’attente. 999 veut dire
  qu’aucun passage n’arrive, ou qu’il n’y a pas de données pour l’instant.
- **Ligne du prochain passage**… : la ligne (« 70 », « Red Line »).
- **Prochains passages** : un résumé, par ex. `70 3 min · 10 11 min`.

**Métro léger :** pour chaque ligne (rouge, bleue), un **état** (`Normal`,
`Perturbé`, `Avis` ou `Inconnu`) et le **message** de l’alerte, en anglais. Les
alertes de l’agence ne portent ni effet ni gravité, et nomment les stations
autant que les lignes (voie unique, station fermée, bus de remplacement). Donc :

- une alerte qui nomme une ligne est un **avis** pour cette ligne ;
- c’est une **perturbation** quand son titre dit que le service est arrêté
  (« suspended », « cancelled », « not running », « no Red Line service »…),
  sauf s’il dit que le service a repris (« resumes », « restored ») ;
- une alerte sur un **ascenseur ou un escalator** est écartée : les rames
  circulent ;
- une alerte qui ne nomme aucune ligne mais parle du métro léger compte pour
  les deux ; celle qui ne nomme ni ligne ni métro léger est ignorée ;
- `Inconnu` : le flux des alertes a plus de 10 minutes (son message le dit),
  une alerte nomme une ligne que les horaires ne connaissent pas encore, ou le
  flux n’a pas été lu depuis un moment.

## Scènes

**Déclencheurs :**

- **Passage imminent** : un passage arrive dans moins de 1, 2, 3, 5, 10 ou 15
  minutes. Exemple : « quand le 70 est à 5 minutes, allumer l’entrée ».
- **État d’une ligne modifié** : une ligne est perturbée, revient à la normale
  ou reçoit un avis. Exemple : « si la ligne rouge est perturbée, m’envoyer un
  message ».

**Actions :**

- **Lire les prochains passages** : par ex. un message chaque matin « Votre 70
  passe dans {{minutes}} minutes ».
- **Lire l’état d’une ligne** : renvoie l’état, le message et
  `normal` (vrai ou faux).

## Dépannage

| Message ou symptôme                                                    | Que faire                                                                                            |
| ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| « indiquez l’adresse de votre maison »                                 | _Paramètres → Maisons_ : placez la maison sur la carte, puis enregistrez à nouveau la configuration. |
| « Gladys n’a pas partagé la position de votre maison »                 | Réinstallez l’intégration en acceptant l’accès à la position, ou tapez des numéros d’arrêt.          |
| Rien dans l’onglet Découverte                                          | Lisez le message de la page de configuration : il dit ce qui manque.                                 |
| « L’arrêt … n’est pas dans la liste des arrêts St. Louis »             | Vérifiez le numéro. Un arrêt tout neuf arrive avec la version suivante de l’intégration.             |
| « St. Louis a mal répondu ces derniers temps : prochain essai dans … » | Rien à faire : l’intégration réessaie seule à ce moment ; les appareils affichent 999 / `Inconnu`.   |
| « Le flux de données ouvertes de St. Louis a disparu »                 | L’agence a retiré ou déplacé le flux : surveillez les mises à jour de cette intégration.             |
| « Le serveur de données ouvertes de St. Louis refuse le flux »         | L’agence a restreint l’accès au flux : surveillez les mises à jour de cette intégration.             |
| « Numéros de ligne … pas encore connus (nouveau service) »             | Un changement de service : rien à faire, c’est réglé d’ici une heure.                                |
| « … n’est plus mis à jour depuis … min »                               | Le flux de l’agence est arrêté : rien à faire, les appareils reviennent avec lui.                    |
| Un arrêt reste à 999                                                   | Aucun passage à venir (la nuit), ou un filtre de lignes qui ne correspond à aucune ligne de l’arrêt. |

## Vie privée, données et licences

- La position de la maison sert seulement à chercher les arrêts proches, dans
  la liste d’arrêts livrée avec l’intégration : elle n’est envoyée nulle part.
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
- Directions, descriptions des arrêts et horaires du métro léger :
  [Transitous](https://transitous.org/sources/), un service communautaire
  gratuit.
- Code de l’intégration : licence Apache 2.0.
