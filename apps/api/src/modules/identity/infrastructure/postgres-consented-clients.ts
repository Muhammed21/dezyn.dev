import { and, desc, eq, gte, isNotNull, max, min, notExists } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import type { PostgresDatabase } from "#db";
import type { Clock } from "#platform/clock.ts";
import { schema } from "@repo/db";

import type { ConsentedClients } from "../application/authorized-ais.ts";
import { cutChains } from "./postgres-refresh-chains.ts";

const {
  identityOAuthConsent: consent,
  identityOAuthClient: client,
  identityOAuthRefreshToken: refreshToken,
} = schema;

const cutToken = alias(refreshToken, "cut_token");

const lastActivityOf = async (db: PostgresDatabase, userId: string) => {
  const cutSinceIssue = db.orm
    .select({ id: cutToken.id })
    .from(cutToken)
    .where(
      and(
        eq(cutToken.userId, refreshToken.userId),
        eq(cutToken.clientId, refreshToken.clientId),
        eq(cutToken.sessionId, refreshToken.sessionId),
        gte(cutToken.cutAt, refreshToken.createdAt),
      ),
    );
  const rows = await db.orm
    .select({ clientId: refreshToken.clientId, at: max(refreshToken.createdAt) })
    .from(refreshToken)
    .where(
      and(
        eq(refreshToken.userId, userId),
        isNotNull(refreshToken.sessionId),
        notExists(cutSinceIssue),
      ),
    )
    .groupBy(refreshToken.clientId);
  return new Map(rows.map(({ clientId, at }) => [clientId, at ?? undefined]));
};

export const postgresConsentedClients = (db: PostgresDatabase, clock: Clock): ConsentedClients => ({
  ofUser: async (userId) => {
    const authorizedAt = min(consent.createdAt);
    const consented = await db.orm
      .select({
        clientId: consent.clientId,
        name: client.name,
        redirectUris: client.redirectUris,
        authorizedAt,
      })
      .from(consent)
      .innerJoin(client, eq(client.clientId, consent.clientId))
      .where(eq(consent.userId, userId))
      .groupBy(consent.clientId, client.name, client.redirectUris)
      .orderBy(desc(authorizedAt), consent.clientId);
    const lastActivity = await lastActivityOf(db, userId);
    return consented.flatMap(({ authorizedAt: at, ...rest }) =>
      at === null
        ? []
        : [{ ...rest, authorizedAt: at, lastActivityAt: lastActivity.get(rest.clientId) }],
    );
  },
  withdraw: ({ userId, clientId }) =>
    db.orm.transaction(async (tx) => {
      const couple = and(eq(consent.userId, userId), eq(consent.clientId, clientId));
      await tx.delete(consent).where(couple);
      await cutChains({
        db: tx,
        chains: and(eq(refreshToken.userId, userId), eq(refreshToken.clientId, clientId)),
        at: clock(),
      });
    }),
});
