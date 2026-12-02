import { displayedClientName, redirectHostOf } from "../domain/authorized-ai.ts";

export type ConsentedClient = {
  readonly clientId: string;
  readonly name: string | null;
  readonly redirectUris: readonly string[];
  readonly authorizedAt: Date;
  readonly lastActivityAt: Date | undefined;
};

export type AuthorizedAi = {
  readonly clientId: string;
  readonly name: string | null;
  readonly redirectHost: string | null;
  readonly authorizedAt: Date;
  readonly lastActivityAt: Date | undefined;
};

export type Withdrawal = { readonly userId: string; readonly clientId: string };

export interface ConsentedClients {
  ofUser(userId: string): Promise<readonly ConsentedClient[]>;
  withdraw(withdrawal: Withdrawal): Promise<void>;
}

export type AuthorizedAiUseCases = {
  readonly authorizedAisOf: (userId: string) => Promise<readonly AuthorizedAi[]>;
  readonly withdrawAuthorizedAi: (withdrawal: Withdrawal) => Promise<void>;
};

const authorizedAiOf = ({ name, redirectUris, ...client }: ConsentedClient): AuthorizedAi => ({
  ...client,
  name: displayedClientName(name),
  redirectHost: redirectHostOf(redirectUris),
});

export const authorizedAiUseCases = ({
  consentedClients,
}: {
  readonly consentedClients: ConsentedClients;
}): AuthorizedAiUseCases => ({
  authorizedAisOf: async (userId) => (await consentedClients.ofUser(userId)).map(authorizedAiOf),
  withdrawAuthorizedAi: (withdrawal) => consentedClients.withdraw(withdrawal),
});
