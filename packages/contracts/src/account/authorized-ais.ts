import { z } from "zod";

export const AuthorizedAiOutput = z.looseObject({
  clientId: z.string(),
  name: z.string().nullable(),
  redirectHost: z.string().nullable(),
  authorizedAt: z.iso.datetime(),
  lastActivityAt: z.iso.datetime().nullable(),
});

export const AuthorizedAisOutput = z.looseObject({
  authorizedAis: z.array(AuthorizedAiOutput),
});
