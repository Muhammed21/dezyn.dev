import { describe, expect, it } from "vitest";

import {
  type App,
  BASE_URL,
  callMcp,
  GRACE,
  obtainAccessToken,
  withIdentityApp,
} from "#testing/authorization-flow.ts";
import { seedProject, seedProjectAsEditor } from "#testing/project-fixtures.ts";
import { HistoryOutput, ProjectOutput, ProjectsOutput } from "@repo/contracts";

const REPOSITORY_URL = "https://github.com/acme/design-system";

type Target = { readonly url: string; readonly path: string; readonly branch: string };

const makeTarget = (overrides: Partial<Target> = {}): Target => ({
  url: REPOSITORY_URL,
  path: "tokens/tokens.json",
  branch: "main",
  ...overrides,
});

const makeCodeRepository = (overrides: Partial<Target> = {}) => {
  const { url, path, branch } = makeTarget(overrides);
  return { url, fullName: url.replace("https://github.com/", ""), path, branch };
};

const MOVED_TARGET = {
  url: "https://github.com/acme/site",
  path: "design/tokens.json",
  branch: "develop",
};

type Member = { readonly accessToken: string; readonly projectId: string };

const setCodeRepositoryByApi = (
  app: App,
  { accessToken, projectId, codeRepository }: Member & { readonly codeRepository: unknown },
) =>
  app.request(`${BASE_URL}/v1/projects/${projectId}/code-repository`, {
    method: "PUT",
    headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
    body: JSON.stringify({ codeRepository }),
  });

const readProjectByApi = async (app: App, { accessToken, projectId }: Member) =>
  ProjectOutput.parse(
    await (
      await app.request(`${BASE_URL}/v1/projects/${projectId}`, {
        headers: { authorization: `Bearer ${accessToken}` },
      })
    ).json(),
  );

const callTool = async (
  app: App,
  { accessToken, name, args }: { accessToken: string; name: string; args: object },
) => {
  const response = await callMcp(app, {
    token: accessToken,
    method: "tools/call",
    params: { name, arguments: args },
  });
  const { result } = await response.json();
  return result;
};

const setCodeRepositoryByMcp = (
  app: App,
  { accessToken, projectId, codeRepository }: Member & { readonly codeRepository: unknown },
) =>
  callTool(app, {
    accessToken,
    name: "set_project_code_repository",
    args: { projectId, codeRepository },
  });

const codeRepositoryChangesOf = async (app: App, { accessToken, projectId }: Member) => {
  const response = await app.request(`${BASE_URL}/v1/projects/${projectId}/history`, {
    headers: { authorization: `Bearer ${accessToken}` },
  });
  const { entries } = HistoryOutput.parse(await response.json());
  return entries
    .filter(({ action }) => action === "project.code_repository_changed")
    .map(({ author, clientId, before, after }) => ({ author, clientId, before, after }));
};

describe("un membre renseigne le dépôt de code du projet par l'API (ADR 0063 §1)", () => {
  it("un propriétaire renseigne la cible, que la lecture et la liste des projets rendent, lien ramené au dépôt", () =>
    withIdentityApp(async (app, db) => {
      const owner = await seedProject(app, db);
      const fresh = await readProjectByApi(app, owner);

      const response = await setCodeRepositoryByApi(app, {
        ...owner,
        codeRepository: makeTarget({ url: "https://www.github.com/acme/design-system.git" }),
      });
      const listed = await app.request(`${BASE_URL}/v1/spaces/${owner.spaceId}/projects`, {
        headers: { authorization: `Bearer ${owner.accessToken}` },
      });

      const codeRepository = makeCodeRepository();
      expect(fresh.codeRepository).toBeNull();
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ codeRepository });
      expect((await readProjectByApi(app, owner)).codeRepository).toEqual(codeRepository);
      expect(ProjectsOutput.parse(await listed.json()).projects).toEqual([
        expect.objectContaining({ codeRepository }),
      ]);
    }));

  it("un éditeur modifie puis retire la cible, et chaque changement entre dans l'historique avec avant et après", () =>
    withIdentityApp(async (app, db) => {
      const editor = await seedProjectAsEditor(app, db);
      await setCodeRepositoryByApi(app, { ...editor, codeRepository: makeTarget() });

      await setCodeRepositoryByApi(app, { ...editor, codeRepository: MOVED_TARGET });
      const moved = await readProjectByApi(app, editor);
      const removal = await setCodeRepositoryByApi(app, { ...editor, codeRepository: null });

      const before = makeCodeRepository();
      const after = makeCodeRepository(MOVED_TARGET);
      const author = expect.objectContaining({ kind: "member", userId: editor.userId });
      expect(moved.codeRepository).toEqual(after);
      expect(await removal.json()).toEqual({ codeRepository: null });
      expect((await readProjectByApi(app, editor)).codeRepository).toBeNull();
      expect(await codeRepositoryChangesOf(app, editor)).toEqual([
        {
          author,
          clientId: null,
          before: { codeRepository: after },
          after: { codeRepository: null },
        },
        {
          author,
          clientId: null,
          before: { codeRepository: before },
          after: { codeRepository: after },
        },
        {
          author,
          clientId: null,
          before: { codeRepository: null },
          after: { codeRepository: before },
        },
      ]);
    }));

  it("renseigner la même cible, à l'écriture du lien près, ne change rien et n'entre pas dans l'historique", () =>
    withIdentityApp(async (app, db) => {
      const owner = await seedProject(app, db);
      await setCodeRepositoryByApi(app, { ...owner, codeRepository: makeTarget() });

      const response = await setCodeRepositoryByApi(app, {
        ...owner,
        codeRepository: makeTarget({ url: `${REPOSITORY_URL}/` }),
      });

      expect(response.status).toBe(200);
      expect(await codeRepositoryChangesOf(app, owner)).toHaveLength(1);
    }));

  it("refuse une cible invalide par une erreur de validation qui nomme chaque champ, sans rien changer", () =>
    withIdentityApp(async (app, db) => {
      const owner = await seedProject(app, db);
      await setCodeRepositoryByApi(app, { ...owner, codeRepository: makeTarget() });

      const invalid = await setCodeRepositoryByApi(app, {
        ...owner,
        codeRepository: {
          url: "https://gitlab.com/acme/design-system",
          path: "../tokens.json",
          branch: " ",
        },
      });
      const partial = await setCodeRepositoryByApi(app, {
        ...owner,
        codeRepository: { url: REPOSITORY_URL },
      });

      expect([invalid.status, partial.status]).toEqual([400, 400]);
      expect(await invalid.json()).toMatchObject({
        errors: [
          expect.objectContaining({ path: "codeRepository.url" }),
          expect.objectContaining({ path: "codeRepository.path" }),
          expect.objectContaining({ path: "codeRepository.branch" }),
        ],
      });
      expect((await readProjectByApi(app, owner)).codeRepository).toEqual(makeCodeRepository());
    }));

  it("un non-membre ne modifie pas la cible et ne la lit pas", () =>
    withIdentityApp(async (app, db) => {
      const owner = await seedProject(app, db);
      await setCodeRepositoryByApi(app, { ...owner, codeRepository: makeTarget() });
      const stranger = await obtainAccessToken(app, { user: GRACE });

      const written = await setCodeRepositoryByApi(app, {
        ...stranger,
        projectId: owner.projectId,
        codeRepository: MOVED_TARGET,
      });
      const read = await app.request(`${BASE_URL}/v1/projects/${owner.projectId}`, {
        headers: { authorization: `Bearer ${stranger.accessToken}` },
      });

      expect([written.status, read.status]).toEqual([404, 404]);
      expect((await readProjectByApi(app, owner)).codeRepository).toEqual(makeCodeRepository());
    }));
});

describe("l'IA renseigne le dépôt de code du projet par set_project_code_repository (ADR 0063 §1)", () => {
  it("renseigne puis retire la cible, que list_projects rend, avec le client dans l'historique", () =>
    withIdentityApp(async (app, db) => {
      const owner = await seedProject(app, db);

      const set = await setCodeRepositoryByMcp(app, { ...owner, codeRepository: makeTarget() });
      const listed = await callTool(app, {
        accessToken: owner.accessToken,
        name: "list_projects",
        args: { spaceId: owner.spaceId },
      });
      const removed = await setCodeRepositoryByMcp(app, { ...owner, codeRepository: null });

      const codeRepository = makeCodeRepository();
      expect(set.isError).toBeUndefined();
      expect(set.structuredContent).toEqual({ codeRepository });
      expect(listed.structuredContent.projects).toEqual([
        expect.objectContaining({ id: owner.projectId, codeRepository }),
      ]);
      expect(removed.structuredContent).toEqual({ codeRepository: null });
      expect(await codeRepositoryChangesOf(app, owner)).toEqual([
        expect.objectContaining({ clientId: owner.clientId, after: { codeRepository: null } }),
        expect.objectContaining({ clientId: owner.clientId, after: { codeRepository } }),
      ]);
    }));

  it.each([
    [
      "un dépôt qui n'est pas sur GitHub",
      makeTarget({ url: "https://gitlab.com/acme/design-system" }),
      /^codeRepository\.url : /,
    ],
    [
      "un chemin qui remonte hors du dépôt",
      makeTarget({ path: "../tokens.json" }),
      /^codeRepository\.path : /,
    ],
    ["une branche vide", makeTarget({ branch: "" }), /^codeRepository\.branch : /],
    ["une entrée sans dépôt de code", undefined, /^codeRepository : /],
    ["un dépôt de code qui n'est pas un objet", REPOSITORY_URL, /^codeRepository : /],
  ])("refuse %s par une erreur de validation, sans rien changer", (_case, codeRepository, text) =>
    withIdentityApp(async (app, db) => {
      const owner = await seedProject(app, db);

      const result = await setCodeRepositoryByMcp(app, { ...owner, codeRepository });

      expect(result).toMatchObject({
        isError: true,
        content: [{ type: "text", text: expect.stringMatching(text) }],
      });
      expect((await readProjectByApi(app, owner)).codeRepository).toBeNull();
    }),
  );

  it("refuse un projet dont l'utilisateur n'est pas membre", () =>
    withIdentityApp(async (app, db) => {
      const owner = await seedProject(app, db);
      const stranger = await obtainAccessToken(app, { user: GRACE });

      const result = await setCodeRepositoryByMcp(app, {
        ...stranger,
        projectId: owner.projectId,
        codeRepository: makeTarget(),
      });

      expect(result).toMatchObject({
        isError: true,
        content: [{ type: "text", text: "Projet introuvable" }],
      });
      expect((await readProjectByApi(app, owner)).codeRepository).toBeNull();
    }));

  it("rejoue la réponse d'un appel relancé avec la même clé d'idempotence, sans rien réécrire", () =>
    withIdentityApp(async (app, db) => {
      const owner = await seedProject(app, db);
      const args = {
        projectId: owner.projectId,
        codeRepository: makeTarget(),
        idempotencyKey: "code-repository-1",
      };
      const first = await callTool(app, { ...owner, name: "set_project_code_repository", args });
      await setCodeRepositoryByMcp(app, { ...owner, codeRepository: null });

      const retried = await callTool(app, { ...owner, name: "set_project_code_repository", args });

      expect(retried.structuredContent).toEqual(first.structuredContent);
      expect((await readProjectByApi(app, owner)).codeRepository).toBeNull();
    }));
});
