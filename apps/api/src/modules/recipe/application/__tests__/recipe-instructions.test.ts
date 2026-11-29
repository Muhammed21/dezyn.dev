import { describe, expect, it } from "vitest";

import { err, ok } from "@repo/result";

import type { Recipe, RecipeProject } from "../../domain/recipe.ts";
import { recipeInstructions } from "../recipe-instructions.ts";

const PROJECT_ID = "0b7c2f4e-5a61-4d3b-9e8f-1a2b3c4d5e6f";

const CODE_REPOSITORY = {
  url: "https://github.com/acme/design-system",
  fullName: "acme/design-system",
  path: "tokens/tokens.json",
  branch: "main",
};

const makeProject = (overrides: Partial<RecipeProject> = {}): RecipeProject => ({
  id: PROJECT_ID,
  name: "Site vitrine",
  figmaFile: null,
  codeRepository: null,
  ...overrides,
});

const targetRecipe: Recipe = {
  name: "cible",
  title: "Cible",
  description: "Rend la cible du projet.",
  instructionsFor: ({ project }) => JSON.stringify(project.codeRepository),
};

const instructionsFor = (project: RecipeProject | undefined) =>
  recipeInstructions({
    projectOf: () => Promise.resolve(project === undefined ? err("not_found") : ok(project)),
    clock: () => new Date("2026-11-29T09:00:00Z"),
  })({ recipe: targetRecipe, projectId: PROJECT_ID, userId: "ada" });

describe("une recette reçoit le dépôt de code du projet (ADR 0063 §1)", () => {
  it("rend ses règles avec le dépôt de code du projet", async () => {
    expect(await instructionsFor(makeProject({ codeRepository: CODE_REPOSITORY }))).toEqual(
      ok(JSON.stringify(CODE_REPOSITORY)),
    );
  });

  it("dit à la recette qu'un projet n'a pas de dépôt de code", async () => {
    expect(await instructionsFor(makeProject({ codeRepository: null }))).toEqual(ok("null"));
  });

  it("refuse un projet que l'utilisateur ne voit pas", async () => {
    expect(await instructionsFor(undefined)).toEqual(err("not_found"));
  });
});
