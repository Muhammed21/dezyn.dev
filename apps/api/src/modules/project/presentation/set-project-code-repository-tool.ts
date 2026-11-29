import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

import type { Execution } from "#platform/idempotency.ts";
import { IdempotencyKeyArgument, type McpCall } from "#platform/mcp.ts";
import {
  idempotentProjectCall,
  isServerFailure,
  RECORD_FAILURE_TEXT,
  type RecordFailure,
  type RecordProjectCall,
} from "#platform/project-call.ts";
import {
  type CodeRepository,
  CodeRepositoryInput,
  CodeRepositoryOutput,
  Uuid,
} from "@repo/contracts";
import { err, type Result } from "@repo/result";

import type { ProjectUseCases } from "../application/project-use-cases.ts";
import type { CodeRepositoryFailure } from "../application/set-code-repository.ts";

type InvalidTarget = { readonly code: "invalid_target"; readonly issues: readonly string[] };

type SetFailure = RecordFailure | CodeRepositoryFailure | InvalidTarget;

const INVALID_CODE_REPOSITORY_TEXT =
  "codeRepository : Dépôt GitHub, chemin relatif vers un fichier .json et branche attendus";

const errorTextOf = (failure: SetFailure): string => {
  if (typeof failure !== "string") {
    return failure.issues.join("\n");
  }
  if (failure === "invalid_code_repository") {
    return INVALID_CODE_REPOSITORY_TEXT;
  }
  return RECORD_FAILURE_TEXT[failure];
};

const SetCodeRepositoryOutput = z.looseObject({
  codeRepository: CodeRepositoryOutput.nullable(),
});

export const registerSetProjectCodeRepository =
  ({
    setCodeRepository,
    recordProjectCall,
  }: Pick<ProjectUseCases, "setCodeRepository"> & {
    readonly recordProjectCall: RecordProjectCall;
  }) =>
  (server: McpServer, call: McpCall) => {
    const { identity, correlationId } = call;
    const projectCall = idempotentProjectCall({ recordProjectCall, call });
    const set = async ({
      projectId,
      codeRepository,
    }: {
      readonly projectId: string;
      readonly codeRepository?: unknown;
    }): Promise<Execution<CallToolResult>> => {
      const result = await recordProjectCall({
        tool: "set_project_code_repository",
        projectId,
        userId: identity.userId,
        clientId: identity.clientId,
        correlationId,
        input: { codeRepository },
        run: async (): Promise<
          Result<CodeRepository | null, CodeRepositoryFailure | InvalidTarget>
        > => {
          const parsed = CodeRepositoryInput.safeParse({ codeRepository });
          if (!parsed.success) {
            return err({
              code: "invalid_target",
              issues: parsed.error.issues.map(
                ({ path, message }) => `${path.join(".")} : ${message}`,
              ),
            });
          }
          return setCodeRepository({
            projectId,
            userId: identity.userId,
            clientId: identity.clientId,
            codeRepository: parsed.data.codeRepository,
            correlationId,
          });
        },
      });
      if (!result.ok) {
        return {
          response: { content: [{ type: "text", text: errorTextOf(result.error) }], isError: true },
          memorable: !isServerFailure(result.error),
        };
      }
      const output = { codeRepository: result.value };
      return {
        response: {
          content: [{ type: "text", text: JSON.stringify(output) }],
          structuredContent: output,
        },
        memorable: true,
      };
    };
    server.registerTool(
      "set_project_code_repository",
      {
        description:
          "Renseigne, modifie ou retire le dépôt de code d'un projet, la cible de sa PR de tokens : codeRepository vaut { url, path, branch } ou null pour le retirer. url est le lien d'un dépôt GitHub (https://github.com/<propriétaire>/<dépôt>), path le chemin relatif du fichier de tokens .json dans ce dépôt (lettres, chiffres, . _ - entre les /, sans segment .. ni tiret initial, 255 caractères au plus), branch la branche de base (lettres, chiffres, . _ - et /, sans tiret initial, 255 caractères au plus). Un projet a au plus un dépôt de code ; la cible remplace la précédente. Rend le dépôt enregistré (lien, nom complet propriétaire/dépôt, chemin, branche). list_projects le rend avec chaque projet. dezyn n'appelle jamais ce dépôt.",
        inputSchema: {
          projectId: Uuid,
          codeRepository: z
            .unknown()
            .optional()
            .describe(
              "Cible { url, path, branch } (trois textes), ou null pour retirer le dépôt de code.",
            ),
          idempotencyKey: IdempotencyKeyArgument,
        },
        outputSchema: SetCodeRepositoryOutput,
      },
      async (args) =>
        projectCall({
          tool: "set_project_code_repository",
          args,
          input: { codeRepository: args.codeRepository },
          run: () => set(args),
        }),
    );
  };
