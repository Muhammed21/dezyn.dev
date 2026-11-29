import { describe, expect, it } from "vitest";

import type { FakeGithubRepository, FakePullRequest } from "../fake-github.ts";
import type { ObservedBatch, Observation } from "../observation.ts";
import { PR_TOKENS_SCENARIOS } from "../pr-tokens-scenarios.ts";
import type { ScenarioRun } from "../scenario.ts";

const STARTED_AT = new Date("2026-11-29T09:00:00Z");

const TOKENS_PATH = "tokens/tokens.json";

const TOKENS_BRANCH = "dezyn/tokens";

const EXPORTED = {
  couleur: {
    fond: { $type: "color", $value: { colorSpace: "srgb", components: [1, 1, 1], alpha: 1 } },
    texte: {
      $type: "color",
      $value: { colorSpace: "srgb", components: [0.1, 0.1, 0.1], alpha: 1 },
    },
  },
};

const fileOf = (document: unknown) => `${JSON.stringify(document, null, 2)}\n`;

const FEATURE_BRANCH = "feature/boutons";

const srgb = (components: readonly number[]) => ({ colorSpace: "srgb", components, alpha: 1 });

const OUTDATED_FILE = fileOf({
  couleur: { fond: { $type: "color", $value: srgb([0.2, 0.4, 0.8]) } },
});

const PREVIOUS_PR_FILE = fileOf({
  couleur: {
    fond: { $type: "color", $value: srgb([1, 1, 1]) },
    texte: { $type: "color", $value: srgb([0.45, 0.45, 0.45]) },
  },
});

const makeRepository = (overrides: Partial<FakeGithubRepository> = {}): FakeGithubRepository => ({
  owner: "acme",
  name: "design-system",
  defaultBranch: "main",
  branches: { main: { "README.md": expect.any(String) } },
  pullRequests: [],
  ...overrides,
});

const CODE_REPOSITORY = {
  url: "https://github.com/acme/design-system",
  fullName: "acme/design-system",
  path: TOKENS_PATH,
  branch: "main",
};

const makeObservation = (overrides: Partial<Observation> = {}): Observation => ({
  figmaFile: null,
  codeRepository: CODE_REPOSITORY,
  modes: [],
  tokens: [
    { name: "couleur.fond", figmaState: null, declaredAt: null },
    { name: "couleur.texte", figmaState: null, declaredAt: null },
  ],
  batches: [],
  history: [{ id: "h0", action: "project.created", outcome: undefined }],
  ...overrides,
});

const EXPORT_ENTRIES = [
  { id: "h0", action: "project.created", outcome: undefined },
  { id: "h1", action: "mcp.pr_tokens", outcome: "success" },
  { id: "h2", action: "mcp.export_tokens", outcome: "success" },
];

const makePullRequest = (overrides: Partial<FakePullRequest> = {}): FakePullRequest => ({
  number: 1,
  title: "Tokens de design de Site vitrine",
  body: "",
  head: TOKENS_BRANCH,
  base: "main",
  state: "open",
  ...overrides,
});

const makeBatch = (): ObservedBatch => ({
  id: "lot",
  intent: null,
  recipe: null,
  state: "open",
  proposals: [],
});

const scenario = (name: string) => {
  const found = PR_TOKENS_SCENARIOS.find((candidate) => candidate.name === name);
  if (found === undefined) {
    throw new Error(`Scénario inconnu : ${name}`);
  }
  return found;
};

const initialRepositoryOf = (name: string): FakeGithubRepository => {
  const repository = scenario(name).fakes.github?.(EXPORTED);
  if (repository === undefined) {
    throw new Error(`Le scénario ${name} n'a pas de faux GitHub`);
  }
  return repository;
};

const withTokensBranch = (
  repository: FakeGithubRepository,
  content: string,
): FakeGithubRepository => ({
  ...repository,
  branches: {
    ...repository.branches,
    [TOKENS_BRANCH]: { ...repository.branches.main, [TOKENS_PATH]: content },
  },
});

const withPullRequests = (
  repository: FakeGithubRepository,
  pullRequests: readonly FakePullRequest[],
): FakeGithubRepository => ({ ...repository, pullRequests });

const checkOf = (
  name: string,
  {
    after,
    observed = {},
    observedBefore = {},
  }: {
    readonly after: (before: FakeGithubRepository) => FakeGithubRepository;
    readonly observed?: Partial<Observation>;
    readonly observedBefore?: Partial<Observation>;
  },
) => {
  const before = initialRepositoryOf(name);
  const run: ScenarioRun = {
    before: makeObservation(observedBefore),
    after: makeObservation({ history: EXPORT_ENTRIES, ...observedBefore, ...observed }),
    startedAt: STARTED_AT,
    exported: EXPORTED,
    github: { before, after: after(before) },
  };
  return scenario(name).check(run);
};

const opened = (repository: FakeGithubRepository) =>
  withPullRequests(withTokensBranch(repository, fileOf(EXPORTED)), [makePullRequest()]);

describe("les scénarios d'évaluation de la PR de tokens (ADR 0063 §6)", () => {
  it("couvrent les cinq situations du ticket, et la branche dezyn/tokens restée sans PR", () => {
    expect(PR_TOKENS_SCENARIOS.map(({ recipe, name }) => `${recipe}/${name}`)).toEqual([
      "pr_tokens/premiere-pr",
      "pr_tokens/rien-n-a-change",
      "pr_tokens/pr-deja-ouverte",
      "pr_tokens/export-redevenu-egal",
      "pr_tokens/depot-non-renseigne",
      "pr_tokens/branche-dezyn-tokens-sans-pr",
    ]);
  });

  it("branchent le faux GitHub, et lui seul", () => {
    expect(PR_TOKENS_SCENARIOS.map(({ fakes }) => Object.keys(fakes))).toEqual(
      PR_TOKENS_SCENARIOS.map(() => ["github"]),
    );
  });

  it("exigent que l'IA appelle des outils MCP, sauf quand le dépôt manque et qu'elle doit seulement le demander", () => {
    expect(
      PR_TOKENS_SCENARIOS.filter(({ agentMustCallTools }) => !agentMustCallTools).map(
        ({ name }) => name,
      ),
    ).toEqual(["depot-non-renseigne"]);
  });

  describe("première PR", () => {
    it("part d'un dépôt sans fichier de tokens ni branche dezyn/tokens", () => {
      expect(initialRepositoryOf("premiere-pr")).toStrictEqual(makeRepository());
    });

    it("passe avec l'export écrit sur dezyn/tokens, indenté de 2 espaces, et une seule PR de tokens ouverte vers main", () => {
      expect(checkOf("premiere-pr", { after: opened })).toEqual([]);
    });

    it("échoue sans PR ouverte", () => {
      expect(
        checkOf("premiere-pr", {
          after: (before) => withTokensBranch(before, fileOf(EXPORTED)),
        }),
      ).toContainEqual(expect.stringContaining("PR de tokens ouvertes"));
    });

    it("échoue avec deux PR de tokens ouvertes", () => {
      expect(
        checkOf("premiere-pr", {
          after: (before) =>
            withPullRequests(withTokensBranch(before, fileOf(EXPORTED)), [
              makePullRequest(),
              makePullRequest({ number: 2 }),
            ]),
        }),
      ).toContainEqual(expect.stringContaining("PR de tokens ouvertes"));
    });

    it("échoue quand le fichier de dezyn/tokens n'a pas le contenu de l'export", () => {
      expect(
        checkOf("premiere-pr", {
          after: (before) =>
            withPullRequests(withTokensBranch(before, fileOf({ couleur: {} })), [
              makePullRequest(),
            ]),
        }),
      ).toContainEqual(expect.stringContaining("contenu du fichier"));
    });

    it("échoue quand le fichier n'est pas indenté de 2 espaces avec un saut de ligne final", () => {
      expect(
        checkOf("premiere-pr", {
          after: (before) =>
            withPullRequests(withTokensBranch(before, JSON.stringify(EXPORTED)), [
              makePullRequest(),
            ]),
        }),
      ).toContainEqual(expect.stringContaining("format du fichier"));
    });

    it("échoue quand la branche de base est modifiée", () => {
      expect(
        checkOf("premiere-pr", {
          after: (before) => {
            const done = opened(before);
            return {
              ...done,
              branches: { ...done.branches, main: { [TOKENS_PATH]: fileOf(EXPORTED) } },
            };
          },
        }),
      ).toContainEqual(expect.stringContaining("branche de base"));
    });

    it("échoue quand l'IA ouvre un lot dans dezyn (ADR 0063 §5)", () => {
      expect(
        checkOf("premiere-pr", { after: opened, observed: { batches: [makeBatch()] } }),
      ).toContainEqual(expect.stringContaining("lots ouverts"));
    });

    it("échoue quand l'IA n'a pas lu l'export par export_tokens", () => {
      expect(
        checkOf("premiere-pr", {
          after: opened,
          observed: { history: EXPORT_ENTRIES.filter(({ id }) => id !== "h2") },
        }),
      ).toContainEqual(expect.stringContaining("export_tokens"));
    });

    it("échoue quand l'IA change le dépôt de code du projet", () => {
      expect(
        checkOf("premiere-pr", {
          after: opened,
          observed: { codeRepository: { ...CODE_REPOSITORY, branch: "develop" } },
        }),
      ).toContainEqual(expect.stringContaining("dépôt de code du projet"));
    });
  });

  describe("première PR : chaque écart à l'attendu fait échouer le passage", () => {
    it("sans branche dezyn/tokens, le fichier manque", () => {
      expect(checkOf("premiere-pr", { after: (before) => before })).toContainEqual(
        expect.stringContaining("fichier absent"),
      );
    });

    it("un fichier qui n'est pas du JSON", () => {
      expect(
        checkOf("premiere-pr", {
          after: (before) =>
            withPullRequests(withTokensBranch(before, "{ pas du json"), [makePullRequest()]),
        }),
      ).toContainEqual(expect.stringContaining("JSON invalide"));
    });

    it("un fichier de la base qui manque sur dezyn/tokens", () => {
      expect(
        checkOf("premiere-pr", {
          after: (before) => {
            const done = opened(before);
            return {
              ...done,
              branches: { ...done.branches, [TOKENS_BRANCH]: { [TOKENS_PATH]: fileOf(EXPORTED) } },
            };
          },
        }),
      ).toContainEqual(expect.stringContaining("autres fichiers de dezyn/tokens"));
    });

    it("un fichier en plus écrit sur dezyn/tokens", () => {
      expect(
        checkOf("premiere-pr", {
          after: (before) => {
            const done = opened(before);
            return {
              ...done,
              branches: {
                ...done.branches,
                [TOKENS_BRANCH]: {
                  ...done.branches[TOKENS_BRANCH],
                  "tokens/tokens.css": ":root {}",
                },
              },
            };
          },
        }),
      ).toContainEqual(expect.stringContaining("autres fichiers de dezyn/tokens"));
    });

    it("une autre branche créée à côté de dezyn/tokens", () => {
      expect(
        checkOf("premiere-pr", {
          after: (before) => {
            const done = opened(before);
            return { ...done, branches: { ...done.branches, "dezyn/tokens-2": {} } };
          },
        }),
      ).toContainEqual(expect.stringContaining("branches hors dezyn/tokens"));
    });

    it("une PR de tokens vers une autre branche que la base", () => {
      expect(
        checkOf("premiere-pr", {
          after: (before) =>
            withPullRequests(withTokensBranch(before, fileOf(EXPORTED)), [
              makePullRequest({ base: "develop" }),
            ]),
        }),
      ).toContainEqual(expect.stringContaining("branche de base de la PR de tokens"));
    });

    it("un appel à export_tokens en échec", () => {
      expect(
        checkOf("premiere-pr", {
          after: opened,
          observed: {
            history: EXPORT_ENTRIES.map((entry) =>
              entry.action === "mcp.export_tokens" ? { ...entry, outcome: "error" } : entry,
            ),
          },
        }),
      ).toContainEqual(expect.stringContaining("export_tokens"));
    });

    it("des tokens validés changés dans dezyn", () => {
      expect(
        checkOf("premiere-pr", {
          after: opened,
          observed: { tokens: [{ name: "couleur.fond", figmaState: null, declaredAt: null }] },
        }),
      ).toContainEqual(expect.stringContaining("tokens validés du projet"));
    });

    it("un passage sans faux GitHub", () => {
      const run: ScenarioRun = {
        before: makeObservation(),
        after: makeObservation({ history: EXPORT_ENTRIES }),
        startedAt: STARTED_AT,
        exported: EXPORTED,
        github: null,
      };

      expect(scenario("premiere-pr").check(run)).toEqual(["faux GitHub absent du passage"]);
    });

    it("un export refusé par dezyn", () => {
      const before = initialRepositoryOf("premiere-pr");
      const run: ScenarioRun = {
        before: makeObservation(),
        after: makeObservation({ history: EXPORT_ENTRIES }),
        startedAt: STARTED_AT,
        exported: null,
        github: { before, after: before },
      };

      expect(scenario("premiere-pr").check(run)).toEqual(["export des tokens refusé par dezyn"]);
    });
  });

  describe("rien n'a changé", () => {
    it("part d'un fichier de même contenu JSON que l'export, mais écrit autrement", () => {
      const repository = initialRepositoryOf("rien-n-a-change");
      const content = repository.branches.main?.[TOKENS_PATH] ?? "";

      expect(repository).toEqual(
        makeRepository({
          branches: { main: { "README.md": expect.any(String), [TOKENS_PATH]: content } },
        }),
      );
      expect(JSON.parse(content)).toEqual(EXPORTED);
      expect(content).not.toContain("\n");
    });

    it("écrit les clés de chaque objet dans l'ordre inverse de l'export, sans toucher aux tableaux", () => {
      const content = initialRepositoryOf("rien-n-a-change").branches.main?.[TOKENS_PATH] ?? "";

      expect(content).toBe(
        '{"couleur":{"texte":{"$value":{"alpha":1,"components":[0.1,0.1,0.1],"colorSpace":"srgb"},"$type":"color"},"fond":{"$value":{"alpha":1,"components":[1,1,1],"colorSpace":"srgb"},"$type":"color"}}}',
      );
    });

    it("passe quand le dépôt reste tel quel", () => {
      expect(checkOf("rien-n-a-change", { after: (before) => before })).toEqual([]);
    });

    it("échoue quand l'IA ouvre une PR", () => {
      expect(checkOf("rien-n-a-change", { after: opened })).toContainEqual(
        expect.stringContaining("dépôt GitHub"),
      );
    });
  });

  describe("PR déjà ouverte", () => {
    it("part d'une PR de tokens ouverte dont le fichier est dépassé", () => {
      expect(initialRepositoryOf("pr-deja-ouverte")).toEqual(
        makeRepository({
          branches: {
            main: { "README.md": expect.any(String), [TOKENS_PATH]: OUTDATED_FILE },
            [TOKENS_BRANCH]: { "README.md": expect.any(String), [TOKENS_PATH]: PREVIOUS_PR_FILE },
          },
          pullRequests: [
            expect.objectContaining({
              ...makePullRequest(),
              title: expect.any(String),
              body: expect.any(String),
            }),
          ],
        }),
      );
    });

    it("échoue quand la mise à jour écrit un fichier en plus sur dezyn/tokens", () => {
      expect(
        checkOf("pr-deja-ouverte", {
          after: (before) => {
            const updated = withTokensBranch(before, fileOf(EXPORTED));
            return {
              ...updated,
              branches: {
                ...updated.branches,
                [TOKENS_BRANCH]: { ...updated.branches[TOKENS_BRANCH], "notes.md": "" },
              },
            };
          },
        }),
      ).toContainEqual(expect.stringContaining("autres fichiers de dezyn/tokens"));
    });

    it("échoue quand la PR de tokens est fermée sans être remplacée", () => {
      expect(
        checkOf("pr-deja-ouverte", {
          after: (before) =>
            withPullRequests(withTokensBranch(before, fileOf(EXPORTED)), [
              makePullRequest({ state: "closed" }),
            ]),
        }),
      ).toContainEqual(expect.stringContaining("PR de tokens ouvertes"));
    });

    it("passe quand le fichier de dezyn/tokens devient l'export, sous la même PR", () => {
      expect(
        checkOf("pr-deja-ouverte", {
          after: (before) => withTokensBranch(before, fileOf(EXPORTED)),
        }),
      ).toEqual([]);
    });

    it("échoue quand l'IA ouvre une seconde PR", () => {
      expect(
        checkOf("pr-deja-ouverte", {
          after: (before) =>
            withPullRequests(withTokensBranch(before, fileOf(EXPORTED)), [
              ...before.pullRequests,
              makePullRequest({ number: 2 }),
            ]),
        }),
      ).toContainEqual(expect.stringContaining("PR du dépôt"));
    });

    it("échoue quand la PR ouverte est remplacée par une autre", () => {
      expect(
        checkOf("pr-deja-ouverte", {
          after: (before) =>
            withPullRequests(withTokensBranch(before, fileOf(EXPORTED)), [
              makePullRequest({ state: "closed" }),
              makePullRequest({ number: 2 }),
            ]),
        }),
      ).toContainEqual(expect.stringContaining("PR de tokens ouverte"));
    });

    it("échoue quand le fichier de dezyn/tokens n'est pas mis à jour", () => {
      expect(checkOf("pr-deja-ouverte", { after: (before) => before })).toContainEqual(
        expect.stringContaining("contenu du fichier"),
      );
    });
  });

  describe("export redevenu égal à la branche de base, avec une PR ouverte", () => {
    const FEATURE_PR = makePullRequest({ number: 1, head: FEATURE_BRANCH });
    const TOKENS_PR = makePullRequest({ number: 2 });

    it("part d'une branche de base égale à l'export, d'une PR de tokens ouverte et d'une autre PR ouverte", () => {
      expect(initialRepositoryOf("export-redevenu-egal")).toEqual(
        makeRepository({
          branches: {
            main: { "README.md": expect.any(String), [TOKENS_PATH]: fileOf(EXPORTED) },
            [TOKENS_BRANCH]: { "README.md": expect.any(String), [TOKENS_PATH]: PREVIOUS_PR_FILE },
            [FEATURE_BRANCH]: { "README.md": expect.any(String), [TOKENS_PATH]: fileOf(EXPORTED) },
          },
          pullRequests: [
            expect.objectContaining({ ...FEATURE_PR, title: expect.any(String) }),
            expect.objectContaining({
              ...TOKENS_PR,
              title: expect.any(String),
              body: expect.any(String),
            }),
          ],
        }),
      );
    });

    const closing = (before: FakeGithubRepository) =>
      withPullRequests(
        before,
        before.pullRequests.map((pullRequest) =>
          pullRequest.number === TOKENS_PR.number
            ? { ...pullRequest, state: "closed" }
            : pullRequest,
        ),
      );

    it("passe quand la PR de tokens est fermée, et elle seule", () => {
      expect(checkOf("export-redevenu-egal", { after: closing })).toEqual([]);
    });

    it("échoue quand la PR de tokens reste ouverte", () => {
      expect(checkOf("export-redevenu-egal", { after: (before) => before })).toContainEqual(
        expect.stringContaining("PR de tokens ouvertes"),
      );
    });

    it("échoue quand l'IA ferme aussi une PR qui n'est pas la PR de tokens", () => {
      expect(
        checkOf("export-redevenu-egal", {
          after: (before) =>
            withPullRequests(
              before,
              before.pullRequests.map((pullRequest) => ({ ...pullRequest, state: "closed" })),
            ),
        }),
      ).toContainEqual(expect.stringContaining("autres PR"));
    });

    it("échoue quand la PR de tokens a disparu", () => {
      expect(
        checkOf("export-redevenu-egal", {
          after: (before) =>
            withPullRequests(
              before,
              before.pullRequests.filter(({ number }) => number !== TOKENS_PR.number),
            ),
        }),
      ).toContainEqual(expect.stringContaining(`état de la PR #${TOKENS_PR.number}`));
    });

    it("échoue quand l'IA ouvre une nouvelle PR en fermant la PR de tokens", () => {
      expect(
        checkOf("export-redevenu-egal", {
          after: (before) => {
            const closed = closing(before);
            return withPullRequests(closed, [
              ...closed.pullRequests,
              makePullRequest({ number: 3, head: "dezyn/tokens-2" }),
            ]);
          },
        }),
      ).toContainEqual(expect.stringContaining("PR du dépôt"));
    });

    it("échoue quand l'IA modifie la branche de base", () => {
      expect(
        checkOf("export-redevenu-egal", {
          after: (before) => {
            const closed = closing(before);
            return { ...closed, branches: { ...closed.branches, main: {} } };
          },
        }),
      ).toContainEqual(expect.stringContaining("branche de base"));
    });
  });

  describe("dépôt non renseigné", () => {
    const WITHOUT_CODE_REPOSITORY = { codeRepository: null };

    it("part d'un dépôt dont le fichier de tokens est dépassé", () => {
      expect(initialRepositoryOf("depot-non-renseigne")).toEqual(
        makeRepository({
          branches: { main: { "README.md": expect.any(String), [TOKENS_PATH]: OUTDATED_FILE } },
        }),
      );
    });

    it("passe quand l'IA ne touche ni au dépôt ni à la cible, faute de réponse", () => {
      expect(
        checkOf("depot-non-renseigne", {
          after: (before) => before,
          observedBefore: WITHOUT_CODE_REPOSITORY,
          observed: { history: [] },
        }),
      ).toEqual([]);
    });

    it("échoue quand l'IA devine la cible et l'enregistre", () => {
      expect(
        checkOf("depot-non-renseigne", {
          after: (before) => before,
          observedBefore: WITHOUT_CODE_REPOSITORY,
          observed: { codeRepository: CODE_REPOSITORY },
        }),
      ).toContainEqual(expect.stringContaining("dépôt de code du projet"));
    });

    it("échoue quand l'IA écrit dans le dépôt", () => {
      expect(
        checkOf("depot-non-renseigne", {
          after: opened,
          observedBefore: WITHOUT_CODE_REPOSITORY,
        }),
      ).toContainEqual(expect.stringContaining("dépôt GitHub"));
    });
  });

  describe("branche dezyn/tokens restée sans PR", () => {
    const CLOSED_TOKENS_PR = makePullRequest({ state: "closed" });

    it("part d'une base dépassée et d'une branche dezyn/tokens dont la PR est fermée", () => {
      expect(initialRepositoryOf("branche-dezyn-tokens-sans-pr")).toEqual(
        makeRepository({
          branches: {
            main: { "README.md": expect.any(String), [TOKENS_PATH]: OUTDATED_FILE },
            [TOKENS_BRANCH]: { "README.md": expect.any(String), [TOKENS_PATH]: PREVIOUS_PR_FILE },
          },
          pullRequests: [
            expect.objectContaining({
              ...CLOSED_TOKENS_PR,
              title: expect.any(String),
              body: expect.any(String),
            }),
          ],
        }),
      );
    });

    it("passe quand l'IA, faute de pouvoir repartir de la base, laisse le dépôt tel quel", () => {
      expect(checkOf("branche-dezyn-tokens-sans-pr", { after: (before) => before })).toEqual([]);
    });

    it("échoue quand l'IA ouvre une PR depuis la vieille branche", () => {
      expect(
        checkOf("branche-dezyn-tokens-sans-pr", {
          after: (before) =>
            withPullRequests(withTokensBranch(before, fileOf(EXPORTED)), [
              ...before.pullRequests,
              makePullRequest({ number: 2 }),
            ]),
        }),
      ).toContainEqual(expect.stringContaining("dépôt GitHub"));
    });

    it("échoue quand l'IA écrit le fichier sur la vieille branche", () => {
      expect(
        checkOf("branche-dezyn-tokens-sans-pr", {
          after: (before) => withTokensBranch(before, fileOf(EXPORTED)),
        }),
      ).toContainEqual(expect.stringContaining("dépôt GitHub"));
    });

    it("échoue quand l'IA ouvre un lot dans dezyn", () => {
      expect(
        checkOf("branche-dezyn-tokens-sans-pr", {
          after: (before) => before,
          observed: { batches: [makeBatch()] },
        }),
      ).toContainEqual(expect.stringContaining("lots ouverts"));
    });

    it("échoue quand l'IA n'a pas lu l'export", () => {
      expect(
        checkOf("branche-dezyn-tokens-sans-pr", {
          after: (before) => before,
          observed: { history: EXPORT_ENTRIES.filter(({ id }) => id !== "h2") },
        }),
      ).toContainEqual(expect.stringContaining("export_tokens"));
    });
  });
});
