import { and, eq, gte, isNull, type SQL } from "drizzle-orm";

import type { PostgresDatabase } from "#db";
import type { Clock } from "#platform/clock.ts";
import { schema } from "@repo/db";

const { identityOAuthRefreshToken: refreshToken } = schema;

export type RefreshChain = {
  readonly userId: string;
  readonly clientId: string;
  readonly sessionId: string;
};

export type IssuedInChain = RefreshChain & { readonly issuedAt: Date };

export interface RefreshChains {
  cutChainsOfSession(sessionId: string): Promise<void>;
  cutChainsOfUser(userId: string): Promise<void>;
  isCut(issued: IssuedInChain): Promise<boolean>;
}

export const cutChains = async ({
  db,
  chains,
  at,
}: {
  readonly db: Pick<PostgresDatabase["orm"], "update">;
  readonly chains: SQL | undefined;
  readonly at: Date;
}): Promise<void> => {
  await db
    .update(refreshToken)
    .set({ cutAt: at })
    .where(and(chains, isNull(refreshToken.cutAt)));
};

export const postgresRefreshChains = (db: PostgresDatabase, clock: Clock): RefreshChains => {
  const cut = (chains: SQL) => cutChains({ db: db.orm, chains, at: clock() });
  return {
    cutChainsOfSession: (sessionId) => cut(eq(refreshToken.sessionId, sessionId)),
    cutChainsOfUser: (userId) => cut(eq(refreshToken.userId, userId)),
    isCut: async ({ userId, clientId, sessionId, issuedAt }) => {
      const rows = await db.orm
        .select({ id: refreshToken.id })
        .from(refreshToken)
        .where(
          and(
            eq(refreshToken.userId, userId),
            eq(refreshToken.clientId, clientId),
            eq(refreshToken.sessionId, sessionId),
            gte(refreshToken.cutAt, issuedAt),
          ),
        )
        .limit(1);
      return rows.length > 0;
    },
  };
};
