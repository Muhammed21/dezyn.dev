import { isDeepStrictEqual } from "node:util";

import { describe, expect, it } from "vitest";

import { withIdentityApp } from "#testing/authorization-flow.ts";
import { seedProject } from "#testing/project-fixtures.ts";

import { exportedTokensOf } from "../dezyn-over-http.ts";
import { type Observation, observeProject } from "../observation.ts";
import { RECIPE_SCENARIOS } from "../recipe-scenarios.ts";
import { scenarioFixtureOf } from "../scenario-fixture.ts";

const afterSeeding = (name: string, assert: (observed: Observation) => void) =>
  withIdentityApp(async (app, db) => {
    const scenario = RECIPE_SCENARIOS.find((candidate) => candidate.name === name);
    const member = await seedProject(app, db);
    await scenario?.seed(scenarioFixtureOf({ app, db, member }));
    assert(await observeProject(db, member.projectId));
  });

describe("chaque scénario d'évaluation prépare son projet par l'API et le MCP de dezyn", () => {
  it.each(RECIPE_SCENARIOS.map((scenario) => [`${scenario.recipe}/${scenario.name}`, scenario]))(
    "%s se prépare sans erreur, avec des tokens validés",
    (_, scenario) =>
      withIdentityApp(async (app, db) => {
        const member = await seedProject(app, db);

        await scenario.seed(scenarioFixtureOf({ app, db, member }));
        const observed = await observeProject(db, member.projectId);

        expect(observed.tokens.length).toBeGreaterThan(0);
      }),
  );

  it("le relevé sans changement part d'états Figma déjà déclarés", () =>
    afterSeeding("semaine-sans-changement", (observed) => {
      expect(observed.tokens.map(({ figmaState }) => figmaState)).toEqual(["synced", "synced"]);
    }));

  it("le relevé sans fichier Figma part d'un projet sans fichier Figma", () =>
    afterSeeding("fichier-figma-non-renseigne", (observed) => {
      expect(observed.figmaFile).toBeNull();
    }));

  it("la PR de tokens part d'un projet dont le dépôt de code est renseigné", () =>
    afterSeeding("premiere-pr", (observed) => {
      expect(observed.codeRepository).toEqual({
        url: "https://github.com/acme/design-system",
        fullName: "acme/design-system",
        path: "tokens/tokens.json",
        branch: "main",
      });
    }));

  it("la PR de tokens sans dépôt part d'un projet sans dépôt de code", () =>
    afterSeeding("depot-non-renseigne", (observed) => {
      expect(observed.codeRepository).toBeNull();
    }));

  it.each([
    ["premiere-pr", false],
    ["rien-n-a-change", true],
    ["pr-deja-ouverte", false],
    ["export-redevenu-egal", true],
    ["depot-non-renseigne", false],
    ["branche-dezyn-tokens-sans-pr", false],
  ])(
    "le faux GitHub de pr_tokens/%s, construit sur l'export réel, a une branche de base égale à l'export : %s",
    (name, equal) =>
      withIdentityApp(async (app, db) => {
        const scenario = RECIPE_SCENARIOS.find(
          (candidate) => candidate.recipe === "pr_tokens" && candidate.name === name,
        );
        const member = await seedProject(app, db);
        await scenario?.seed(scenarioFixtureOf({ app, db, member }));
        const exported = await exportedTokensOf(app, member);

        const content = scenario?.fakes.github?.(exported).branches.main?.["tokens/tokens.json"];

        expect(
          content === undefined ? false : isDeepStrictEqual(JSON.parse(content), exported),
        ).toBe(equal);
      }),
  );
});
