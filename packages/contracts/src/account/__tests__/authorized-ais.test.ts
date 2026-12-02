import { describe, expect, it } from "vitest";

import { AuthorizedAisOutput, checkOutputSchema } from "../../index.ts";

const makeAuthorizedAi = (overrides: Readonly<Record<string, unknown>> = {}) => ({
  clientId: "dcr-client-claude",
  name: "Claude Code",
  redirectHost: "localhost:33418",
  authorizedAt: "2026-11-02T09:30:00.000Z",
  lastActivityAt: "2026-11-29T18:05:00.000Z",
  ...overrides,
});

describe("sortie des IA autorisées d'un compte (ADR 0064 §3)", () => {
  it("lit le client, son nom, l'hôte de sa redirection, son autorisation et sa dernière activité", () => {
    const read = { authorizedAis: [makeAuthorizedAi()] };

    expect(AuthorizedAisOutput.parse(read)).toEqual(read);
  });

  it("lit une IA sans nom, sans hôte de redirection et sans activité", () => {
    const read = {
      authorizedAis: [makeAuthorizedAi({ name: null, redirectHost: null, lastActivityAt: null })],
    };

    expect(AuthorizedAisOutput.parse(read)).toEqual(read);
  });

  it("garde une clé ajoutée plus tard par le serveur (ADR 0023 §1)", () => {
    const later = { authorizedAis: [makeAuthorizedAi({ scopes: ["offline_access"] })] };

    expect(AuthorizedAisOutput.parse(later)).toEqual(later);
  });

  it.each([
    ["sans liste", {}],
    ["avec une IA sans client", { authorizedAis: [makeAuthorizedAi({ clientId: undefined })] }],
    [
      "avec une autorisation qui n'est pas une date",
      { authorizedAis: [makeAuthorizedAi({ authorizedAt: "hier" })] },
    ],
    [
      "avec une activité qui n'est pas une date",
      { authorizedAis: [makeAuthorizedAi({ lastActivityAt: "tout à l'heure" })] },
    ],
  ])("refuse une sortie %s", (_case, output) => {
    expect(AuthorizedAisOutput.safeParse(output).success).toBe(false);
  });

  it("respecte les conventions des contrats de sortie", () => {
    expect(checkOutputSchema("AuthorizedAisOutput", AuthorizedAisOutput)).toEqual([]);
  });
});
