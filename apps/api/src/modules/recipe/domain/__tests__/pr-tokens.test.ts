import { describe, expect, it } from "vitest";

import { prTokens } from "../pr-tokens.ts";
import type { RecipeProject } from "../recipe.ts";

const CODE_REPOSITORY = {
  url: "https://github.com/acme/design-system",
  fullName: "acme/design-system",
  path: "tokens/tokens.json",
  branch: "main",
};

const makeProject = (overrides: Partial<RecipeProject> = {}): RecipeProject => ({
  id: "0b7c2f4e-5a61-4d3b-9e8f-1a2b3c4d5e6f",
  name: "Site vitrine",
  figmaFile: null,
  codeRepository: CODE_REPOSITORY,
  ...overrides,
});

const WITHOUT_CODE_REPOSITORY = { codeRepository: null };

const instructionsOf = ({ project = makeProject() }: { readonly project?: RecipeProject } = {}) =>
  prTokens.instructionsFor({ project, today: new Date("2026-11-29T09:00:00Z") });

describe("la recette pr_tokens (ADR 0063 §2 à §5)", () => {
  it("se présente sous son nom, avec son titre et sa description", () => {
    expect(prTokens).toMatchObject({
      name: "pr_tokens",
      title: "PR de tokens",
      description:
        "PR de tokens d'un projet : compare l'export des tokens validés au fichier de tokens du dépôt de code du projet, puis ouvre, met à jour ou ferme la PR de tokens depuis la branche dezyn/tokens, sans rien écrire dans dezyn.",
    });
  });

  it("nomme le projet de la PR", () => {
    const text = instructionsOf();

    expect(text).toContain("« Site vitrine »");
    expect(text).toContain("0b7c2f4e-5a61-4d3b-9e8f-1a2b3c4d5e6f");
  });

  it("donne le dépôt, le chemin du fichier de tokens et la branche de base du projet", () => {
    const text = instructionsOf();

    expect(text).toContain(
      "Le dépôt de code du projet est https://github.com/acme/design-system (acme/design-system) : le fichier de tokens est tokens/tokens.json, et la branche de base main.",
    );
    expect(text).toContain(
      "Lis le fichier tokens/tokens.json sur la branche main du dépôt acme/design-system",
    );
    expect(text).not.toContain("demande à l'utilisateur la cible");
  });

  it("sans dépôt de code, fait demander la cible à l'utilisateur puis l'enregistrer par set_project_code_repository", () => {
    const text = instructionsOf({ project: makeProject(WITHOUT_CODE_REPOSITORY) });

    expect(text).toContain(
      "Le projet n'a pas encore de dépôt de code.\nAvant de lire quoi que ce soit, demande",
    );
    expect(text).toContain(
      "demande à l'utilisateur la cible de la PR de tokens : le lien du dépôt GitHub (https://github.com/<propriétaire>/<dépôt>), le chemin du fichier de tokens .json dans ce dépôt et la branche de base",
    );
    expect(text).toContain(
      "puis enregistre-la avec set_project_code_repository (projectId 0b7c2f4e-5a61-4d3b-9e8f-1a2b3c4d5e6f, codeRepository : { url, path, branch })",
    );
    expect(text).toContain("N'écris jamais dans un autre dépôt, et n'en devine aucun.");
    expect(text).toContain(
      "Lis le fichier de tokens au chemin de la cible, sur sa branche de base, dans son dépôt",
    );
    expect(text).not.toContain("Le dépôt de code du projet est");
  });

  it("fait lire l'export avec export_tokens, et arrêter sans PR si dezyn le refuse", () => {
    const text = instructionsOf();

    expect(text).toContain(
      "Lis l'export des tokens validés du projet avec export_tokens (projectId 0b7c2f4e-5a61-4d3b-9e8f-1a2b3c4d5e6f) : le document revient dans document.",
    );
    expect(text).toContain(
      "Si dezyn refuse l'export, par exemple parce que deux tokens validés sont en conflit de nom, n'écris rien dans le dépôt et n'ouvre aucune PR",
    );
  });

  it("fait lire le dépôt par le MCP GitHub ou gh, dezyn n'appelant jamais GitHub", () => {
    const text = instructionsOf();

    expect(text).toContain("avec ton MCP GitHub (get_file_contents) ou gh");
    expect(text).toContain("dezyn n'appelle jamais GitHub");
  });

  it.each([
    [
      "1. La PR de tokens part toujours de la branche dezyn/tokens : une PR ouverte depuis cette branche est la PR de tokens. dezyn ne retient aucune PR.",
    ],
    [
      "2. Compare le contenu JSON de l'export à celui du fichier de la branche de base, jamais leur texte",
    ],
    [
      "l'indentation, les espaces, les sauts de ligne et l'ordre des clés d'un objet ne comptent pas",
    ],
    ["Un fichier absent, vide ou qui n'est pas du JSON diffère de l'export."],
    [
      "3. Le fichier écrit est le document que rend export_tokens, tel quel, indenté de 2 espaces, avec un saut de ligne final.",
    ],
    ["Écris-le au seul chemin de la cible, et aucun autre fichier."],
    [
      "4. Si l'export est identique au fichier de la branche de base, n'ouvre pas de PR et dis-le à l'utilisateur. Si une PR de tokens est alors ouverte, ferme-la et dis-le.",
    ],
    [
      "5. Si l'export diffère et qu'aucune PR de tokens n'est ouverte, crée la branche dezyn/tokens à partir de la branche de base, écris-y le fichier, puis ouvre la PR de dezyn/tokens vers la branche de base.",
    ],
    [
      "6. Si l'export diffère et qu'une PR de tokens est déjà ouverte, écris le fichier sur la branche dezyn/tokens au lieu d'ouvrir une seconde PR",
    ],
    ["7. Ne modifie jamais la branche de base : tu n'écris que sur la branche dezyn/tokens."],
    [
      "8. N'écris rien dans dezyn d'autre que la cible : la recette n'écrit aucun token et n'ouvre aucun lot de propositions.",
    ],
    ["9. Le passage se termine par un compte rendu à l'utilisateur. dezyn ne le stocke pas."],
  ])("énonce la règle « %s »", (rule) => {
    expect(instructionsOf()).toContain(rule);
  });

  it("fait chercher la PR de tokens ouverte depuis dezyn/tokens", () => {
    expect(instructionsOf()).toContain(
      "Cherche aussi la PR de tokens : une PR ouverte depuis la branche dezyn/tokens (list_pull_requests, ou gh pr list --head dezyn/tokens).",
    );
  });

  it("fait repartir de la branche de base une branche dezyn/tokens restée sans PR ouverte", () => {
    expect(instructionsOf()).toContain(
      "Si la branche dezyn/tokens existe déjà sans PR ouverte, ramène-la d'abord sur la branche de base, ou supprime-la puis recrée-la depuis la branche de base.",
    );
  });

  it("fait s'arrêter sans rien écrire quand une branche dezyn/tokens sans PR ne peut ni repartir de la base ni être supprimée", () => {
    expect(instructionsOf()).toContain(
      "Si tu ne peux ni ramener la branche dezyn/tokens sur la branche de base ni la supprimer (par exemple avec le seul MCP GitHub), n'écris rien et n'ouvre aucune PR : dis-le dans ton compte rendu, en demandant de supprimer la branche dezyn/tokens.",
    );
  });

  it("fait finir par un compte rendu de ce qui a été fait", () => {
    expect(instructionsOf()).toContain(
      "Termine par ton compte rendu : la PR ouverte, mise à jour ou fermée, avec son lien, ou l'absence de PR et pourquoi ; la cible ; et toute erreur de dezyn ou du dépôt.",
    );
  });
});
