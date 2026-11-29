# 0063 — Une recette fait ouvrir par l'IA du client une PR de l'export des tokens dans le dépôt de code du projet

- Statut : Accepté
- Date : 2026-11-29
- Décideurs : Muhammed Cavus
- Amende : ADR 0059 (§2, une recette qui n'écrit rien dans dezyn n'ouvre pas de lot ; §3, l'évaluation d'une recette qui écrit hors de dezyn vérifie l'état d'un faux serveur, et non la base seule)

## Contexte et problématique

Les tokens validés d'un projet font foi dans dezyn (ADR 0001), mais le code de l'équipe garde sa propre copie, dans un fichier de son dépôt. Quand un éditeur valide des propositions, qu'un membre écrit un token, importe un document ou ajoute un mode, quelqu'un doit reporter ces changements dans le code. #409 demande qu'une PR s'ouvre dans le dépôt de l'équipe à la validation d'un lot ; le tri a noté qu'il faudrait pour cela une intégration GitHub côté plateforme (application GitHub, droits sur le dépôt, format des fichiers de tokens), un nouveau périmètre.

Faits du dépôt :

- dezyn n'appelle l'API d'aucun outil de design ou de code (ADR 0003 §1). L'IA du client écrit un design de la plateforme là où elle décide, avec ses propres accès (ADR 0003 §3). La régression visuelle a déjà écarté un appel de dezyn à GitHub (ADR 0005, option G et §3).
- `export_tokens` et `GET /v1/projects/:id/tokens/export` rendent les tokens validés du projet : un document DTCG imbriqué sans modes, un document Resolver avec modes (ADR 0039 §2 et §3). Un projet dont deux tokens validés sont en conflit de nom ne s'exporte pas (ADR 0039 §5).
- Les tokens validés ne viennent pas que des lots : l'écriture directe d'un membre (ADR 0026 §4), l'import (ADR 0041) et l'ajout d'un mode (ADR 0062) écrivent des tokens validés d'emblée.
- Un lot n'a pas d'état « validé » : ses propositions se valident une à une ou ensemble (ADR 0013).
- dezyn sert des recettes en prompt MCP, que l'IA du client choisit de suivre, à la demande ou planifiées hors de dezyn (ADR 0059 §1 et §7). Chaque passage écrit dans un seul lot (ADR 0059 §2), et l'évaluation vérifie la base (ADR 0059 §3).
- Le fichier Figma d'un projet est enregistré sur le projet (migration 0032) : un propriétaire ou un éditeur le change par l'app, la route HTTP ou l'outil `set_project_figma_file`, sous le droit `project.setFigmaFile`, et chaque changement laisse une entrée `project.figma_file_changed` avec l'état avant et après. Sans fichier Figma, la recette `releve_figma` le demande puis l'enregistre (ADR 0059 §4 et §5).
- dezyn ne garde pas d'objet « relevé » (ADR 0059, option H).

Problématique : comment les tokens validés d'un projet arrivent-ils dans le dépôt de code de l'équipe par une PR, sans que dezyn appelle GitHub ?

## Facteurs de décision

- dezyn n'appelle pas GitHub (ADR 0003 §1, ADR 0005 §3) et n'exécute aucune IA (ADR 0002 §1).
- Le code reçoit tout ce qui fait foi dans dezyn, quelle que soit la façon dont un token est devenu validé.
- Le diff de la PR montre à l'équipe ce qui change.
- Le build de l'équipe reste maître de la transformation des tokens en code.
- Une routine planifiée tourne sans répondre à aucune question.
- Toute l'équipe partage la même cible.
- Une semaine sans changement n'ouvre aucune PR, et deux passages n'ouvrent pas deux PR.

## Options envisagées

### Qui ouvre la PR

#### Option A — Une application GitHub côté dezyn

dezyn s'installe sur le dépôt de l'équipe et ouvre la PR lui-même.

- Avantage : rien à mettre en place côté équipe, une fois l'application installée.
- Inconvénient : dezyn appellerait GitHub et garderait des droits sur le dépôt de l'équipe.
- **Écartée** : contraire aux ADR 0003 §1 et 0005 §3.

#### Option B — L'IA du client suit une recette `pr_tokens`

dezyn sert la recette ; l'IA du client lit l'export par le MCP de dezyn et ouvre la PR avec son MCP GitHub ou `gh`.

- Avantage : conforme aux ADR 0002 et 0003 ; même chemin que le relevé Figma (ADR 0059).
- Inconvénient : dezyn ne contrôle ni l'IA ni ses accès au dépôt.
- **Retenue.**

### Ce qui déclenche la PR

#### Option C — Un webhook sortant à la validation d'un lot

- Inconvénient : un événement sortant de plus côté dezyn ; un lot n'a pas d'état « validé », ses propositions se validant une à une ou ensemble (ADR 0013) ; les écritures validées hors lot ne déclencheraient rien.
- **Écartée** : un autre périmètre.

#### Option D — À la demande, ou planifiée hors de dezyn

- Avantage : comme toute recette (ADR 0059 §7) ; rien de nouveau côté dezyn.
- Inconvénient : la PR n'arrive pas dès la validation.
- **Retenue.**

### Ce que contient la PR

#### Option E — Le lot seul

- Inconvénient : les écritures directes des membres, les imports et les ajouts de mode n'y arrivent jamais ; un lot dont certaines propositions sont rejetées n'a pas de contenu net à reporter.
- **Écartée.**

#### Option F — L'état validé complet du projet, rendu par `export_tokens`

- Avantage : le fichier du dépôt égale ce qui fait foi dans dezyn ; le diff git montre ce qui change.
- Inconvénient : une PR peut mêler des changements venus de plusieurs lots et écritures.
- **Retenue.**

### Le format du fichier

#### Option G — Un export CSS par dezyn

- Inconvénient : dezyn choisirait la transformation à la place du build de l'équipe, et devrait la tenir pour chaque cible.
- **Écartée.**

#### Option H — Le document tel qu'exporté, en un seul fichier

- Avantage : rien de nouveau à exporter ; le build de l'équipe (Style Dictionary, par exemple) transforme le fichier.
- Inconvénient : une équipe qui range ses tokens en plusieurs fichiers adapte son build.
- **Retenue.**

### Où vit la cible

#### Option I — Rien de stocké, la cible dans le prompt de l'agent

- Avantage : rien à stocker dans dezyn.
- Inconvénient : une routine planifiée ne répond à aucune question ; chaque membre et chaque routine redonne la cible, alors que l'équipe en partage une seule.
- **Écartée.**

#### Option J — Sur le projet, sur le modèle du fichier Figma

- Avantage : l'IA la lit avec le projet ; les membres la voient ; son changement entre dans l'historique.
- Inconvénient : une donnée de plus à valider et à exposer en HTTP et en MCP.
- **Retenue.**

## Décision

### 1. Un projet a au plus un dépôt de code

Le dépôt de code d'un projet est la cible de sa PR de tokens : le dépôt, le chemin du fichier de tokens dans ce dépôt et la branche de base. Un projet en a au plus un.

Il suit le modèle du fichier Figma (ADR 0059 §4) :

- Un propriétaire ou un éditeur le renseigne, le modifie ou le retire, depuis les réglages du projet dans l'app, par l'API HTTP, ou par l'outil MCP `set_project_code_repository`, sous un droit dédié `project.setCodeRepository`.
- Une cible valide est :
  - un dépôt GitHub, désigné par `https://github.com/<propriétaire>/<dépôt>` ; les autres hébergeurs sont hors périmètre ;
  - un chemin relatif dans ce dépôt, vers un fichier `.json`, sans segment `..` ;
  - une branche de base non vide.
- Une cible invalide est refusée par une erreur de validation.
- La lecture du projet rend le dépôt de code, en HTTP et en MCP.
- Chaque changement laisse une entrée `project.code_repository_changed` dans l'historique du projet, avec l'état avant et après (ADR 0021 §1).

dezyn n'appelle jamais ce dépôt : il en garde la désignation, que la recette transmet à l'IA.

### 2. La recette `pr_tokens` fait ouvrir la PR par l'IA du client

La recette `pr_tokens` prend le projet en paramètre. Un projet inconnu, ou que l'utilisateur ne voit pas, est refusé. Elle rend ses règles avec le dépôt de code du projet. Sans dépôt de code, elle demande la cible à l'utilisateur, puis l'enregistre par `set_project_code_repository`, comme `releve_figma` le fait du fichier Figma.

L'IA du client lit l'export avec `export_tokens` et ouvre la PR avec son MCP GitHub ou `gh`. dezyn n'appelle jamais GitHub (ADR 0003 §1 ; ADR 0005, option G et §3).

Elle se lance à la demande, ou se planifie hors de dezyn (ADR 0059 §7). dezyn n'émet ni webhook ni événement sortant.

### 3. La PR porte l'état validé complet, tel qu'exporté

Le fichier écrit est le document que rend `export_tokens` (ADR 0039) : DTCG imbriqué pour un projet sans modes, document Resolver pour un projet à modes, en un seul fichier, au chemin de la cible. Il couvre toutes les écritures validées, d'où qu'elles viennent : relecture d'un lot (ADR 0013), écriture directe d'un membre (ADR 0026 §4), import (ADR 0041), ajout d'un mode (ADR 0062). Le diff git montre ce qui change.

dezyn n'exporte pas de CSS : le build de l'équipe transforme le fichier.

### 4. Sans changement, pas de PR ; une PR ouverte se met à jour

- La PR de tokens part toujours de la branche `dezyn/tokens`. Une PR ouverte depuis cette branche est la PR de tokens : dezyn n'a rien à retenir pour la reconnaître.
- La comparaison porte sur le contenu JSON, pas sur le texte : un fichier reformaté par l'équipe n'ouvre pas de PR. La recette écrit le fichier indenté de 2 espaces, avec un saut de ligne final.
- Si l'export est identique au fichier de la branche de base, la recette n'ouvre pas de PR et le dit à l'utilisateur. Si une PR de tokens est alors ouverte, elle la ferme et le dit.
- Si une PR de tokens est déjà ouverte et que l'export diffère de la branche de base, la recette met à jour la branche `dezyn/tokens` au lieu d'ouvrir une seconde PR.
- Le passage se termine par un compte rendu à l'utilisateur.

dezyn ne garde aucune trace de la dernière PR, comme il ne garde pas d'objet « relevé » (ADR 0059, option H). Le passage se lit dans l'historique : l'obtention de la recette pour le projet (ADR 0059 §1) et l'appel à `export_tokens` (ADR 0039 §4) y entrent.

### 5. Une recette qui n'écrit rien dans dezyn n'ouvre pas de lot

`pr_tokens` n'écrit aucun token : elle n'ouvre aucun lot. Enregistrer la cible n'est pas une proposition et n'ouvre pas de lot.

Ce volet précise l'ADR 0059 §2 : la règle « un passage, un lot » vaut pour les recettes qui écrivent dans dezyn.

### 6. L'évaluation vérifie l'état d'un faux GitHub

Les scénarios de `pr_tokens` connectent l'IA à un faux GitHub en mémoire, à côté du MCP de dezyn, et vérifient son état à la fin du passage :

- le fichier de la cible égale l'export ;
- une seule PR de tokens est ouverte ;
- aucune PR n'est ouverte quand rien n'a changé.

Ce volet précise l'ADR 0059 §3 : les vérifications d'une recette qui écrit hors de dezyn portent sur l'état du faux serveur, et non sur la base seule. Elles ne portent toujours pas sur le texte de l'IA ; les autres règles de l'évaluation restent.

### 7. Hors périmètre

- Une PR déclenchée à la validation d'un lot, par webhook ou par un événement sortant.
- Une PR du seul contenu d'un lot.
- Un export dans un autre format que celui de l'ADR 0039, CSS compris.
- Une trace, dans dezyn, des PR ouvertes.

## Conséquences

### Positives

- Les tokens validés arrivent dans le code par une PR que l'équipe relit, sans que dezyn appelle GitHub ni garde d'accès au dépôt (ADR 0002, ADR 0003).
- Le fichier du dépôt égale l'état validé du projet, quelle que soit la façon dont un token est devenu validé.
- Le build de l'équipe reste maître de la transformation des tokens.
- Une routine planifiée trouve la cible sur le projet, et toute l'équipe partage la même.
- Une semaine sans changement n'ouvre aucune PR, et deux passages n'en ouvrent pas deux.
- La recette s'ajoute au registre sans changer le serveur MCP (ADR 0059 §1).

### Négatives

- La PR n'arrive pas dès la validation : il faut la demander ou la planifier.
- La qualité du passage dépend de l'IA du client et de ses accès au dépôt : dezyn sert la recette, il ne vérifie pas qu'elle est suivie.
- dezyn ne sait pas si une PR a été ouverte, mise à jour ou fusionnée.
- Une PR peut mêler les changements de plusieurs lots et écritures ; le diff ne dit pas d'où chacun vient.
- Une équipe qui range ses tokens en plusieurs fichiers, ou qui attend un autre format, adapte son build.
- Un projet dont deux tokens validés sont en conflit de nom ne s'exporte pas (ADR 0039 §5), et n'ouvre donc pas de PR.
- Un faux GitHub de plus à tenir dans l'évaluation, et des scénarios qui coûtent des appels à l'API Anthropic.

### Risques et mitigations

- **L'IA ouvre une PR de plus, ou une PR sans changement** : les scénarios vérifient une seule PR de tokens ouverte, et aucune PR quand rien n'a changé.
- **L'IA écrit autre chose que l'export** (fichier retouché, autre chemin) : les scénarios vérifient que le fichier de la cible égale l'export ; la PR reste relue par l'équipe avant fusion.
- **Un export qui change d'ordre d'un passage à l'autre ferait des PR sans changement réel** : la comparaison porte sur le contenu JSON (§4), où l'ordre des clés ne compte pas ; seul l'ordre des modes est fixé par l'ADR 0039 §3.
- **Un membre change la cible** et le passage suivant écrit ailleurs : le changement entre dans l'historique, avec l'état avant et après.
- **L'accès de l'IA au dépôt tombe dans une routine planifiée** : seule la documentation de la planification en dépend ; l'accès MCP à dezyn tient sans humain jusqu'à 180 jours (ADR 0060).

## Notes d'implémentation

1. Le dépôt de code du projet : migration des colonnes et du droit d'écriture de l'app sur ces seules colonnes (sur le modèle de la migration 0032), droit `project.setCodeRepository` pour le propriétaire et l'éditeur, outil MCP `set_project_code_repository`, route HTTP, entrée `project.code_repository_changed` avec avant et après, lecture du projet en HTTP et en MCP, transmission à la recette, champ dans les réglages du projet de l'app.
2. La recette `pr_tokens` : son fichier au registre, ses tests, le faux GitHub en mémoire et ses scénarios d'évaluation (fichier égal à l'export, une seule PR, aucune PR sans changement), et sa page de documentation. Bloquée par le ticket 1.

## Liens

- [ADR 0001](0001-plateforme-centrale-de-design-plutot-que-pont-figma-code.md) — dezyn fait foi.
- [ADR 0002](0002-ia-du-client-via-mcp-sans-ia-embarquee.md) — aucune IA côté dezyn.
- [ADR 0003](0003-import-export-orchestres-par-les-mcp-du-client.md) — dezyn n'appelle aucune API tierce ; l'IA du client écrit l'export là où elle décide.
- [ADR 0005](0005-regression-visuelle-des-snapshots-envoyes-par-la-ci.md) — la plateforme n'appelle jamais GitHub (option G, §3).
- [ADR 0013](0013-lots-de-propositions-declares-par-l-ia-propositions-remplacees-et-ecritures-identiques.md) — un lot n'a pas d'état « validé ».
- [ADR 0021](0021-seuls-les-appels-mcp-qui-visent-un-espace-ou-un-projet-entrent-dans-l-historique.md) — le changement de la cible et l'export entrent dans l'historique.
- [ADR 0026](0026-suppressions-ecritures-des-membres-variantes-et-decisions-dans-la-relecture-des-propositions.md) — l'écriture directe d'un membre est validée (§4).
- [ADR 0039](0039-l-export-dtcg-imbrique-les-tokens-valides-et-decrit-les-modes-par-un-document-resolver.md) — le document exporté, son ordre, son refus en cas de conflit.
- [ADR 0041](0041-un-membre-importe-un-document-dtcg-ou-resolver-en-tokens-valides-sans-rien-perdre-ni-remplacer.md) — l'import écrit des tokens validés.
- [ADR 0059](0059-les-agents-sont-des-recettes-servies-en-prompt-mcp-le-releve-figma-est-la-premiere.md) — les recettes, le fichier Figma pris pour modèle ; §2 et §3 précisés.
- [ADR 0060](0060-l-acces-mcp-vit-avec-la-chaine-de-refresh-tokens-separe-de-la-session-web.md) — l'accès MCP qui tient sans humain.
- [ADR 0062](0062-un-membre-ajoute-un-mode-a-un-projet-a-modes-en-copiant-les-valeurs-d-un-mode-existant.md) — l'ajout d'un mode écrit des tokens validés.
