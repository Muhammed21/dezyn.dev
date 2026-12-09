export type AuthorizedAi = {
  readonly clientId: string;
  readonly name: string | undefined;
  readonly redirectHost: string | undefined;
  readonly authorizedAt: Date;
  readonly lastActivityAt: Date | undefined;
};

export type AuthorizedAiFailure = "unauthenticated" | "unavailable" | "invalid_response";
