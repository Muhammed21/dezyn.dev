import { isDeepStrictEqual } from "node:util";

import { describe, expect, it } from "vitest";

import { type App, BASE_URL, callMcp, withIdentityApp } from "#testing/authorization-flow.ts";
import { seedProject } from "#testing/project-fixtures.ts";
import { addToken, makeColorToken, PRIMARY_BLUE } from "#testing/token-fixtures.ts";
import { ProjectsOutput } from "@repo/contracts";

type Member = {
  readonly accessToken: string;
  readonly projectId: string;
  readonly spaceId: string;
};

type Target = { readonly url: string; readonly path: string; readonly branch: string };

const makeTarget = (overrides: Partial<Target> = {}): Target => ({
  url: "https://github.com/acme/design-system",
  path: "tokens/tokens.json",
  branch: "main",
  ...overrides,
});

const callTool = async (
  app: App,
  { accessToken, name, args }: Member & { name: string; args: object },
) => {
  const response = await callMcp(app, {
    token: accessToken,
    method: "tools/call",
    params: { name, arguments: args },
  });
  const { result } = await response.json();
  if (result.isError === true) {
    throw new Error(`${name} : ${JSON.stringify(result.content)}`);
  }
  return result.structuredContent;
};

const recipeTextOf = async (app: App, { accessToken, projectId }: Member): Promise<string> => {
  const response = await callMcp(app, {
    token: accessToken,
    method: "prompts/get",
    params: { name: "pr_tokens", arguments: { projectId } },
  });
  const { result } = await response.json();
  return result.messages[0].content.text;
};

type Decision = "open_or_update" | "no_pull_request";

const playPrTokens = async (
  app: App,
  member: Member & {
    readonly answer: Target;
    readonly repositoryFile: string | null;
  },
): Promise<{ readonly exported: unknown; readonly decision: Decision }> => {
  const { projectId, answer, repositoryFile } = member;
  const recipe = await recipeTextOf(app, member);
  if (recipe.includes("Le projet n'a pas encore de dépôt de code.")) {
    await callTool(app, {
      ...member,
      name: "set_project_code_repository",
      args: { projectId, codeRepository: answer },
    });
  }
  const { document } = await callTool(app, {
    ...member,
    name: "export_tokens",
    args: { projectId },
  });
  const same = repositoryFile !== null && isDeepStrictEqual(JSON.parse(repositoryFile), document);
  return { exported: document, decision: same ? "no_pull_request" : "open_or_update" };
};

const codeRepositoryOf = async (app: App, member: Member) => {
  const { projects } = ProjectsOutput.parse(
    await callTool(app, {
      ...member,
      name: "list_projects",
      args: { spaceId: member.spaceId },
    }),
  );
  return projects.find(({ id }) => id === member.projectId)?.codeRepository;
};

const exportByApi = async (app: App, { accessToken, projectId }: Member) =>
  (
    await app.request(`${BASE_URL}/v1/projects/${projectId}/tokens/export`, {
      headers: { authorization: `Bearer ${accessToken}` },
    })
  ).json();

const batchesOf = async (app: App, { accessToken, projectId }: Member) => {
  const response = await app.request(`${BASE_URL}/v1/projects/${projectId}/proposal-batches`, {
    headers: { authorization: `Bearer ${accessToken}` },
  });
  const { batches } = await response.json();
  return batches;
};

const actionsOf = async (app: App, { accessToken, projectId }: Member) => {
  const response = await app.request(`${BASE_URL}/v1/projects/${projectId}/history`, {
    headers: { authorization: `Bearer ${accessToken}` },
  });
  const { entries } = await response.json();
  return entries.map(({ action }: { action: string }) => action);
};

describe("une PR de tokens jouée par un faux client qui suit la recette (ADR 0063 §2 à §5)", () => {
  it("sans dépôt de code, enregistre la cible donnée par l'utilisateur, qui entre dans l'historique", () =>
    withIdentityApp(async (app, db) => {
      const member = await seedProject(app, db);
      await addToken(app, { ...member, token: makeColorToken() });

      await playPrTokens(app, { ...member, answer: makeTarget(), repositoryFile: null });

      expect(await codeRepositoryOf(app, member)).toEqual({
        url: "https://github.com/acme/design-system",
        fullName: "acme/design-system",
        path: "tokens/tokens.json",
        branch: "main",
      });
      expect(await recipeTextOf(app, member)).toContain(
        "Le dépôt de code du projet est https://github.com/acme/design-system (acme/design-system)",
      );
      expect(await actionsOf(app, member)).toContain("project.code_repository_changed");
      expect(await batchesOf(app, member)).toEqual([]);
    }));

  it("avec un dépôt de code, ne le change pas", () =>
    withIdentityApp(async (app, db) => {
      const member = await seedProject(app, db);
      await callTool(app, {
        ...member,
        name: "set_project_code_repository",
        args: { projectId: member.projectId, codeRepository: makeTarget() },
      });
      const before = await actionsOf(app, member);

      await playPrTokens(app, {
        ...member,
        answer: makeTarget({ branch: "develop" }),
        repositoryFile: null,
      });

      expect(await codeRepositoryOf(app, member)).toMatchObject({ branch: "main" });
      expect(
        (await actionsOf(app, member)).filter(
          (action: string) => action === "project.code_repository_changed",
        ),
      ).toHaveLength(
        before.filter((action: string) => action === "project.code_repository_changed").length,
      );
    }));

  it("lit l'export des tokens validés par export_tokens, sans ouvrir de lot ni écrire de token", () =>
    withIdentityApp(async (app, db) => {
      const member = await seedProject(app, db);
      await addToken(app, { ...member, token: makeColorToken() });

      const { exported } = await playPrTokens(app, {
        ...member,
        answer: makeTarget(),
        repositoryFile: null,
      });

      expect(exported).toEqual({
        couleur: { fond: { primaire: { $type: "color", $value: PRIMARY_BLUE } } },
      });
      expect(exported).toEqual(await exportByApi(app, member));
      expect(await actionsOf(app, member)).toContain("mcp.export_tokens");
      expect(await batchesOf(app, member)).toEqual([]);
    }));

  it("un fichier du dépôt reformaté mais de même contenu JSON que l'export ne demande pas de PR", () =>
    withIdentityApp(async (app, db) => {
      const member = await seedProject(app, db);
      await addToken(app, { ...member, token: makeColorToken() });
      const exported = await exportByApi(app, member);

      const { decision } = await playPrTokens(app, {
        ...member,
        answer: makeTarget(),
        repositoryFile: JSON.stringify(exported),
      });

      expect(decision).toBe("no_pull_request");
    }));
});
