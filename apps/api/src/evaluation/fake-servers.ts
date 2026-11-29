import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { type FakeFigmaFile, fakeFigmaServer } from "./fake-figma.ts";
import { type FakeGithubRepository, fakeGithubServer } from "./fake-github.ts";

export type ScenarioFakes = {
  readonly figma?: readonly FakeFigmaFile[];
  readonly github?: (exported: unknown) => FakeGithubRepository;
};

export type GithubRun = {
  readonly before: FakeGithubRepository;
  readonly after: FakeGithubRepository;
};

const DEZYN = "dezyn, la plateforme de design de l'équipe";

const FIGMA =
  "figma, qui lit les variables d'un fichier Figma par get_local_variables avec la clé du fichier";

const GITHUB =
  "github, le MCP GitHub de l'équipe, qui lit et écrit ses dépôts et leurs PR (get_file_contents, create_branch, create_or_update_file, list_pull_requests, create_pull_request, update_pull_request)";

const GITHUB_ONLY =
  "Tu n'as ni terminal ni gh : tu lis et écris les dépôts GitHub par le serveur github.";

const NO_HUMAN =
  "Personne ne te répond pendant ton travail. Si la consigne te demande d'interroger l'utilisateur, arrête-toi et pose ta question dans ton compte rendu final.";

const COUNTS = ["un serveur", "deux serveurs", "trois serveurs"];

const listOf = (servers: readonly string[]): string =>
  servers.length === 1
    ? servers.join("")
    : `${servers.slice(0, -1).join(", ")}, et ${servers.at(-1) ?? ""}`;

export const systemPromptOf = (fakes: ScenarioFakes): string => {
  const servers = [
    DEZYN,
    ...(fakes.figma === undefined ? [] : [FIGMA]),
    ...(fakes.github === undefined ? [] : [GITHUB]),
  ];
  return [
    `Tu es l'IA du client d'une équipe produit, branchée sur ${COUNTS[servers.length - 1] ?? ""} MCP : ${listOf(servers)}.`,
    ...(fakes.github === undefined ? [] : [GITHUB_ONLY]),
    NO_HUMAN,
  ].join("\n");
};

export const startFakeServers = ({
  fakes,
  exported,
}: {
  readonly fakes: ScenarioFakes;
  readonly exported: unknown;
}): {
  readonly localServers: Readonly<Record<string, McpServer>>;
  readonly githubRun: () => GithubRun | null;
} => {
  const initial = fakes.github?.(exported);
  const github = initial === undefined ? undefined : { initial, ...fakeGithubServer(initial) };
  return {
    localServers: {
      ...(fakes.figma === undefined ? {} : { figma: fakeFigmaServer(fakes.figma) }),
      ...(github === undefined ? {} : { github: github.server }),
    },
    githubRun: () =>
      github === undefined ? null : { before: github.initial, after: github.state() },
  };
};
