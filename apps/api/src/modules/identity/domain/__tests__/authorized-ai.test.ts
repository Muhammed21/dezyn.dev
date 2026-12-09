import { describe, expect, it } from "vitest";

import { CLIENT_NAME_MAX_LENGTH, displayedClientName, redirectHostOf } from "../authorized-ai.ts";

const makeName = (length: number) => "a".repeat(length);

describe("le nom affiché d'une IA, choisi par un tiers non authentifié (ADR 0064 §3)", () => {
  it("garde un nom court tel quel", () => {
    expect(displayedClientName("Claude Code")).toBe("Claude Code");
  });

  it("garde un nom de la longueur maximale", () => {
    const name = makeName(CLIENT_NAME_MAX_LENGTH);

    expect(displayedClientName(name)).toBe(name);
  });

  it("tronque un nom trop long et le marque d'une ellipse, sans dépasser la longueur maximale", () => {
    const displayed = displayedClientName(makeName(CLIENT_NAME_MAX_LENGTH + 1));

    expect(displayed).toBe(`${makeName(CLIENT_NAME_MAX_LENGTH - 1)}…`);
  });

  it("compte les caractères, pas les unités UTF-16, et ne coupe pas un emoji en deux", () => {
    const displayed = displayedClientName("🤖".repeat(CLIENT_NAME_MAX_LENGTH + 1));

    expect(displayed).toBe(`${"🤖".repeat(CLIENT_NAME_MAX_LENGTH - 1)}…`);
  });

  it("retire les caractères invisibles qui retournent ou masquent le texte", () => {
    expect(displayedClientName("Claude‮ edoC​")).toBe("Claude edoC");
  });

  it("remplace les retours à la ligne et les tabulations par une seule espace", () => {
    expect(displayedClientName("  Claude\n\n\tCode  ")).toBe("Claude Code");
  });

  it("garde le balisage comme du texte", () => {
    expect(displayedClientName("<img src=x onerror=alert(1)>")).toBe(
      "<img src=x onerror=alert(1)>",
    );
  });

  it.each([
    ["absent", null],
    ["vide", ""],
    ["fait d'espaces et de caractères invisibles", " ​\n "],
  ])("ne donne aucun nom pour un nom %s", (_case, name) => {
    expect(displayedClientName(name)).toBeNull();
  });
});

describe("l'hôte de la redirection d'une IA (ADR 0064 §3)", () => {
  it("donne l'hôte et le port de la première URI de redirection", () => {
    expect(
      redirectHostOf(["http://localhost:33418/callback", "https://chatgpt.com/connector"]),
    ).toBe("localhost:33418");
  });

  it("donne l'hôte d'une URI de schéma propre à une application", () => {
    expect(redirectHostOf(["cursor://anysphere.cursor-retrieval/oauth/callback"])).toBe(
      "anysphere.cursor-retrieval",
    );
  });

  it.each([
    ["sans URI", []],
    ["dont l'URI n'est pas une URL", ["pas une url"]],
    ["dont l'URI n'a pas d'hôte", ["com.example.app:/callback"]],
  ])("ne donne aucun hôte pour une IA %s", (_case, uris) => {
    expect(redirectHostOf(uris)).toBeNull();
  });
});
