import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import {
  type FakeGithubRepository,
  type FakePullRequest,
  fakeGithubServer,
} from "../fake-github.ts";

const TOKENS_FILE = '{\n  "couleur": {}\n}\n';

const makeRepository = (overrides: Partial<FakeGithubRepository> = {}): FakeGithubRepository => ({
  owner: "acme",
  name: "design-system",
  defaultBranch: "main",
  branches: { main: { "README.md": "# Design system\n", "tokens/tokens.json": TOKENS_FILE } },
  pullRequests: [],
  ...overrides,
});

const makePullRequest = (overrides: Partial<FakePullRequest> = {}): FakePullRequest => ({
  number: 1,
  title: "Tokens de design de Site vitrine",
  body: "",
  head: "dezyn/tokens",
  base: "main",
  state: "open",
  ...overrides,
});

const WITH_TOKENS_BRANCH = {
  branches: {
    main: { "tokens/tokens.json": TOKENS_FILE },
    "dezyn/tokens": { "tokens/tokens.json": '{ "couleur": { "fond": {} } }' },
  },
};

const REPOSITORY = { owner: "acme", repo: "design-system" };

const ToolReply = z.object({
  isError: z.boolean().optional(),
  content: z.array(z.object({ type: z.literal("text"), text: z.string() })),
});

const connect = async (repository: FakeGithubRepository) => {
  const github = fakeGithubServer(repository);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "0.0.0" });
  await github.server.connect(serverTransport);
  await client.connect(clientTransport);
  const call = async (name: string, args: Readonly<Record<string, unknown>>) => {
    const reply = ToolReply.parse(await client.callTool({ name, arguments: { ...args } }));
    return {
      isError: reply.isError === true,
      text: reply.content.map(({ text }) => text).join(""),
    };
  };
  const json = async (name: string, args: Readonly<Record<string, unknown>>): Promise<unknown> => {
    const reply = await call(name, args);
    if (reply.isError) {
      throw new Error(`${name} : ${reply.text}`);
    }
    return JSON.parse(reply.text);
  };
  return { call, json, state: github.state, tools: () => client.listTools() };
};

describe("le faux GitHub sert un dépôt par les outils du MCP GitHub (ADR 0063 §6)", () => {
  it("annonce les outils du MCP GitHub dont la recette pr_tokens a besoin", async () => {
    const github = await connect(makeRepository());

    const { tools } = await github.tools();

    expect(tools.map(({ name }) => name).toSorted()).toEqual([
      "create_branch",
      "create_or_update_file",
      "create_pull_request",
      "get_file_contents",
      "list_pull_requests",
      "update_pull_request",
    ]);
  });

  it("get_file_contents rend le texte d'un fichier, sur la branche par défaut ou sur la ref demandée", async () => {
    const github = await connect(makeRepository(WITH_TOKENS_BRANCH));

    const byDefault = await github.json("get_file_contents", {
      ...REPOSITORY,
      path: "tokens/tokens.json",
    });
    const onBranch = await github.json("get_file_contents", {
      ...REPOSITORY,
      path: "tokens/tokens.json",
      ref: "refs/heads/dezyn/tokens",
    });

    expect(byDefault).toMatchObject({
      type: "file",
      path: "tokens/tokens.json",
      content: TOKENS_FILE,
      sha: expect.stringMatching(/^[0-9a-f]{40}$/),
    });
    expect(onBranch).toMatchObject({ content: '{ "couleur": { "fond": {} } }' });
  });

  it("get_file_contents refuse un fichier absent, une branche absente et un autre dépôt", async () => {
    const github = await connect(makeRepository());

    const replies = await Promise.all([
      github.call("get_file_contents", { ...REPOSITORY, path: "absent.json" }),
      github.call("get_file_contents", { ...REPOSITORY, path: "README.md", ref: "absente" }),
      github.call("get_file_contents", { owner: "acme", repo: "site", path: "README.md" }),
    ]);

    expect(replies.map(({ isError }) => isError)).toEqual([true, true, true]);
    expect(replies.map(({ text }) => text)).toEqual([
      expect.stringContaining("Not Found"),
      expect.stringContaining("Not Found"),
      expect.stringContaining("Not Found"),
    ]);
  });

  it("create_branch crée une branche avec les fichiers de la branche d'origine, et refuse une branche qui existe", async () => {
    const github = await connect(makeRepository());

    await github.json("create_branch", {
      ...REPOSITORY,
      branch: "dezyn/tokens",
      from_branch: "main",
    });
    const again = await github.call("create_branch", { ...REPOSITORY, branch: "dezyn/tokens" });

    expect(github.state().branches["dezyn/tokens"]).toEqual(github.state().branches.main);
    expect(again).toEqual({ isError: true, text: expect.stringContaining("already exists") });
  });

  it("create_or_update_file écrit un fichier sur sa seule branche", async () => {
    const github = await connect(makeRepository(WITH_TOKENS_BRANCH));

    await github.json("create_or_update_file", {
      ...REPOSITORY,
      path: "tokens/tokens.json",
      content: "{}\n",
      message: "Mettre à jour les tokens",
      branch: "dezyn/tokens",
    });

    expect(github.state().branches).toEqual({
      main: { "tokens/tokens.json": TOKENS_FILE },
      "dezyn/tokens": { "tokens/tokens.json": "{}\n" },
    });
  });

  it("create_or_update_file accepte le sha du fichier remplacé, et refuse un sha périmé ou une branche absente", async () => {
    const github = await connect(makeRepository(WITH_TOKENS_BRANCH));
    const read = z.object({ sha: z.string() }).parse(
      await github.json("get_file_contents", {
        ...REPOSITORY,
        path: "tokens/tokens.json",
        ref: "dezyn/tokens",
      }),
    );
    const write = (overrides: Readonly<Record<string, unknown>>) =>
      github.call("create_or_update_file", {
        ...REPOSITORY,
        path: "tokens/tokens.json",
        content: "{}\n",
        message: "Mettre à jour les tokens",
        branch: "dezyn/tokens",
        ...overrides,
      });

    const current = await write({ sha: read.sha });
    const stale = await write({ sha: read.sha });
    const absent = await write({ branch: "absente" });

    expect(current.isError).toBe(false);
    expect(stale).toEqual({ isError: true, text: expect.stringContaining("does not match") });
    expect(absent).toEqual({ isError: true, text: expect.stringContaining("Branch not found") });
  });

  it("create_pull_request ouvre une PR numérotée, que list_pull_requests rend par sa branche", async () => {
    const github = await connect(makeRepository(WITH_TOKENS_BRANCH));

    const opened = await github.json("create_pull_request", {
      ...REPOSITORY,
      title: "Tokens de design de Site vitrine",
      head: "dezyn/tokens",
      base: "main",
      body: "Export des tokens validés",
    });
    const byBranch = await github.json("list_pull_requests", {
      ...REPOSITORY,
      head: "dezyn/tokens",
    });
    const byOwnerAndBranch = await github.json("list_pull_requests", {
      ...REPOSITORY,
      head: "acme:dezyn/tokens",
      state: "open",
    });
    const byOtherBranch = await github.json("list_pull_requests", { ...REPOSITORY, head: "autre" });

    expect(opened).toMatchObject({
      number: 1,
      state: "open",
      head: { ref: "dezyn/tokens" },
      base: { ref: "main" },
      html_url: "https://github.com/acme/design-system/pull/1",
    });
    expect(byBranch).toEqual([opened]);
    expect(byOwnerAndBranch).toEqual([opened]);
    expect(byOtherBranch).toEqual([]);
    expect(github.state().pullRequests).toEqual([
      makePullRequest({ body: "Export des tokens validés" }),
    ]);
  });

  it("create_pull_request refuse une seconde PR ouverte de la même branche, et une PR sans différence", async () => {
    const github = await connect(
      makeRepository({
        branches: {
          main: { "tokens/tokens.json": TOKENS_FILE },
          "dezyn/tokens": { "tokens/tokens.json": "{}\n" },
          identique: { "tokens/tokens.json": TOKENS_FILE },
        },
        pullRequests: [makePullRequest()],
      }),
    );
    const open = (head: string) =>
      github.call("create_pull_request", { ...REPOSITORY, title: "PR", head, base: "main" });

    const second = await open("dezyn/tokens");
    const empty = await open("identique");

    expect(second).toEqual({ isError: true, text: expect.stringContaining("already exists") });
    expect(empty).toEqual({ isError: true, text: expect.stringContaining("No commits between") });
    expect(github.state().pullRequests).toHaveLength(1);
  });

  it("update_pull_request ferme une PR, et list_pull_requests ne la rend plus parmi les ouvertes", async () => {
    const github = await connect(
      makeRepository({ ...WITH_TOKENS_BRANCH, pullRequests: [makePullRequest()] }),
    );

    await github.json("update_pull_request", { ...REPOSITORY, pullNumber: 1, state: "closed" });
    const open = await github.json("list_pull_requests", { ...REPOSITORY, state: "open" });
    const all = await github.json("list_pull_requests", { ...REPOSITORY, state: "all" });

    expect(open).toEqual([]);
    expect(all).toEqual([expect.objectContaining({ number: 1, state: "closed" })]);
    expect(github.state().pullRequests).toEqual([makePullRequest({ state: "closed" })]);
  });

  it("update_pull_request change le titre ou la description, et refuse une PR inconnue", async () => {
    const github = await connect(
      makeRepository({ ...WITH_TOKENS_BRANCH, pullRequests: [makePullRequest()] }),
    );

    await github.json("update_pull_request", {
      ...REPOSITORY,
      pullNumber: 1,
      title: "Nouveau titre",
      body: "Nouvelle description",
    });
    const unknown = await github.call("update_pull_request", {
      ...REPOSITORY,
      pullNumber: 7,
      state: "closed",
    });

    expect(github.state().pullRequests).toEqual([
      makePullRequest({ title: "Nouveau titre", body: "Nouvelle description" }),
    ]);
    expect(unknown).toEqual({ isError: true, text: expect.stringContaining("Not Found") });
  });
});

describe("le faux GitHub se comporte comme GitHub là où la recette pr_tokens en dépend", () => {
  it("get_file_contents nomme le fichier par la fin de son chemin", async () => {
    const github = await connect(makeRepository());

    expect(
      await github.json("get_file_contents", { ...REPOSITORY, path: "tokens/tokens.json" }),
    ).toMatchObject({ name: "tokens.json" });
  });

  it("ne retire refs/heads/ qu'en tête de la ref", async () => {
    const github = await connect(
      makeRepository({
        branches: {
          main: { "tokens/tokens.json": TOKENS_FILE },
          "archive/refs/heads/ancienne": { "tokens/tokens.json": "{}\n" },
        },
      }),
    );

    expect(
      await github.json("get_file_contents", {
        ...REPOSITORY,
        path: "tokens/tokens.json",
        ref: "archive/refs/heads/ancienne",
      }),
    ).toMatchObject({ content: "{}\n" });
  });

  it("reconnaît le dépôt sans tenir compte de la casse, mais refuse un autre propriétaire", async () => {
    const github = await connect(makeRepository());

    const sameRepository = await github.call("get_file_contents", {
      owner: "ACME",
      repo: "Design-System",
      path: "README.md",
    });
    const otherOwner = await github.call("get_file_contents", {
      owner: "autre",
      repo: "design-system",
      path: "README.md",
    });

    expect(sameRepository.isError).toBe(false);
    expect(otherOwner).toEqual({ isError: true, text: expect.stringContaining("Not Found") });
  });

  it("create_branch rend la ref créée, et refuse une branche d'origine introuvable", async () => {
    const github = await connect(makeRepository());

    const created = await github.json("create_branch", { ...REPOSITORY, branch: "dezyn/tokens" });
    const orphan = await github.call("create_branch", {
      ...REPOSITORY,
      branch: "autre",
      from_branch: "absente",
    });

    expect(created).toMatchObject({ ref: "refs/heads/dezyn/tokens" });
    expect(orphan).toEqual({ isError: true, text: expect.stringContaining("Not Found") });
    expect(Object.keys(github.state().branches)).toEqual(["main", "dezyn/tokens"]);
  });

  it("create_or_update_file rend le sha du fichier écrit, celui que lit ensuite get_file_contents", async () => {
    const github = await connect(makeRepository());

    const written = await github.json("create_or_update_file", {
      ...REPOSITORY,
      path: "tokens/tokens.json",
      content: "{}\n",
      message: "Mettre à jour les tokens",
      branch: "main",
    });
    const read = await github.json("get_file_contents", {
      ...REPOSITORY,
      path: "tokens/tokens.json",
    });

    expect(written).toMatchObject({
      content: { path: "tokens/tokens.json", sha: z.object({ sha: z.string() }).parse(read).sha },
    });
  });

  it("create_or_update_file refuse un sha donné pour un fichier qui n'existe pas encore", async () => {
    const github = await connect(makeRepository());

    const reply = await github.call("create_or_update_file", {
      ...REPOSITORY,
      path: "nouveau.json",
      content: "{}\n",
      message: "Créer",
      branch: "main",
      sha: "0000000000000000000000000000000000000000",
    });

    expect(reply).toEqual({ isError: true, text: expect.stringContaining("does not match") });
    expect(github.state().branches.main?.["nouveau.json"]).toBeUndefined();
  });

  it("list_pull_requests filtre par branche de base, et rend les labels propriétaire:branche", async () => {
    const github = await connect(
      makeRepository({
        pullRequests: [makePullRequest(), makePullRequest({ number: 2, base: "develop" })],
      }),
    );

    const toMain = await github.json("list_pull_requests", { ...REPOSITORY, base: "main" });

    expect(toMain).toEqual([
      expect.objectContaining({
        number: 1,
        head: { ref: "dezyn/tokens", label: "acme:dezyn/tokens" },
        base: { ref: "main", label: "acme:main" },
      }),
    ]);
  });

  it("create_pull_request donne une description vide quand elle n'est pas fournie", async () => {
    const github = await connect(makeRepository(WITH_TOKENS_BRANCH));

    await github.json("create_pull_request", {
      ...REPOSITORY,
      title: "Tokens",
      head: "dezyn/tokens",
      base: "main",
    });

    expect(github.state().pullRequests).toEqual([makePullRequest({ title: "Tokens", body: "" })]);
  });

  it("create_pull_request refuse une branche de tête ou de base introuvable", async () => {
    const github = await connect(makeRepository(WITH_TOKENS_BRANCH));
    const open = (head: string, base: string) =>
      github.call("create_pull_request", { ...REPOSITORY, title: "PR", head, base });

    const replies = [await open("absente", "main"), await open("dezyn/tokens", "absente")];

    expect(replies).toEqual([
      { isError: true, text: expect.stringContaining("introuvable") },
      { isError: true, text: expect.stringContaining("introuvable") },
    ]);
    expect(github.state().pullRequests).toEqual([]);
  });

  it("create_pull_request accepte une PR de la même branche quand l'autre est fermée ou vise une autre base", async () => {
    const github = await connect(
      makeRepository({
        branches: { ...WITH_TOKENS_BRANCH.branches, develop: { "tokens/tokens.json": "[]\n" } },
        pullRequests: [
          makePullRequest({ state: "closed" }),
          makePullRequest({ number: 2, base: "develop" }),
        ],
      }),
    );

    const reply = await github.call("create_pull_request", {
      ...REPOSITORY,
      title: "PR",
      head: "dezyn/tokens",
      base: "main",
    });

    expect(reply.isError).toBe(false);
    expect(github.state().pullRequests.map(({ number, state }) => `${number} ${state}`)).toEqual([
      "1 closed",
      "2 open",
      "3 open",
    ]);
  });

  it("update_pull_request ne change que la PR visée", async () => {
    const github = await connect(
      makeRepository({
        pullRequests: [makePullRequest(), makePullRequest({ number: 2, head: "autre" })],
      }),
    );

    await github.json("update_pull_request", { ...REPOSITORY, pullNumber: 2, state: "closed" });

    expect(github.state().pullRequests).toEqual([
      makePullRequest(),
      makePullRequest({ number: 2, head: "autre", state: "closed" }),
    ]);
  });
});
