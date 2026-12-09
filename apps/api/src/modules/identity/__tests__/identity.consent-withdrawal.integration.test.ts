import { randomUUID } from "node:crypto";

import { eq, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import type { PostgresDatabase } from "#db";
import {
  type App,
  authorizeAgain,
  authorizeAnotherAi,
  BASE_URL,
  callMcp,
  GRACE,
  obtainAccessToken,
  refreshTokens,
  signIn,
  WEB_URL,
  withIdentityApp,
} from "#testing/authorization-flow.ts";
import { schema } from "@repo/db";

type Browser = Awaited<ReturnType<typeof signIn>>;

const { identitySession: session, identityOAuthConsent: consent } = schema;

const withdrawPath = (clientId: string) =>
  `/v1/account/authorized-ais/${encodeURIComponent(clientId)}`;

const withdrawAccess = ({
  browser,
  clientId,
  origin,
}: {
  browser: Browser;
  clientId: string;
  origin?: string;
}) => browser.callApi(withdrawPath(clientId), { method: "DELETE", origin });

const listTools = (app: App, { accessToken }: { readonly accessToken: string }) =>
  callMcp(app, { token: accessToken, method: "tools/list" });

const expireWebSessions = async (db: PostgresDatabase, userId: string) => {
  await db.orm
    .update(session)
    .set({ expiresAt: sql`now() - make_interval(secs => 1)` })
    .where(eq(session.userId, userId));
};

const consentsOf = (db: PostgresDatabase, userId: string) =>
  db.orm.select({ clientId: consent.clientId }).from(consent).where(eq(consent.userId, userId));

const seedDuplicateConsent = async (db: PostgresDatabase, userId: string) => {
  const [row] = await db.orm.select().from(consent).where(eq(consent.userId, userId));
  if (row === undefined) {
    throw new Error("aucun consentement à dupliquer");
  }
  await db.orm.insert(consent).values({ ...row, id: randomUUID() });
};

const untilNextSecond = () =>
  new Promise((resolve) => {
    setTimeout(resolve, 1_000 - (Date.now() % 1_000) + 10);
  });

describe("retrait de l'accès d'une IA depuis le compte (ADR 0064 §1 et §2)", () => {
  it("le jeton de l'IA retirée répond 401 invalid_token à l'appel suivant", () =>
    withIdentityApp(async (app) => {
      const ai = await obtainAccessToken(app);
      const before = await listTools(app, ai);

      const withdrawal = await withdrawAccess(ai);
      const after = await listTools(app, ai);

      expect([before.status, withdrawal.status, after.status]).toEqual([200, 204, 401]);
      expect(after.headers.get("www-authenticate")).toContain('error="invalid_token"');
    }));

  it("l'IA retirée ne peut plus rafraîchir ses jetons, une autre IA le peut encore", () =>
    withIdentityApp(async (app) => {
      const withdrawn = await obtainAccessToken(app);
      const other = await authorizeAnotherAi(app, {
        browser: withdrawn.browser,
        clientName: "ChatGPT",
      });

      await withdrawAccess(withdrawn);
      const refused = await refreshTokens(app, withdrawn);
      const kept = await refreshTokens(app, other);

      expect(refused.status).toBe(400);
      expect(await refused.json()).toMatchObject({ error: "invalid_grant" });
      expect(kept.status).toBe(200);
    }));

  it("retirer une IA laisse fonctionner les autres IA et la session du navigateur", () =>
    withIdentityApp(async (app) => {
      const withdrawn = await obtainAccessToken(app);
      const other = await authorizeAnotherAi(app, {
        browser: withdrawn.browser,
        clientName: "ChatGPT",
      });

      await withdrawAccess(withdrawn);
      const otherAi = await listTools(app, other);
      const webSession = await withdrawn.browser.get("/auth/get-session");

      expect(otherAi.status).toBe(200);
      expect(await webSession.json()).toMatchObject({ user: { id: withdrawn.userId } });
    }));

  it("le retrait coupe une IA autorisée depuis une session web déjà expirée", () =>
    withIdentityApp(async (app, db) => {
      const ai = await obtainAccessToken(app);
      await expireWebSessions(db, ai.userId);
      const expiredSession = await (await ai.browser.get("/auth/get-session")).json();
      const before = await listTools(app, ai);

      const withdrawal = await withdrawAccess({
        browser: await signIn(app),
        clientId: ai.clientId,
      });
      const mcp = await listTools(app, ai);
      const refresh = await refreshTokens(app, ai);

      expect(expiredSession).toBeNull();
      expect([before.status, withdrawal.status, mcp.status]).toEqual([200, 204, 401]);
      expect(refresh.status).toBe(400);
      expect(await refresh.json()).toMatchObject({ error: "invalid_grant" });
    }));

  it("après un retrait puis une réautorisation depuis la même session web, la nouvelle chaîne fonctionne et l'ancienne reste coupée", () =>
    withIdentityApp(async (app) => {
      const before = await obtainAccessToken(app);
      await withdrawAccess(before);
      await untilNextSecond();

      const after = await authorizeAgain(app, before);
      const newMcp = await listTools(app, after);
      const oldMcp = await listTools(app, before);
      const oldRefresh = await refreshTokens(app, before);
      const newRefresh = await refreshTokens(app, after);

      expect([newMcp.status, oldMcp.status]).toEqual([200, 401]);
      expect([oldRefresh.status, newRefresh.status]).toEqual([400, 200]);
    }));

  it("un second retrait répond de même et ne change rien", () =>
    withIdentityApp(async (app) => {
      const withdrawn = await obtainAccessToken(app);
      const other = await authorizeAnotherAi(app, {
        browser: withdrawn.browser,
        clientName: "ChatGPT",
      });
      await withdrawAccess(withdrawn);

      const again = await withdrawAccess(withdrawn);

      expect(again.status).toBe(204);
      expect(await again.text()).toBe("");
      expect((await listTools(app, other)).status).toBe(200);
    }));

  it.each([
    ["inconnu", "client-inconnu"],
    ["qui ressemble à une injection", "%00' OR 1=1 --"],
  ])("retirer un client %s répond comme un retrait et ne change rien", (_case, clientId) =>
    withIdentityApp(async (app, db) => {
      const ai = await obtainAccessToken(app);

      const withdrawal = await withdrawAccess({ browser: ai.browser, clientId });

      expect(withdrawal.status).toBe(204);
      expect(await consentsOf(db, ai.userId)).toEqual([{ clientId: ai.clientId }]);
      expect((await listTools(app, ai)).status).toBe(200);
    }),
  );

  it("retirer le client d'un autre utilisateur répond comme un client inconnu, sans toucher à son IA", () =>
    withIdentityApp(async (app, db) => {
      const ada = await obtainAccessToken(app);
      const grace = await obtainAccessToken(app, { user: GRACE });

      const withdrawal = await withdrawAccess({ browser: grace.browser, clientId: ada.clientId });

      expect(withdrawal.status).toBe(204);
      expect(await consentsOf(db, ada.userId)).toEqual([{ clientId: ada.clientId }]);
      expect((await listTools(app, ada)).status).toBe(200);
      expect((await refreshTokens(app, ada)).status).toBe(200);
    }));

  it("le retrait ne coupe pas la même IA autorisée par un autre utilisateur", () =>
    withIdentityApp(async (app) => {
      const ada = await obtainAccessToken(app);
      const grace = await obtainAccessToken(app, { user: GRACE });
      const graceOnAdaClient = await authorizeAgain(app, {
        browser: grace.browser,
        clientId: ada.clientId,
      });

      await withdrawAccess(ada);

      expect((await listTools(app, graceOnAdaClient)).status).toBe(200);
      expect((await refreshTokens(app, graceOnAdaClient)).status).toBe(200);
    }));

  it("supprime toutes les lignes de consentement du client, même en double", () =>
    withIdentityApp(async (app, db) => {
      const ai = await obtainAccessToken(app);
      await seedDuplicateConsent(db, ai.userId);

      await withdrawAccess(ai);

      expect(await consentsOf(db, ai.userId)).toEqual([]);
    }));
});

describe("les routes de consentement de better-auth sont désactivées (ADR 0064 §2)", () => {
  it.each(["/auth/oauth2/delete-consent", "/auth/oauth2/update-consent"])(
    "%s répond comme une route absente et ne retire rien",
    (path) =>
      withIdentityApp(async (app, db) => {
        const ai = await obtainAccessToken(app);
        const [row] = await db.orm
          .select({ id: consent.id })
          .from(consent)
          .where(eq(consent.userId, ai.userId));

        const response = await ai.browser.postJson(path, {
          id: row?.id,
          update: { scopes: ["offline_access"] },
        });

        expect([response.status, await response.text()]).toEqual([404, "Not Found"]);
        expect(await consentsOf(db, ai.userId)).toEqual([{ clientId: ai.clientId }]);
        expect((await listTools(app, ai)).status).toBe(200);
      }),
  );
});

describe("le retrait n'accepte que le cookie de l'app web (ADR 0064 §2, ADR 0044 §2)", () => {
  it("refuse un retrait venu d'une autre origine, sans rien couper", () =>
    withIdentityApp(async (app) => {
      const ai = await obtainAccessToken(app);

      const refused = await withdrawAccess({ ...ai, origin: "https://autre.dezyn.dev" });

      expect(refused.status).toBe(403);
      expect((await listTools(app, ai)).status).toBe(200);
    }));

  it("refuse un retrait par le jeton d'accès d'une IA", () =>
    withIdentityApp(async (app) => {
      const ai = await obtainAccessToken(app);

      const refused = await app.request(`${BASE_URL}${withdrawPath(ai.clientId)}`, {
        method: "DELETE",
        headers: { authorization: `Bearer ${ai.accessToken}` },
      });

      expect(refused.status).toBe(403);
      expect((await listTools(app, ai)).status).toBe(200);
    }));

  it("refuse un retrait sans session", () =>
    withIdentityApp(async (app) => {
      const ai = await obtainAccessToken(app);

      const refused = await app.request(`${BASE_URL}${withdrawPath(ai.clientId)}`, {
        method: "DELETE",
        headers: { origin: WEB_URL },
      });

      expect(refused.status).toBe(401);
      expect((await listTools(app, ai)).status).toBe(200);
    }));
});
