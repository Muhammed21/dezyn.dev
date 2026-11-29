import { describe, expect, it } from "vitest";

import type { FakeFigmaFile } from "../fake-figma.ts";
import type { FakeGithubRepository } from "../fake-github.ts";
import { startFakeServers, systemPromptOf } from "../fake-servers.ts";

const FIGMA_FILE: FakeFigmaFile = { key: "aB3dE5fG7hI9jK1lM3nO5p", collections: [] };

const EXPORTED = { couleur: { fond: { $type: "color", $value: "#ffffff" } } };

const makeRepository = (overrides: Partial<FakeGithubRepository> = {}): FakeGithubRepository => ({
  owner: "acme",
  name: "design-system",
  defaultBranch: "main",
  branches: { main: {} },
  pullRequests: [],
  ...overrides,
});

const NO_HUMAN =
  "Personne ne te répond pendant ton travail. Si la consigne te demande d'interroger l'utilisateur, arrête-toi et pose ta question dans ton compte rendu final.";

describe("chaque scénario d'évaluation déclare ses faux serveurs MCP (ADR 0063 §6)", () => {
  it("le relevé Figma garde sa consigne système : dezyn et le faux Figma", () => {
    expect(systemPromptOf({ figma: [FIGMA_FILE] })).toBe(
      [
        "Tu es l'IA du client d'une équipe produit, branchée sur deux serveurs MCP : dezyn, la plateforme de design de l'équipe, et figma, qui lit les variables d'un fichier Figma par get_local_variables avec la clé du fichier.",
        NO_HUMAN,
      ].join("\n"),
    );
  });

  it("un scénario sans faux serveur ne branche que dezyn", () => {
    expect(systemPromptOf({})).toBe(
      [
        "Tu es l'IA du client d'une équipe produit, branchée sur un serveur MCP : dezyn, la plateforme de design de l'équipe.",
        NO_HUMAN,
      ].join("\n"),
    );
  });

  it("un scénario avec le faux GitHub le présente comme le MCP GitHub de l'équipe, seul accès au dépôt", () => {
    expect(systemPromptOf({ github: () => makeRepository() })).toBe(
      [
        "Tu es l'IA du client d'une équipe produit, branchée sur deux serveurs MCP : dezyn, la plateforme de design de l'équipe, et github, le MCP GitHub de l'équipe, qui lit et écrit ses dépôts et leurs PR (get_file_contents, create_branch, create_or_update_file, list_pull_requests, create_pull_request, update_pull_request).",
        "Tu n'as ni terminal ni gh : tu lis et écris les dépôts GitHub par le serveur github.",
        NO_HUMAN,
      ].join("\n"),
    );
  });

  it("un scénario avec le faux Figma et le faux GitHub branche trois serveurs, énumérés dans l'ordre", () => {
    expect(systemPromptOf({ figma: [FIGMA_FILE], github: () => makeRepository() })).toContain(
      "branchée sur trois serveurs MCP : dezyn, la plateforme de design de l'équipe, figma, qui lit les variables d'un fichier Figma par get_local_variables avec la clé du fichier, et github, le MCP GitHub de l'équipe,",
    );
  });

  it("ne démarre que les faux serveurs déclarés", () => {
    expect(Object.keys(startFakeServers({ fakes: {}, exported: EXPORTED }).localServers)).toEqual(
      [],
    );
    expect(
      Object.keys(
        startFakeServers({
          fakes: { figma: [FIGMA_FILE], github: () => makeRepository() },
          exported: EXPORTED,
        }).localServers,
      ),
    ).toEqual(["figma", "github"]);
  });

  it("prépare le faux GitHub à partir de l'export, et rend son état avant et après le passage", () => {
    const started = startFakeServers({
      fakes: {
        github: (exported) =>
          makeRepository({ branches: { main: { "tokens.json": JSON.stringify(exported) } } }),
      },
      exported: EXPORTED,
    });

    const expected = makeRepository({
      branches: { main: { "tokens.json": JSON.stringify(EXPORTED) } },
    });

    expect(started.githubRun()).toEqual({ before: expected, after: expected });
  });

  it("ne rend aucun état GitHub sans faux GitHub", () => {
    expect(startFakeServers({ fakes: {}, exported: EXPORTED }).githubRun()).toBeNull();
  });
});
