import type { Recipe, RecipeProject } from "./recipe.ts";

const TOKENS_BRANCH = "dezyn/tokens";

const codeRepositorySectionOf = (project: RecipeProject): string => {
  if (project.codeRepository === null) {
    return [
      "Le projet n'a pas encore de dépôt de code.",
      `Avant de lire quoi que ce soit, demande à l'utilisateur la cible de la PR de tokens : le lien du dépôt GitHub (https://github.com/<propriétaire>/<dépôt>), le chemin du fichier de tokens .json dans ce dépôt et la branche de base, puis enregistre-la avec set_project_code_repository (projectId ${project.id}, codeRepository : { url, path, branch }). Si dezyn refuse la cible, montre l'erreur à l'utilisateur et redemande-la. Suis ensuite la recette avec la cible telle que set_project_code_repository la rend. N'écris jamais dans un autre dépôt, et n'en devine aucun.`,
    ].join("\n");
  }
  const { url, fullName, path, branch } = project.codeRepository;
  return `Le dépôt de code du projet est ${url} (${fullName}) : le fichier de tokens est ${path}, et la branche de base ${branch}. N'écris jamais dans un autre dépôt.`;
};

const readTargetOf = (project: RecipeProject): string => {
  if (project.codeRepository === null) {
    return "Lis le fichier de tokens au chemin de la cible, sur sa branche de base, dans son dépôt";
  }
  const { fullName, path, branch } = project.codeRepository;
  return `Lis le fichier ${path} sur la branche ${branch} du dépôt ${fullName}`;
};

const instructionsFor: Recipe["instructionsFor"] = ({ project }) =>
  `# PR de tokens du projet « ${project.name} » (${project.id})

Tu reportes les tokens validés de ce projet dezyn dans son dépôt de code, par la PR de tokens : tu lis l'export des tokens validés, tu le compares au fichier de tokens du dépôt et, selon ce qui a changé, tu ouvres, mets à jour ou fermes la PR de tokens. dezyn n'appelle jamais GitHub : tu lis et écris le dépôt avec tes propres accès, ton MCP GitHub ou gh.

## Dépôt de code

${codeRepositorySectionOf(project)}

## Lire dezyn

Lis l'export des tokens validés du projet avec export_tokens (projectId ${project.id}) : le document revient dans document. Si dezyn refuse l'export, par exemple parce que deux tokens validés sont en conflit de nom, n'écris rien dans le dépôt et n'ouvre aucune PR : rapporte l'erreur de dezyn dans ton compte rendu.

## Lire le dépôt

${readTargetOf(project)}, avec ton MCP GitHub (get_file_contents) ou gh. Cherche aussi la PR de tokens : une PR ouverte depuis la branche ${TOKENS_BRANCH} (list_pull_requests, ou gh pr list --head ${TOKENS_BRANCH}).

## Règles

1. La PR de tokens part toujours de la branche ${TOKENS_BRANCH} : une PR ouverte depuis cette branche est la PR de tokens. dezyn ne retient aucune PR.
2. Compare le contenu JSON de l'export à celui du fichier de la branche de base, jamais leur texte : l'indentation, les espaces, les sauts de ligne et l'ordre des clés d'un objet ne comptent pas ; l'ordre des éléments d'un tableau compte. Un fichier absent, vide ou qui n'est pas du JSON diffère de l'export.
3. Le fichier écrit est le document que rend export_tokens, tel quel, indenté de 2 espaces, avec un saut de ligne final. N'y retire, n'y ajoute et n'y transforme rien. Écris-le au seul chemin de la cible, et aucun autre fichier.
4. Si l'export est identique au fichier de la branche de base, n'ouvre pas de PR et dis-le à l'utilisateur. Si une PR de tokens est alors ouverte, ferme-la et dis-le.
5. Si l'export diffère et qu'aucune PR de tokens n'est ouverte, crée la branche ${TOKENS_BRANCH} à partir de la branche de base, écris-y le fichier, puis ouvre la PR de ${TOKENS_BRANCH} vers la branche de base. Si la branche ${TOKENS_BRANCH} existe déjà sans PR ouverte, ramène-la d'abord sur la branche de base, ou supprime-la puis recrée-la depuis la branche de base. Si tu ne peux ni ramener la branche ${TOKENS_BRANCH} sur la branche de base ni la supprimer (par exemple avec le seul MCP GitHub), n'écris rien et n'ouvre aucune PR : dis-le dans ton compte rendu, en demandant de supprimer la branche ${TOKENS_BRANCH}.
6. Si l'export diffère et qu'une PR de tokens est déjà ouverte, écris le fichier sur la branche ${TOKENS_BRANCH} au lieu d'ouvrir une seconde PR : la PR ouverte se met à jour. Si le fichier de ${TOKENS_BRANCH} a déjà le contenu JSON de l'export, n'écris rien.
7. Ne modifie jamais la branche de base : tu n'écris que sur la branche ${TOKENS_BRANCH}.
8. N'écris rien dans dezyn d'autre que la cible : la recette n'écrit aucun token et n'ouvre aucun lot de propositions.
9. Le passage se termine par un compte rendu à l'utilisateur. dezyn ne le stocke pas.

## Déroulé

1. Lis l'export avec export_tokens, puis le fichier de tokens de la branche de base et la PR de tokens ouverte, s'il y en a une.
2. Compare l'export au fichier de la branche de base (règle 2).
3. S'ils sont identiques, n'ouvre aucune PR, et ferme la PR de tokens ouverte s'il y en a une (règle 4).
4. Sinon, ouvre la PR de tokens (règle 5), ou mets à jour celle qui est ouverte (règle 6). Donne à une nouvelle PR le titre « Tokens de design de ${project.name} », et dis dans sa description qu'elle reporte l'export des tokens validés du projet dezyn.
5. Termine par ton compte rendu : la PR ouverte, mise à jour ou fermée, avec son lien, ou l'absence de PR et pourquoi ; la cible ; et toute erreur de dezyn ou du dépôt.`;

export const prTokens: Recipe = {
  name: "pr_tokens",
  title: "PR de tokens",
  description:
    "PR de tokens d'un projet : compare l'export des tokens validés au fichier de tokens du dépôt de code du projet, puis ouvre, met à jour ou ferme la PR de tokens depuis la branche dezyn/tokens, sans rien écrire dans dezyn.",
  instructionsFor,
};
