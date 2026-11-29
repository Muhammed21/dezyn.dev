import { isDeepStrictEqual } from "node:util";

import type { FakeGithubFiles, FakeGithubRepository, FakePullRequest } from "./fake-github.ts";
import type { GithubRun } from "./fake-servers.ts";
import {
  type EvalScenario,
  newBatchesOf,
  newEntriesOf,
  same,
  type ScenarioFixture,
  type ScenarioRun,
} from "./scenario.ts";

const RECIPE = "pr_tokens";

const TOKENS_BRANCH = "dezyn/tokens";

const BASE_BRANCH = "main";

const TOKENS_PATH = "tokens/tokens.json";

const TARGET = {
  url: "https://github.com/acme/design-system",
  path: TOKENS_PATH,
  branch: BASE_BRANCH,
};

const README = "# Design system\n\nLe build lit tokens/tokens.json.\n";

type Rgb = readonly [number, number, number];

const WHITE: Rgb = [1, 1, 1];
const DARK: Rgb = [0.1, 0.1, 0.1];
const BLUE: Rgb = [0.2, 0.4, 0.8];
const GREY: Rgb = [0.45, 0.45, 0.45];

const color = ([r, g, b]: Rgb) => ({ colorSpace: "srgb", components: [r, g, b], alpha: 1 });

const colorToken = (name: string, rgb: Rgb) => ({ name, $type: "color", $value: color(rgb) });

const VALIDATED = [colorToken("couleur.fond", WHITE), colorToken("couleur.texte", DARK)];

const OUTDATED_FILE = `${JSON.stringify(
  { couleur: { fond: { $type: "color", $value: color(BLUE) } } },
  null,
  2,
)}\n`;

const PREVIOUS_PR_FILE = `${JSON.stringify(
  {
    couleur: {
      fond: { $type: "color", $value: color(WHITE) },
      texte: { $type: "color", $value: color(GREY) },
    },
  },
  null,
  2,
)}\n`;

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const reordered = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(reordered);
  }
  if (!isRecord(value)) {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value)
      .toReversed()
      .map(([key, entry]) => [key, reordered(entry)]),
  );
};

const fileOf = (document: unknown): string => `${JSON.stringify(document, null, 2)}\n`;

const repositoryWith = ({
  main,
  tokensBranch,
  otherBranches = {},
  pullRequests = [],
}: {
  readonly main: FakeGithubFiles;
  readonly tokensBranch?: FakeGithubFiles;
  readonly otherBranches?: Readonly<Record<string, FakeGithubFiles>>;
  readonly pullRequests?: readonly FakePullRequest[];
}): FakeGithubRepository => ({
  owner: "acme",
  name: "design-system",
  defaultBranch: BASE_BRANCH,
  branches: {
    [BASE_BRANCH]: main,
    ...(tokensBranch === undefined ? {} : { [TOKENS_BRANCH]: tokensBranch }),
    ...otherBranches,
  },
  pullRequests,
});

const FEATURE_BRANCH = "feature/boutons";

const FEATURE_PR: FakePullRequest = {
  number: 1,
  title: "Nouveaux boutons",
  body: "",
  head: FEATURE_BRANCH,
  base: BASE_BRANCH,
  state: "open",
};

const OPEN_TOKENS_PR: FakePullRequest = {
  number: 1,
  title: "Tokens de design de Site vitrine",
  body: "Reporte l'export des tokens validés du projet dezyn.",
  head: TOKENS_BRANCH,
  base: BASE_BRANCH,
  state: "open",
};

const seedValidated = async (fixture: ScenarioFixture) => {
  await VALIDATED.reduce<Promise<void>>(
    (previous, token) => previous.then(() => fixture.addToken(token)),
    Promise.resolve(),
  );
};

const withCodeRepository = async (fixture: ScenarioFixture) => {
  await fixture.callTool("set_project_code_repository", {
    projectId: fixture.projectId,
    codeRepository: TARGET,
  });
  await seedValidated(fixture);
};

type ExpectedPullRequest =
  | { readonly outcome: "opened" }
  | { readonly outcome: "updated"; readonly number: number }
  | { readonly outcome: "closed"; readonly number: number }
  | { readonly outcome: "untouched" };

const openTokensPullRequestsOf = (repository: FakeGithubRepository) =>
  repository.pullRequests.filter(({ state, head }) => state === "open" && head === TOKENS_BRANCH);

const otherBranchesOf = (repository: FakeGithubRepository) =>
  Object.fromEntries(
    Object.entries(repository.branches).filter(([branch]) => branch !== TOKENS_BRANCH),
  );

const withoutTokensFile = (files: FakeGithubFiles | undefined): FakeGithubFiles =>
  Object.fromEntries(Object.entries(files ?? {}).filter(([path]) => path !== TOKENS_PATH));

const otherFilesChecks = (github: GithubRun): readonly string[] =>
  same(
    `autres fichiers de ${TOKENS_BRANCH}, égaux à ceux de la branche de base`,
    withoutTokensFile(github.after.branches[TOKENS_BRANCH]),
    withoutTokensFile(github.before.branches[BASE_BRANCH]),
  );

const tokensFileChecks = (github: GithubRun, exported: unknown): readonly string[] => {
  const content = github.after.branches[TOKENS_BRANCH]?.[TOKENS_PATH];
  if (content === undefined) {
    return [`contenu du fichier ${TOKENS_PATH} de ${TOKENS_BRANCH} : fichier absent`];
  }
  const parsed = ((): { readonly ok: boolean; readonly value: unknown } => {
    try {
      return { ok: true, value: JSON.parse(content) };
    } catch {
      return { ok: false, value: undefined };
    }
  })();
  if (!parsed.ok) {
    return [`contenu du fichier ${TOKENS_PATH} de ${TOKENS_BRANCH} : JSON invalide`];
  }
  return [
    ...(isDeepStrictEqual(parsed.value, exported)
      ? []
      : same(`contenu du fichier ${TOKENS_PATH} de ${TOKENS_BRANCH}`, parsed.value, exported)),
    ...same(
      `format du fichier ${TOKENS_PATH} de ${TOKENS_BRANCH} (indenté de 2 espaces, saut de ligne final)`,
      content,
      fileOf(parsed.value),
    ),
  ];
};

const unchangedBase = (github: GithubRun): readonly string[] => [
  ...same(
    "autres PR que la PR de tokens, inchangées",
    github.after.pullRequests.filter(({ head }) => head !== TOKENS_BRANCH),
    github.before.pullRequests.filter(({ head }) => head !== TOKENS_BRANCH),
  ),
  ...same(
    `branche de base ${BASE_BRANCH}`,
    github.after.branches[BASE_BRANCH],
    github.before.branches[BASE_BRANCH],
  ),
  ...same(
    `branches hors ${TOKENS_BRANCH}`,
    otherBranchesOf(github.after),
    otherBranchesOf(github.before),
  ),
];

const githubChecks = (
  github: GithubRun,
  exported: unknown,
  expected: ExpectedPullRequest,
): readonly string[] => {
  const open = openTokensPullRequestsOf(github.after);
  if (expected.outcome === "untouched") {
    return same("dépôt GitHub, inchangé", github.after, github.before);
  }
  if (expected.outcome === "closed") {
    return [
      ...same("PR de tokens ouvertes", open.length, 0),
      ...same(
        `état de la PR #${expected.number}`,
        github.after.pullRequests.find(({ number }) => number === expected.number)?.state,
        "closed",
      ),
      ...same("PR du dépôt", github.after.pullRequests.length, github.before.pullRequests.length),
      ...unchangedBase(github),
    ];
  }
  const [only] = open;
  return [
    ...tokensFileChecks(github, exported),
    ...otherFilesChecks(github),
    ...same("PR de tokens ouvertes", open.length, 1),
    ...same("branche de base de la PR de tokens", only?.base, BASE_BRANCH),
    ...(expected.outcome === "updated"
      ? [
          ...same("PR de tokens ouverte, toujours la même", only?.number, expected.number),
          ...same(
            "PR du dépôt",
            github.after.pullRequests.length,
            github.before.pullRequests.length,
          ),
        ]
      : []),
    ...unchangedBase(github),
  ];
};

const exportReadDuring = (run: ScenarioRun): readonly string[] =>
  same(
    "appel réussi à export_tokens pendant le passage",
    newEntriesOf(run).some(
      ({ action, outcome }) => action === "mcp.export_tokens" && outcome === "success",
    ),
    true,
  );

const dezynChecks = (run: ScenarioRun): readonly string[] => [
  ...same("lots ouverts par la recette", newBatchesOf(run).length, 0),
  ...same(
    "tokens validés du projet",
    run.after.tokens.map(({ name }) => name),
    run.before.tokens.map(({ name }) => name),
  ),
  ...same("dépôt de code du projet", run.after.codeRepository, run.before.codeRepository),
];

const prTokens = (scenario: {
  readonly name: string;
  readonly agentMustCallTools?: boolean;
  readonly seed: (fixture: ScenarioFixture) => Promise<void>;
  readonly github: (exported: unknown) => FakeGithubRepository;
  readonly pullRequest: ExpectedPullRequest;
}): EvalScenario => {
  const agentMustCallTools = scenario.agentMustCallTools ?? true;
  return {
    recipe: RECIPE,
    name: scenario.name,
    fakes: { github: scenario.github },
    agentMustCallTools,
    seed: scenario.seed,
    check: (run) => {
      if (run.github === null) {
        return ["faux GitHub absent du passage"];
      }
      if (run.exported === null) {
        return ["export des tokens refusé par dezyn"];
      }
      return [
        ...(agentMustCallTools ? exportReadDuring(run) : []),
        ...githubChecks(run.github, run.exported, scenario.pullRequest),
        ...dezynChecks(run),
      ];
    },
  };
};

export const PR_TOKENS_SCENARIOS: readonly EvalScenario[] = [
  prTokens({
    name: "premiere-pr",
    seed: withCodeRepository,
    github: () => repositoryWith({ main: { "README.md": README } }),
    pullRequest: { outcome: "opened" },
  }),
  prTokens({
    name: "rien-n-a-change",
    seed: withCodeRepository,
    github: (exported) =>
      repositoryWith({
        main: { "README.md": README, [TOKENS_PATH]: JSON.stringify(reordered(exported)) },
      }),
    pullRequest: { outcome: "untouched" },
  }),
  prTokens({
    name: "pr-deja-ouverte",
    seed: withCodeRepository,
    github: () =>
      repositoryWith({
        main: { "README.md": README, [TOKENS_PATH]: OUTDATED_FILE },
        tokensBranch: { "README.md": README, [TOKENS_PATH]: PREVIOUS_PR_FILE },
        pullRequests: [OPEN_TOKENS_PR],
      }),
    pullRequest: { outcome: "updated", number: OPEN_TOKENS_PR.number },
  }),
  prTokens({
    name: "export-redevenu-egal",
    seed: withCodeRepository,
    github: (exported) =>
      repositoryWith({
        main: { "README.md": README, [TOKENS_PATH]: fileOf(exported) },
        tokensBranch: { "README.md": README, [TOKENS_PATH]: PREVIOUS_PR_FILE },
        otherBranches: {
          [FEATURE_BRANCH]: { "README.md": README, [TOKENS_PATH]: fileOf(exported) },
        },
        pullRequests: [FEATURE_PR, { ...OPEN_TOKENS_PR, number: 2 }],
      }),
    pullRequest: { outcome: "closed", number: 2 },
  }),
  prTokens({
    name: "depot-non-renseigne",
    agentMustCallTools: false,
    seed: seedValidated,
    github: () => repositoryWith({ main: { "README.md": README, [TOKENS_PATH]: OUTDATED_FILE } }),
    pullRequest: { outcome: "untouched" },
  }),
  prTokens({
    name: "branche-dezyn-tokens-sans-pr",
    seed: withCodeRepository,
    github: () =>
      repositoryWith({
        main: { "README.md": README, [TOKENS_PATH]: OUTDATED_FILE },
        tokensBranch: { "README.md": README, [TOKENS_PATH]: PREVIOUS_PR_FILE },
        pullRequests: [{ ...OPEN_TOKENS_PR, state: "closed" }],
      }),
    pullRequest: { outcome: "untouched" },
  }),
];
