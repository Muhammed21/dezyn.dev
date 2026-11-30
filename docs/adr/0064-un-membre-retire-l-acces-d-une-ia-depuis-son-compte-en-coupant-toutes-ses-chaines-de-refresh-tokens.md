# 0064 — Un membre retire l'accès d'une IA depuis son compte en coupant toutes ses chaînes de refresh tokens

- Statut : Proposé
- Date : 2026-11-29
- Décideurs : Muhammed Cavus
- Amende : ADR 0060 (§3, une coupure ne vaut que pour les refresh tokens et les jetons d'accès émis jusqu'à elle ; §4, le retrait du consentement coupe toutes les chaînes de l'utilisateur pour ce client, « Déconnecter partout » coupe toutes ses chaînes)

## Contexte et problématique

Depuis l'ADR 0060, l'accès MCP d'une IA vit avec sa chaîne de refresh tokens, plus avec la session web : un agent planifié garde l'accès jusqu'à 180 jours après l'expiration de la session depuis laquelle l'utilisateur l'a autorisé. L'audit de sécurité (constat S, #461) relève qu'un membre n'a aucun moyen, dans dezyn, de couper cet accès une fois cette session expirée : il ne peut plus se déconnecter de la session d'origine, et l'app web n'offre ni liste des IA autorisées ni retrait.

Faits du code, avec better-auth et `@better-auth/oauth-provider` 1.7.7 :

- **Retrait du consentement** : `@better-auth/oauth-provider` expose `/oauth2/delete-consent`, qui supprime la ligne de consentement et rien d'autre (`deleteConsentEndpoint`, `dist/authorize-*.mjs`). Les refresh tokens du client restent. `/oauth2/update-consent` change les scopes d'un consentement sans toucher non plus aux refresh tokens. `/oauth2/get-consents` liste les consentements de l'utilisateur.
- **Ce que vérifient l'appel et le rafraîchissement** : chaque appel MCP vérifie en base qu'un refresh token valide de la chaîne existe, que le consentement du client existe et qu'aucun refresh token de la chaîne n'est coupé (`identity/infrastructure/postgres-active-grants.ts`). Le garde du rafraîchissement refuse sans consentement et sur une chaîne coupée (`guardRefreshGrant`, `identity/infrastructure/better-auth.ts`). Retirer seulement le consentement arrête donc l'accès ; mais une IA réautorisée recrée le consentement, et un ancien refresh token de ce client, s'il n'a pas expiré, redevient utilisable.
- **La chaîne et sa coupure** : une chaîne est identifiée par l'utilisateur, le client et la session d'origine (`identity/infrastructure/postgres-refresh-chains.ts`). `identity_oauth_refresh_token` garde `session_id` sans clé étrangère, et sa colonne `cut_at` enregistre la coupure (migration `0034_refresh_chain_session.sql`). Aujourd'hui, seules deux coupures existent : celle des chaînes d'une session (`cutChainsOfSession`) et celle de toutes les chaînes d'un utilisateur au rejeu hors fenêtre (`cutChainsOfUser`).
- **Fin de session** : le crochet de suppression de session ne coupe que les chaînes d'une session encore valide (`identity/domain/refresh-chain.ts`, `sessionEndCutsChains`) : la disparition d'une session déjà expirée ne coupe rien (ADR 0060 §4).
- **Mot de passe et sessions** : better-auth expose `/change-password`, `/request-password-reset`, `/reset-password`, `/revoke-sessions` et `/revoke-other-sessions`. La configuration n'active que `emailAndPassword: { enabled: true }`, sans envoi d'e-mail, et ne désactive que `/token` (`disabledPaths`). Aucune de ces routes ne coupe les chaînes de refresh tokens : un changement de mot de passe laisserait l'accès MCP intact.
- **Données d'une IA autorisée** : le consentement porte sa date de création (`created_at`, `packages/db/src/schema/oauth.ts`) ; chaque rafraîchissement crée un nouveau refresh token, dont `created_at` date la dernière activité de la chaîne. Le nom du client et ses URI de redirection viennent de l'enregistrement dynamique, ouvert sans authentification (`allowUnauthenticatedClientRegistration: true`, ADR 0018 §5) : n'importe qui peut les choisir.
- **Routes du compte** : `/v1/account` n'accepte que le cookie de session et refuse un jeton `Authorization` (`identity/presentation/account-routes.ts`) ; une écriture par cookie exige l'origine de l'app web (ADR 0044 §2).

Problématique : comment un membre coupe-t-il à tout moment l'accès d'une IA qu'il a autorisée, même quand la session web d'origine a expiré, sans qu'une réautorisation rende vie à un ancien refresh token ?

## Facteurs de décision

- Le membre coupe l'accès d'une IA depuis son compte, quelle que soit la session d'où il l'a autorisée, et la coupure vaut dès l'appel suivant.
- Un refresh token coupé reste mort, même si le membre réautorise ensuite la même IA.
- Un agent planifié n'est pas coupé par une simple déconnexion d'un autre navigateur (ADR 0060).
- Aucune route ne change un consentement ou les sessions sans couper les chaînes qu'il faut.
- Le nom d'une IA vient d'un tiers non authentifié : il ne doit tromper ni l'affichage ni le membre.

## Options envisagées

### Option A — Garder `/oauth2/delete-consent` seul

L'app web appelle la route de `@better-auth/oauth-provider`.

- Avantage : rien à écrire côté API.
- Inconvénient : la route supprime le consentement sans couper les chaînes. Une IA réautorisée recrée le consentement, et un ancien refresh token de ce client redevient valide jusqu'à son expiration.
- **Écartée** pour cette raison.

### Option B — Couper toutes les chaînes à la déconnexion simple

Toute déconnexion coupe toutes les chaînes de l'utilisateur, tous clients confondus.

- Avantage : une seule action coupe tout.
- Inconvénient : se déconnecter d'un navigateur arrête l'agent planifié, ce que l'ADR 0060 cherche justement à éviter.
- **Écartée.**

### Option C — Ne rien faire et attendre l'expiration

L'accès s'arrête de lui-même : 60 jours sans rafraîchissement, 180 jours au plus depuis `authTime`.

- Avantage : rien à changer.
- Inconvénient : un membre qui veut couper une IA, perdue ou compromise, ne le peut pas pendant des semaines.
- **Écartée.**

### Option D — Un retrait par le compte qui coupe les chaînes, et « Déconnecter partout »

- Avantage : le membre coupe une IA, ou tout, à tout moment ; un ancien refresh token reste mort.
- Avantage : la déconnexion simple ne change pas, l'agent planifié tient.
- Inconvénient : deux routes à écrire et plusieurs routes de better-auth à désactiver, sur un chemin d'authentification.
- **Retenue.**

## Décision

### 1. Retirer l'accès d'une IA coupe toutes ses chaînes

Retirer l'accès d'une IA supprime le consentement du client et coupe, dans la même transaction, toutes les chaînes de refresh tokens du couple utilisateur × client, quelle que soit leur session d'origine. Une IA réautorisée repart d'une chaîne neuve ; un ancien refresh token reste mort.

Une coupure ne vaut que pour ce qui a été émis jusqu'à elle :

- un refresh token est coupé si sa chaîne (utilisateur × client × session) porte un `cut_at` postérieur ou égal à sa création ;
- un jeton d'accès est refusé si son `iat` est antérieur ou égal au dernier `cut_at` de ce triplet.

Une IA réautorisée, même depuis la même session web, repart ainsi d'une chaîne vivante, et ni un ancien refresh token ni un ancien jeton d'accès ne revivent. La règle vaut pour toutes les coupures : retrait, « Déconnecter partout », déconnexion et rejeu.

Ce volet amende l'ADR 0060 §3 pour le contrôle de chaque appel.

### 2. Deux routes du compte, et les routes de consentement de better-auth désactivées

- `GET /v1/account/authorized-ais` liste les IA autorisées (§3).
- `DELETE /v1/account/authorized-ais/:clientId` retire l'accès (§1). Elle est idempotente.

Les deux routes n'acceptent que le cookie de session, avec le contrôle d'Origin de l'ADR 0044 §2. `/oauth2/delete-consent` et `/oauth2/update-consent` de better-auth sont désactivés : ils changent un consentement sans couper les chaînes.

### 3. La liste des IA autorisées

Une ligne par client consenti, avec :

- son nom, fourni par l'enregistrement dynamique et donc non fiable : tronqué, rendu comme texte ;
- l'hôte de son URI de redirection ;
- « Autorisée le » : la création du consentement ;
- « Dernière activité » : la création du refresh token le plus récent d'une chaîne non coupée, ou « Aucune activité ».

### 4. « Déconnecter partout » coupe toutes les chaînes

« Déconnecter partout » supprime toutes les sessions web de l'utilisateur, la courante comprise, et coupe toutes ses chaînes, tous clients confondus. Les consentements restent : l'IA se réautorise sans nouvel écran de consentement.

Ce volet et le §1 amendent l'ADR 0060 §4.

### 5. La déconnexion simple ne change pas

Elle ne coupe que les chaînes nées de la session encore valide (ADR 0060 §4).

### 6. Les routes de mot de passe et de sessions sont désactivées

`/change-password`, `/request-password-reset`, `/reset-password`, `/revoke-sessions` et `/revoke-other-sessions` sont désactivés tant que dezyn ne les utilise pas.

Règle future : un changement ou une réinitialisation du mot de passe coupera toutes les chaînes de l'utilisateur et ses autres sessions.

### 7. Une confirmation dans la page

« Retirer l'accès » et « Déconnecter partout » demandent une confirmation dans la page, sans `confirm()` du navigateur.

### 8. Pas d'entrée d'historique

Ces actions portent sur le compte. L'historique appartient au projet (ADR 0025 §1, ADR 0019) et les actions hors projet n'y entrent pas (ADR 0021) : elles n'y laissent pas d'entrée.

## Conséquences

### Positives

- Un membre coupe l'accès d'une IA à tout moment, même quand la session d'origine a expiré.
- Une réautorisation, même depuis la même session web, ne rend vie à aucun ancien refresh token ni jeton d'accès.
- L'agent planifié tient toujours à travers une déconnexion simple (ADR 0060).
- Plus aucune route de better-auth ne change un consentement, un mot de passe ou les sessions sans couper les chaînes.
- Le membre voit quelles IA ont accès à son compte et laquelle sert encore.

### Négatives

- Deux routes et des requêtes propres à dezyn sur les tables de `@better-auth/oauth-provider`, à suivre à chaque montée de version.
- Le changement et la réinitialisation du mot de passe attendent la mise en œuvre de la règle du §6 pour être réactivés.
- « Déconnecter partout » arrête aussi l'agent planifié : il faut réautoriser l'IA.
- La liste affiche un nom choisi par un tiers non authentifié : dezyn ne peut pas garantir qu'il dit vrai.
- « Dernière activité » date le dernier rafraîchissement, pas le dernier appel MCP : une IA qui appelle sans rafraîchir paraît inactive jusqu'à 15 minutes.
- Le contrôle de chaque appel lit en plus le dernier `cut_at` du triplet et le compare à l'`iat` du jeton.

### Risques et mitigations

- **Un nom de client trompeur** (« dezyn », « Support ») : le nom est tronqué et rendu comme texte, jamais comme HTML ; l'hôte de l'URI de redirection est affiché à côté, et le membre retire l'accès s'il ne reconnaît pas l'IA.
- **Le retrait d'un client d'un autre utilisateur** : la route ne supprime que le consentement et les chaînes de l'utilisateur de la session ; un `clientId` inconnu ou qu'il n'a pas consenti ne change rien et reçoit la même réponse, sans dire si ce client existe.
- **Une réautorisation rend vie à un ancien refresh token ou jeton d'accès** : la suppression du consentement et la coupure des chaînes se font dans la même transaction, et la coupure se compare à la date d'émission (§1) ; les tests d'identité couvrent la réautorisation après un retrait, depuis la même session web.
- **Une route de better-auth réactivée par une montée de version** : un test vérifie que chaque route désactivée, `/reset-password/:token` compris, répond comme une route absente.

## Notes d'implémentation

Ordre : cet ADR (#467), puis la liste et le retrait (#468), puis « Déconnecter partout » (#469).

Ce que le code doit savoir :

- Les routes de better-auth se désactivent par `disabledPaths`, à côté de `/token` : `/oauth2/delete-consent`, `/oauth2/update-consent`, `/change-password`, `/request-password-reset`, `/reset-password`, `/revoke-sessions`, `/revoke-other-sessions`. `/reset-password/:token` est une route distincte : si `disabledPaths` ne la couvre pas, elle s'y ajoute.
- Le retrait supprime toutes les lignes de consentement du couple utilisateur × client (`identity_oauth_consent` n'a pas d'unicité sur ce couple) et pose `cut_at` sur tous ses refresh tokens non coupés, dans une seule transaction.
- Une chaîne est identifiée par utilisateur × client × session. Aujourd'hui, `isCut` et le contrôle de `postgres-active-grants.ts` tiennent une chaîne pour coupée dès qu'un de ses refresh tokens porte un `cut_at` : une IA réautorisée depuis la même session web serait refusée. Les deux comparent désormais le `cut_at` le plus récent du triplet à la création du refresh token, et le contrôle de chaque appel à l'`iat` du jeton d'accès (§1).
- « Déconnecter partout » coupe toutes les chaînes par `cutChainsOfUser`, sans compter sur le crochet de fin de session, qui ne coupe que les chaînes d'une session donnée.
- « Dernière activité » lit le `created_at` du refresh token le plus récent du couple utilisateur × client dont la chaîne n'est pas coupée.

Tests d'identité, de même genre que ceux de l'ADR 0060 :

- après un retrait, l'appel MCP suivant et le rafraîchissement sont refusés, y compris pour une chaîne née d'une session déjà expirée ;
- après un retrait puis une réautorisation, l'ancien refresh token reste refusé et la nouvelle chaîne fonctionne ;
- après un retrait puis une réautorisation depuis la même session web, la nouvelle chaîne est acceptée, l'ancien refresh token et l'ancien jeton d'accès sont refusés ;
- un second retrait, ou le retrait d'un client inconnu ou non consenti, répond de même et ne change rien ;
- après « Déconnecter partout », toutes les sessions sont supprimées et toutes les chaînes, de tous les clients, refusées ;
- une déconnexion simple ne coupe pas une chaîne née d'une autre session ;
- chaque route désactivée, `/reset-password/:token` compris, répond comme une route absente.

Les chemins d'authentification relèvent du palier de revue `critical` (`REVIEW.md`, ADR 0007, notes d'implémentation).

## Liens

- [ADR 0060](0060-l-acces-mcp-vit-avec-la-chaine-de-refresh-tokens-separe-de-la-session-web.md) — l'accès MCP vit avec la chaîne de refresh tokens ; §3 et §4 amendés ici.
- [ADR 0018](0018-jetons-d-acces-jwt-lies-a-l-api-session-verifiee-en-base-a-chaque-appel.md) — la rotation, la durée absolue et l'enregistrement dynamique des clients.
- [ADR 0044](0044-l-app-web-appelle-v1-avec-le-cookie-de-session-controle-par-l-origine-et-partage-les-contrats-de-l-api.md) — le cookie de session et le contrôle d'Origin des routes du compte.
- [ADR 0019](0019-l-historique-est-en-ajout-seul-pour-l-app-la-purge-passe-par-un-role-dedie.md) — l'historique et la référence au client OAuth d'une entrée.
- [ADR 0025](0025-l-historique-appartient-au-projet-un-espace-n-en-a-pas.md) — l'historique appartient au projet, les actions hors projet n'y entrent pas.
- [ADR 0007](0007-un-seul-backend-api-et-mcp-streamable-http-oauth.md) — OAuth 2.1 pour le MCP et le palier de revue des chemins d'authentification.
