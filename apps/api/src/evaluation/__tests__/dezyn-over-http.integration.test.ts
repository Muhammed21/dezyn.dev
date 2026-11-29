import { describe, expect, it } from "vitest";

import { withIdentityApp } from "#testing/authorization-flow.ts";
import { seedProject } from "#testing/project-fixtures.ts";
import { addToken, makeColorToken, PRIMARY_BLUE } from "#testing/token-fixtures.ts";

import { exportedTokensOf, exposeOverHttp, recipePromptOf } from "../dezyn-over-http.ts";

const UNKNOWN_PROJECT_ID = "4f2a9c1e-7b3d-4e8a-9f10-2c5d6e7f8a9b";

describe("l'évaluation branche la vraie IA sur le MCP de dezyn en local", () => {
  it("sert le MCP de dezyn sur un port local, avec le vrai jeton OAuth du membre", () =>
    withIdentityApp(async (app, db) => {
      const { accessToken } = await seedProject(app, db);
      const exposed = await exposeOverHttp(app);
      try {
        const response = await fetch(`${exposed.url}/v1/mcp`, {
          method: "POST",
          headers: {
            authorization: `Bearer ${accessToken}`,
            "content-type": "application/json",
            accept: "application/json, text/event-stream",
          },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "prompts/list", params: {} }),
        });

        expect(await response.json()).toMatchObject({
          result: {
            prompts: expect.arrayContaining([expect.objectContaining({ name: "releve_figma" })]),
          },
        });
      } finally {
        await exposed.close();
      }
    }));

  it("refuse un appel sans jeton, comme le vrai serveur", () =>
    withIdentityApp(async (app) => {
      const exposed = await exposeOverHttp(app);
      try {
        const response = await fetch(`${exposed.url}/v1/mcp`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "prompts/list", params: {} }),
        });

        expect(response.status).toBe(401);
      } finally {
        await exposed.close();
      }
    }));

  it("obtient le texte de la recette pour le projet du scénario", () =>
    withIdentityApp(async (app, db) => {
      const { accessToken, projectId } = await seedProject(app, db);

      const prompt = await recipePromptOf(app, { accessToken, projectId, recipe: "releve_figma" });

      expect(prompt).toContain(`# Relevé Figma du projet « Site vitrine » (${projectId})`);
    }));

  it("signale une recette qu'il n'obtient pas", () =>
    withIdentityApp(async (app, db) => {
      const { accessToken, projectId } = await seedProject(app, db);

      await expect(
        recipePromptOf(app, { accessToken, projectId, recipe: "recette_inconnue" }),
      ).rejects.toThrow("prompts/get recette_inconnue");
    }));

  it("obtient l'export des tokens validés du projet du scénario", () =>
    withIdentityApp(async (app, db) => {
      const member = await seedProject(app, db);
      await addToken(app, { ...member, token: makeColorToken() });

      expect(await exportedTokensOf(app, member)).toEqual({
        couleur: { fond: { primaire: { $type: "color", $value: PRIMARY_BLUE } } },
      });
    }));

  it("rend null quand dezyn refuse l'export", () =>
    withIdentityApp(async (app, db) => {
      const { accessToken } = await seedProject(app, db);

      expect(
        await exportedTokensOf(app, { accessToken, projectId: UNKNOWN_PROJECT_ID }),
      ).toBeNull();
    }));
});
