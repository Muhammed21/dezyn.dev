import { describe, expect, it } from "vitest";

import { err, ok } from "@repo/result";

import { createIdentity } from "../identity-module.ts";

const API_URL = "https://api.dezyn.dev";

const CREDENTIALS = { email: "ada@dezyn.test", password: "un-mot-de-passe-solide" };

const ADA_USER = {
  id: "4f2a9c1e-7b3d-4e8a-9f10-2c5d6e7f8a9b",
  email: "ada@dezyn.test",
  name: "Ada Lovelace",
};

type Call = { readonly url: string; readonly init: RequestInit };

const answering = (response: () => Response) => {
  const calls: Call[] = [];
  const fetch = (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return Promise.resolve(response());
  };
  return { identity: createIdentity({ apiUrl: API_URL, fetch }), calls };
};

const json =
  (body: unknown, status = 200) =>
  () =>
    Response.json(body, { status });

const unreachable = () =>
  createIdentity({
    apiUrl: API_URL,
    fetch: () => Promise.reject(new TypeError("Failed to fetch")),
  });

describe("connexion d'un membre depuis l'app web (ADR 0044 §7)", () => {
  it("envoie les identifiants à better-auth avec le cookie du navigateur", async () => {
    const { identity, calls } = answering(json({ token: "jeton", user: ADA_USER }));

    await identity.signIn(CREDENTIALS);

    expect(calls).toEqual([
      {
        url: `${API_URL}/auth/sign-in/email`,
        init: {
          method: "POST",
          credentials: "include",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(CREDENTIALS),
        },
      },
    ]);
  });

  it("donne la session du membre, sans le jeton que renvoie better-auth", async () => {
    const { identity } = answering(json({ redirect: false, token: "jeton", user: ADA_USER }));

    expect(await identity.signIn(CREDENTIALS)).toEqual(
      ok({ userId: ADA_USER.id, email: ADA_USER.email }),
    );
  });

  it("donne invalid_credentials sur un refus 401", async () => {
    const { identity } = answering(json({ code: "INVALID_EMAIL_OR_PASSWORD" }, 401));

    expect(await identity.signIn(CREDENTIALS)).toEqual(err("invalid_credentials"));
  });

  it("donne rate_limited quand la limite de débit de better-auth refuse la tentative", async () => {
    const { identity } = answering(json({ message: "Too many requests" }, 429));

    expect(await identity.signIn(CREDENTIALS)).toEqual(err("rate_limited"));
  });

  it("donne unavailable quand l'API est injoignable", async () => {
    expect(await unreachable().signIn(CREDENTIALS)).toEqual(err("unavailable"));
  });

  it.each([500, 503])("donne unavailable sur une réponse %i", async (status) => {
    const { identity } = answering(json({}, status));

    expect(await identity.signIn(CREDENTIALS)).toEqual(err("unavailable"));
  });

  it.each([
    ["un utilisateur sans identifiant", json({ user: { email: ADA_USER.email } })],
    ["un utilisateur sans email", json({ user: { id: ADA_USER.id } })],
    ["un corps qui n'est pas du JSON", () => new Response("<html>", { status: 200 })],
    ["un refus 400", json({ code: "VALIDATION_ERROR" }, 400)],
    ["un statut 499", json({}, 499)],
  ])("donne invalid_response sur %s", async (_case, response) => {
    const { identity } = answering(response);

    expect(await identity.signIn(CREDENTIALS)).toEqual(err("invalid_response"));
  });
});

describe("session courante du navigateur (ADR 0044 §7)", () => {
  it("demande la session à better-auth avec le cookie du navigateur", async () => {
    const { identity, calls } = answering(json(null));

    await identity.currentSession();

    expect(calls).toEqual([
      { url: `${API_URL}/auth/get-session`, init: { method: "GET", credentials: "include" } },
    ]);
  });

  it("donne la session du membre connecté, sans le jeton de session", async () => {
    const { identity } = answering(
      json({ session: { token: "jeton", userId: ADA_USER.id }, user: ADA_USER }),
    );

    expect(await identity.currentSession()).toEqual(
      ok({ userId: ADA_USER.id, email: ADA_USER.email }),
    );
  });

  it("ne donne aucune session quand better-auth répond null", async () => {
    const { identity } = answering(json(null));

    expect(await identity.currentSession()).toEqual(ok(undefined));
  });

  it("donne unavailable quand l'API est injoignable", async () => {
    expect(await unreachable().currentSession()).toEqual(err("unavailable"));
  });

  it.each([500, 429])("donne unavailable sur une réponse %i", async (status) => {
    const { identity } = answering(json({}, status));

    expect(await identity.currentSession()).toEqual(err("unavailable"));
  });

  it.each([
    ["un utilisateur sans email", json({ user: { id: ADA_USER.id } })],
    ["un corps qui n'est pas du JSON", () => new Response("<html>", { status: 200 })],
    ["un refus 401", json({}, 401)],
  ])("donne invalid_response sur %s", async (_case, response) => {
    const { identity } = answering(response);

    expect(await identity.currentSession()).toEqual(err("invalid_response"));
  });
});

const SIGN_UP = {
  name: "Ada Lovelace",
  email: "ada@dezyn.test",
  password: "un-mot-de-passe-solide",
};

const refusedBy = (status: number, code: string) =>
  json({ code, message: "Refus de better-auth" }, status);

describe("inscription d'un visiteur depuis l'app web (ADR 0044 §7)", () => {
  it("envoie le nom rogné, l'email et le mot de passe à better-auth avec le cookie du navigateur", async () => {
    const { identity, calls } = answering(json({ token: "jeton", user: ADA_USER }));

    await identity.signUp({ ...SIGN_UP, name: "  Ada Lovelace  " });

    expect(calls).toEqual([
      {
        url: `${API_URL}/auth/sign-up/email`,
        init: {
          method: "POST",
          credentials: "include",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(SIGN_UP),
        },
      },
    ]);
  });

  it("donne la session du nouveau membre, sans le jeton que renvoie better-auth", async () => {
    const { identity } = answering(json({ token: "jeton", user: ADA_USER }));

    expect(await identity.signUp(SIGN_UP)).toEqual(
      ok({ userId: ADA_USER.id, email: ADA_USER.email }),
    );
  });

  it.each(["", "   "])("donne invalid_name pour le nom %j, sans appeler l'API", async (name) => {
    const { identity, calls } = answering(json({ token: "jeton", user: ADA_USER }));

    expect(await identity.signUp({ ...SIGN_UP, name })).toEqual(err("invalid_name"));
    expect(calls).toEqual([]);
  });

  it.each(["ada-sans-arobase", "ada@", ""])(
    "donne invalid_email pour l'email %j, sans appeler l'API",
    async (email) => {
      const { identity, calls } = answering(json({ token: "jeton", user: ADA_USER }));

      expect(await identity.signUp({ ...SIGN_UP, email })).toEqual(err("invalid_email"));
      expect(calls).toEqual([]);
    },
  );

  it.each([
    ["un email déjà pris", refusedBy(422, "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL"), "email_taken"],
    [
      "un compte que l'API n'a pas pu créer",
      refusedBy(422, "FAILED_TO_CREATE_USER"),
      "unavailable",
    ],
    [
      "un compte refusé en 400 à la création",
      refusedBy(400, "FAILED_TO_CREATE_USER"),
      "unavailable",
    ],
    [
      "une session que l'API n'a pas pu créer",
      refusedBy(400, "FAILED_TO_CREATE_SESSION"),
      "unavailable",
    ],
    ["un autre refus 422", refusedBy(422, "VALIDATION_ERROR"), "invalid_response"],
    ["un 422 sans code", json({ message: "Refus" }, 422), "invalid_response"],
    ["un email invalide", refusedBy(400, "INVALID_EMAIL"), "invalid_email"],
    ["un mot de passe trop court", refusedBy(400, "PASSWORD_TOO_SHORT"), "invalid_password"],
    ["un mot de passe trop long", refusedBy(400, "PASSWORD_TOO_LONG"), "invalid_password"],
    ["un autre refus 400", refusedBy(400, "VALIDATION_ERROR"), "invalid_response"],
    ["un 400 sans code", json({ message: "Refus" }, 400), "invalid_response"],
    ["un 400 dont le code est hérité d'Object", refusedBy(400, "toString"), "invalid_response"],
    ["trop de tentatives", refusedBy(429, "TOO_MANY_REQUESTS"), "rate_limited"],
    ["une panne de l'API", refusedBy(500, "INTERNAL_SERVER_ERROR"), "unavailable"],
    ["une API indisponible", refusedBy(503, "SERVICE_UNAVAILABLE"), "unavailable"],
    ["un corps sans membre", json({ token: "jeton" }), "invalid_response"],
    [
      "un corps qui n'est pas du JSON",
      () => new Response("<html>", { status: 200 }),
      "invalid_response",
    ],
  ])("donne sur %s l'échec attendu", async (_case, response, failure) => {
    const { identity } = answering(response);

    expect(await identity.signUp(SIGN_UP)).toEqual(err(failure));
  });

  it("donne unavailable quand l'API est injoignable", async () => {
    expect(await unreachable().signUp(SIGN_UP)).toEqual(err("unavailable"));
  });
});

describe("déconnexion d'un membre depuis l'app web (ADR 0044 §7)", () => {
  it("demande à better-auth de fermer la session du cookie du navigateur", async () => {
    const { identity, calls } = answering(json({ success: true }));

    await identity.signOut();

    expect(calls).toEqual([
      {
        url: `${API_URL}/auth/sign-out`,
        init: { method: "POST", credentials: "include" },
      },
    ]);
  });

  it.each([
    ["une session fermée", json({ success: true })],
    ["une réponse sans corps", () => new Response(null, { status: 204 })],
  ])("réussit sur %s", async (_case, response) => {
    const { identity } = answering(response);

    expect(await identity.signOut()).toEqual(ok(undefined));
  });

  it.each([
    [429, "unavailable"],
    [500, "unavailable"],
    [503, "unavailable"],
    [403, "invalid_response"],
    [400, "invalid_response"],
  ])("donne sur une réponse %i l'échec attendu", async (status, failure) => {
    const { identity } = answering(json({ code: "REFUS" }, status));

    expect(await identity.signOut()).toEqual(err(failure));
  });

  it("donne unavailable quand l'API est injoignable", async () => {
    expect(await unreachable().signOut()).toEqual(err("unavailable"));
  });
});

const SPACE = { id: "6d1f0c2e-3a4b-4c5d-8e6f-7a8b9c0d1e2f", name: "Studio Ada" };

const makeDeletionOutput = (overrides: Readonly<Record<string, unknown>> = {}) => ({
  paidSpaces: [{ ...SPACE, currentPeriodEnd: "2026-12-22T10:00:00.000Z" }],
  lastOwnerSpaces: [],
  ...overrides,
});

const LAST_OWNER_PROBLEM = {
  type: "https://dezyn.dev/problems/last-owner",
  title: "Dernier propriétaire d'un espace",
  status: 409,
  spaces: [SPACE],
};

describe("ce que la suppression du compte annonce, lu depuis l'app web", () => {
  it("lit les espaces payés, avec leur date de fin, et les espaces sans autre propriétaire", async () => {
    const { identity, calls } = answering(json(makeDeletionOutput({ lastOwnerSpaces: [SPACE] })));

    expect(await identity.accountDeletion()).toEqual(
      ok({
        paidSpaces: [{ ...SPACE, currentPeriodEnd: new Date("2026-12-22T10:00:00.000Z") }],
        lastOwnerSpaces: [SPACE],
      }),
    );
    expect(calls).toEqual([
      {
        url: `${API_URL}/v1/account/deletion`,
        init: { method: "GET", credentials: "include" },
      },
    ]);
  });

  it("lit un espace payé sans date de fin connue", async () => {
    const { identity } = answering(
      json(makeDeletionOutput({ paidSpaces: [{ ...SPACE, currentPeriodEnd: null }] })),
    );

    expect(await identity.accountDeletion()).toEqual(
      ok({ paidSpaces: [{ ...SPACE, currentPeriodEnd: undefined }], lastOwnerSpaces: [] }),
    );
  });

  it.each([
    ["sans session", json({}, 401), "unauthenticated"],
    ["dans une réponse illisible", json({ paidSpaces: "aucun" }), "invalid_response"],
    ["quand l'API est en panne", json({}, 503), "unavailable"],
  ] as const)("échoue %s", async (_case, response, failure) => {
    expect(await answering(response).identity.accountDeletion()).toEqual(err(failure));
  });

  it("donne unavailable quand l'API est injoignable", async () => {
    expect(await unreachable().accountDeletion()).toEqual(err("unavailable"));
  });
});

const PASSWORD = "un-mot-de-passe-solide";

const WRONG_PASSWORD_PROBLEM = {
  type: "https://dezyn.dev/problems/wrong-password",
  title: "Mot de passe incorrect",
  status: 403,
};

describe("suppression du compte depuis l'app web (ADR 0015)", () => {
  it("supprime le compte de la session, confirmé par le mot de passe actuel", async () => {
    const { identity, calls } = answering(() => new Response(null, { status: 204 }));

    expect(await identity.deleteAccount(PASSWORD)).toEqual(ok(undefined));
    expect(calls).toEqual([
      {
        url: `${API_URL}/v1/account`,
        init: {
          method: "DELETE",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ password: PASSWORD }),
          credentials: "include",
        },
      },
    ]);
  });

  it("dit que le mot de passe est incorrect", async () => {
    const { identity } = answering(json(WRONG_PASSWORD_PROBLEM, 403));

    expect(await identity.deleteAccount(PASSWORD)).toEqual(err({ kind: "wrong_password" }));
  });

  it("dit que les essais sont limités", async () => {
    const { identity } = answering(json({ title: "Trop d'essais", status: 429 }, 429));

    expect(await identity.deleteAccount(PASSWORD)).toEqual(err({ kind: "rate_limited" }));
  });

  it("nomme les espaces dont le compte est le dernier propriétaire", async () => {
    const { identity } = answering(json(LAST_OWNER_PROBLEM, 409));

    expect(await identity.deleteAccount(PASSWORD)).toEqual(
      err({ kind: "last_owner", spaces: [SPACE] }),
    );
  });

  it.each([
    ["sans session", json({}, 401), "unauthenticated"],
    ["sur un conflit illisible", json({ title: "?" }, 409), "invalid_response"],
    [
      "sur un refus du dernier propriétaire sans ses espaces",
      json({ ...LAST_OWNER_PROBLEM, spaces: undefined }, 409),
      "invalid_response",
    ],
    ["quand l'API est en panne", json({}, 503), "unavailable"],
    [
      "sur un autre refus d'accès",
      json({ type: "about:blank", title: "Accès refusé", status: 403 }, 403),
      "invalid_response",
    ],
  ] as const)("échoue %s", async (_case, response, failure) => {
    expect(await answering(response).identity.deleteAccount(PASSWORD)).toEqual(
      err({ kind: failure }),
    );
  });

  it("donne unavailable quand l'API est injoignable", async () => {
    expect(await unreachable().deleteAccount(PASSWORD)).toEqual(err({ kind: "unavailable" }));
  });
});

const makeAuthorizedAiOutput = (overrides: Readonly<Record<string, unknown>> = {}) => ({
  clientId: "client-claude",
  name: "Claude Code",
  redirectHost: "localhost:33418",
  authorizedAt: "2026-11-02T09:30:00.000Z",
  lastActivityAt: "2026-11-29T18:05:00.000Z",
  ...overrides,
});

describe("IA autorisées du compte, lues depuis l'app web (ADR 0064 §3)", () => {
  it("lit chaque IA, avec son nom, l'hôte de sa redirection et ses dates", async () => {
    const { identity, calls } = answering(json({ authorizedAis: [makeAuthorizedAiOutput()] }));

    expect(await identity.authorizedAis()).toEqual(
      ok([
        {
          clientId: "client-claude",
          name: "Claude Code",
          redirectHost: "localhost:33418",
          authorizedAt: new Date("2026-11-02T09:30:00.000Z"),
          lastActivityAt: new Date("2026-11-29T18:05:00.000Z"),
        },
      ]),
    );
    expect(calls).toEqual([
      {
        url: `${API_URL}/v1/account/authorized-ais`,
        init: { method: "GET", credentials: "include" },
      },
    ]);
  });

  it("lit une IA sans nom, sans hôte et sans activité", async () => {
    const { identity } = answering(
      json({
        authorizedAis: [
          makeAuthorizedAiOutput({
            name: null,
            redirectHost: null,
            lastActivityAt: null,
          }),
        ],
      }),
    );

    expect(await identity.authorizedAis()).toEqual(
      ok([
        {
          clientId: "client-claude",
          name: undefined,
          redirectHost: undefined,
          authorizedAt: new Date("2026-11-02T09:30:00.000Z"),
          lastActivityAt: undefined,
        },
      ]),
    );
  });

  it.each([
    ["sans session", json({}, 401), "unauthenticated"],
    ["dans une réponse illisible", json({ authorizedAis: "aucune" }), "invalid_response"],
    ["quand l'API est en panne", json({}, 503), "unavailable"],
  ] as const)("échoue %s", async (_case, response, failure) => {
    expect(await answering(response).identity.authorizedAis()).toEqual(err(failure));
  });

  it("donne unavailable quand l'API est injoignable", async () => {
    expect(await unreachable().authorizedAis()).toEqual(err("unavailable"));
  });
});

describe("retrait de l'accès d'une IA depuis l'app web (ADR 0064 §1)", () => {
  it("retire l'IA du compte de la session, son identifiant encodé dans le chemin", async () => {
    const { identity, calls } = answering(() => new Response(null, { status: 204 }));

    expect(await identity.withdrawAuthorizedAi("client/claude?x")).toEqual(ok(undefined));
    expect(calls).toEqual([
      {
        url: `${API_URL}/v1/account/authorized-ais/client%2Fclaude%3Fx`,
        init: { method: "DELETE", credentials: "include" },
      },
    ]);
  });

  it.each([
    ["sans session", json({}, 401), "unauthenticated"],
    ["sur un refus d'accès", json({ title: "Accès refusé", status: 403 }, 403), "invalid_response"],
    ["quand l'API est en panne", json({}, 503), "unavailable"],
  ] as const)("échoue %s", async (_case, response, failure) => {
    expect(await answering(response).identity.withdrawAuthorizedAi("client-claude")).toEqual(
      err(failure),
    );
  });

  it("donne unavailable quand l'API est injoignable", async () => {
    expect(await unreachable().withdrawAuthorizedAi("client-claude")).toEqual(err("unavailable"));
  });
});
