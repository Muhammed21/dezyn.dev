import { createHash, randomUUID } from "node:crypto";

import { and, desc, eq, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import type { PostgresDatabase } from "#db";
import {
  type App,
  authorizeAnotherAi,
  BASE_URL,
  GRACE,
  makeClientIp,
  obtainAccessToken,
  refreshTokens,
  signIn,
  signUp,
  WEB_URL,
  withIdentityApp,
} from "#testing/authorization-flow.ts";
import { AuthorizedAisOutput } from "@repo/contracts";
import { schema } from "@repo/db";

type Browser = Awaited<ReturnType<typeof signIn>>;

const {
  identityOAuthConsent: consent,
  identityOAuthRefreshToken: refreshToken,
  identitySession: session,
} = schema;

const AUTHORIZED_AIS = "/v1/account/authorized-ais";

const deleteWebSessions = async (db: PostgresDatabase, userId: string) => {
  await db.orm.delete(session).where(eq(session.userId, userId));
};

const sessionIdsOfChain = async (
  db: PostgresDatabase,
  { userId, clientId }: { readonly userId: string; readonly clientId: string },
) =>
  (
    await db.orm
      .select({ sessionId: refreshToken.sessionId })
      .from(refreshToken)
      .where(and(eq(refreshToken.userId, userId), eq(refreshToken.clientId, clientId)))
  ).map(({ sessionId }) => sessionId);

const expireWebSessions = async (db: PostgresDatabase, userId: string) => {
  await db.orm
    .update(session)
    .set({ expiresAt: sql`now() - make_interval(secs => 1)` })
    .where(eq(session.userId, userId));
};

const Tokens = z.object({ refresh_token: z.string() });

const authorizedAisOf = async (browser: Browser) => {
  const response = await browser.callApi(AUTHORIZED_AIS);
  expect(response.status).toBe(200);
  return AuthorizedAisOutput.parse(await response.json()).authorizedAis;
};

const consentDateOf = async (db: PostgresDatabase, clientId: string) => {
  const [row] = await db.orm
    .select({ createdAt: consent.createdAt })
    .from(consent)
    .where(eq(consent.clientId, clientId));
  return row?.createdAt.toISOString();
};

const latestRefreshOf = async (
  db: PostgresDatabase,
  { userId, clientId }: { readonly userId: string; readonly clientId: string },
) => {
  const [row] = await db.orm
    .select({ createdAt: refreshToken.createdAt })
    .from(refreshToken)
    .where(and(eq(refreshToken.userId, userId), eq(refreshToken.clientId, clientId)))
    .orderBy(desc(refreshToken.createdAt))
    .limit(1);
  return row?.createdAt.toISOString();
};

const seedDuplicateConsent = async (db: PostgresDatabase, clientId: string) => {
  const [row] = await db.orm.select().from(consent).where(eq(consent.clientId, clientId));
  if (row === undefined) {
    throw new Error("aucun consentement à dupliquer");
  }
  await db.orm.insert(consent).values({
    ...row,
    id: randomUUID(),
    createdAt: new Date(row.createdAt.getTime() + 60_000),
  });
};

const backdateRefreshToken = async (db: PostgresDatabase, token: string) => {
  await db.orm
    .update(refreshToken)
    .set({
      createdAt: sql`${refreshToken.createdAt} - make_interval(days => 1)`,
    })
    .where(eq(refreshToken.token, createHash("sha256").update(token).digest("base64url")));
};

const refreshOnce = async (app: App, ai: { clientId: string; refreshToken: string }) => {
  const response = await refreshTokens(app, ai);
  return {
    ...ai,
    refreshToken: Tokens.parse(await response.json()).refresh_token,
  };
};

describe("liste des IA autorisées d'un compte (ADR 0064 §3)", () => {
  it("donne chaque IA consentie avec son nom, l'hôte de sa redirection, son autorisation et sa dernière activité", () =>
    withIdentityApp(async (app, db) => {
      const claude = await obtainAccessToken(app);
      await backdateRefreshToken(db, claude.refreshToken);
      await refreshOnce(app, claude);
      const chatGpt = await authorizeAnotherAi(app, {
        browser: claude.browser,
        clientName: "ChatGPT",
      });

      const authorizedAis = await authorizedAisOf(claude.browser);

      expect(authorizedAis.toSorted((a, b) => a.clientId.localeCompare(b.clientId))).toEqual(
        [
          {
            clientId: chatGpt.clientId,
            name: "ChatGPT",
            redirectHost: "localhost:33418",
            authorizedAt: await consentDateOf(db, chatGpt.clientId),
            lastActivityAt: await latestRefreshOf(db, {
              ...claude,
              ...chatGpt,
            }),
          },
          {
            clientId: claude.clientId,
            name: "Claude Code",
            redirectHost: "localhost:33418",
            authorizedAt: await consentDateOf(db, claude.clientId),
            lastActivityAt: await latestRefreshOf(db, claude),
          },
        ].toSorted((a, b) => a.clientId.localeCompare(b.clientId)),
      );
    }));

  it("rend le nom choisi par le client comme un texte, tronqué", () =>
    withIdentityApp(async (app) => {
      const ai = await obtainAccessToken(app);
      const { clientId } = await authorizeAnotherAi(app, {
        browser: ai.browser,
        clientName: `<img src=x onerror=alert(1)>${"x".repeat(80)}`,
      });

      const hostile = (await authorizedAisOf(ai.browser)).find(
        (listed) => listed.clientId === clientId,
      );

      expect(hostile?.name).toBe(`<img src=x onerror=alert(1)>${"x".repeat(31)}…`);
    }));

  it("une IA dont la chaîne est coupée par une déconnexion reste listée, sans activité", () =>
    withIdentityApp(async (app) => {
      const ai = await obtainAccessToken(app);
      await ai.browser.postJson("/auth/sign-out", {});

      const authorizedAis = await authorizedAisOf(await signIn(app));

      expect(authorizedAis).toEqual([
        expect.objectContaining({
          clientId: ai.clientId,
          lastActivityAt: null,
        }),
      ]);
    }));

  it("après l'expiration et la suppression de la session web, la dernière activité est le dernier rafraîchissement de l'IA", () =>
    withIdentityApp(async (app, db) => {
      const ai = await obtainAccessToken(app);
      await backdateRefreshToken(db, ai.refreshToken);
      await expireWebSessions(db, ai.userId);
      await deleteWebSessions(db, ai.userId);
      const refreshed = await refreshTokens(app, ai);

      const [listed] = await authorizedAisOf(await signIn(app));

      expect(refreshed.status).toBe(200);
      expect(await sessionIdsOfChain(db, ai)).not.toContain(null);
      expect(listed?.lastActivityAt).toBe(await latestRefreshOf(db, ai));
      expect(listed?.lastActivityAt).not.toBeNull();
    }));

  it("une IA en double dans les consentements n'apparaît qu'une fois, autorisée à la première date", () =>
    withIdentityApp(async (app, db) => {
      const ai = await obtainAccessToken(app);
      const firstConsent = await consentDateOf(db, ai.clientId);
      await seedDuplicateConsent(db, ai.clientId);

      const authorizedAis = await authorizedAisOf(ai.browser);

      expect(authorizedAis).toEqual([
        expect.objectContaining({
          clientId: ai.clientId,
          authorizedAt: firstConsent,
        }),
      ]);
    }));

  it("une IA retirée disparaît de la liste", () =>
    withIdentityApp(async (app) => {
      const withdrawn = await obtainAccessToken(app);
      const kept = await authorizeAnotherAi(app, {
        browser: withdrawn.browser,
        clientName: "ChatGPT",
      });

      await withdrawn.browser.callApi(`${AUTHORIZED_AIS}/${withdrawn.clientId}`, {
        method: "DELETE",
      });

      expect((await authorizedAisOf(withdrawn.browser)).map(({ clientId }) => clientId)).toEqual([
        kept.clientId,
      ]);
    }));

  it("ne donne pas les IA des autres utilisateurs", () =>
    withIdentityApp(async (app) => {
      const ada = await obtainAccessToken(app);
      const grace = await obtainAccessToken(app, { user: GRACE });

      expect((await authorizedAisOf(grace.browser)).map(({ clientId }) => clientId)).toEqual([
        grace.clientId,
      ]);
      expect((await authorizedAisOf(ada.browser)).map(({ clientId }) => clientId)).toEqual([
        ada.clientId,
      ]);
    }));

  it("donne une liste vide à un compte sans IA autorisée", () =>
    withIdentityApp(async (app) => {
      await obtainAccessToken(app);
      await signUp(app, makeClientIp(), GRACE);

      expect(await authorizedAisOf(await signIn(app, GRACE))).toEqual([]);
    }));
});

describe("la liste n'accepte que le cookie de session (ADR 0064 §2)", () => {
  it("refuse la liste demandée par le jeton d'accès d'une IA", () =>
    withIdentityApp(async (app) => {
      const ai = await obtainAccessToken(app);

      const response = await app.request(`${BASE_URL}${AUTHORIZED_AIS}`, {
        headers: { authorization: `Bearer ${ai.accessToken}`, origin: WEB_URL },
      });

      expect(response.status).toBe(403);
    }));

  it("refuse la liste sans session", () =>
    withIdentityApp(async (app) => {
      const response = await app.request(`${BASE_URL}${AUTHORIZED_AIS}`, {
        headers: { origin: WEB_URL },
      });

      expect(response.status).toBe(401);
    }));
});
