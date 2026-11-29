import type { Clock } from "#platform/clock.ts";
import { codeRepositoryOf, figmaFileOf } from "@repo/contracts";
import { ok, type Result } from "@repo/result";

import type {
  Recipe,
  RecipeCodeRepository,
  RecipeFigmaFile,
  RecipeProject,
} from "../domain/recipe.ts";

export type RecipeProjectOf = (query: {
  readonly projectId: string;
  readonly userId: string;
}) => Promise<Result<RecipeProject, "not_found">>;

const INVISIBLE_OR_SPACE = /[\p{Cc}\p{Cf}\p{Z}\s]+/gu;

const singleLineOf = (text: string): string => text.replace(INVISIBLE_OR_SPACE, " ").trim();

const figmaFileFrom = (stored: RecipeFigmaFile | null): RecipeFigmaFile | null => {
  const figmaFile = stored === null ? undefined : figmaFileOf(stored.url);
  return figmaFile === undefined || figmaFile.key !== stored?.key ? null : figmaFile;
};

const codeRepositoryFrom = (stored: RecipeCodeRepository | null): RecipeCodeRepository | null =>
  stored === null ? null : (codeRepositoryOf(stored) ?? null);

const recipeProjectFrom = (project: RecipeProject): RecipeProject => ({
  id: project.id,
  name: singleLineOf(project.name),
  figmaFile: figmaFileFrom(project.figmaFile),
  codeRepository: codeRepositoryFrom(project.codeRepository),
});

export const recipeInstructions =
  ({ projectOf, clock }: { readonly projectOf: RecipeProjectOf; readonly clock: Clock }) =>
  async ({
    recipe,
    projectId,
    userId,
  }: {
    readonly recipe: Recipe;
    readonly projectId: string;
    readonly userId: string;
  }): Promise<Result<string, "not_found">> => {
    const project = await projectOf({ projectId, userId });
    if (!project.ok) {
      return project;
    }
    return ok(
      recipe.instructionsFor({ project: recipeProjectFrom(project.value), today: clock() }),
    );
  };
