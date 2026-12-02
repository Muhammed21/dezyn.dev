import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";

import type { HistoryUseCases } from "#modules/history/application/history-use-cases.ts";
import { historyRoutes } from "#modules/history/presentation/history-routes.ts";
import { registerReadHistory } from "#modules/history/presentation/read-history-tool.ts";
import type { Auth } from "#modules/identity/application/auth.ts";
import type { AuthorizedAiUseCases } from "#modules/identity/application/authorized-ais.ts";
import type { AccountUseCases } from "#modules/identity/application/delete-account.ts";
import { accountRoutes } from "#modules/identity/presentation/account-routes.ts";
import { authPages } from "#modules/identity/presentation/auth-pages.ts";
import { CONSENT_PATH, LOGIN_PATH } from "#modules/identity/presentation/pages.ts";
import { registerWhoami } from "#modules/identity/presentation/whoami-tool.ts";
import type { ProjectUseCases } from "#modules/project/application/project-use-cases.ts";
import { registerListProjects } from "#modules/project/presentation/list-projects-tool.ts";
import { projectEventsRoutes } from "#modules/project/presentation/project-events-routes.ts";
import { projectRoutes, projectsRoutes } from "#modules/project/presentation/projects-routes.ts";
import { registerSetProjectCodeRepository } from "#modules/project/presentation/set-project-code-repository-tool.ts";
import { registerSetProjectFigmaFile } from "#modules/project/presentation/set-project-figma-file-tool.ts";
import type { ProposalUseCases } from "#modules/proposal/application/proposal-use-cases.ts";
import { registerDeleteTokens } from "#modules/proposal/presentation/delete-tokens-tool.ts";
import { registerProposalBatchTools } from "#modules/proposal/presentation/proposal-batch-tools.ts";
import {
  projectBatchesRoutes,
  reviewRoutes,
} from "#modules/proposal/presentation/review-routes.ts";
import { registerWriteTokens } from "#modules/proposal/presentation/write-tokens-tool.ts";
import type { RecipeUseCases } from "#modules/recipe/application/recipe-use-cases.ts";
import { registerRecipePrompts } from "#modules/recipe/presentation/recipe-prompts.ts";
import type { SpaceUseCases } from "#modules/space/application/spaces.ts";
import type { Action, ProjectAccess } from "#modules/space/contracts/membership.ts";
import { invitationsRoutes } from "#modules/space/presentation/invitations-routes.ts";
import { registerListSpaces } from "#modules/space/presentation/list-spaces-tool.ts";
import { spacesRoutes } from "#modules/space/presentation/spaces-routes.ts";
import type { SubscriptionUseCases } from "#modules/subscription/application/subscription-use-cases.ts";
import {
  subscriptionRoutes,
  polarWebhookRoutes,
} from "#modules/subscription/presentation/subscription-routes.ts";
import type { TokenUseCases } from "#modules/token/application/token-use-cases.ts";
import { registerCheckContrast } from "#modules/token/presentation/check-contrast-tool.ts";
import { registerDeclareFigmaStates } from "#modules/token/presentation/declare-figma-states-tool.ts";
import { registerExportTokens } from "#modules/token/presentation/export-tokens-tool.ts";
import { registerReadTokens } from "#modules/token/presentation/read-tokens-tool.ts";
import { tokensRoutes } from "#modules/token/presentation/tokens-routes.ts";
import { type AuthenticatedEnv, requireAccessToken } from "#platform/access-token.ts";
import type { Database } from "#platform/database.ts";
import type { AppEnv } from "#platform/http.ts";
import type { Idempotent } from "#platform/idempotency.ts";
import { idempotentRequest, type Replayable } from "#platform/idempotent-request.ts";
import { errorDetails, type LogSink } from "#platform/logging.ts";
import { mcpEndpoint } from "#platform/mcp.ts";
import { type MemberEnv, requireMember, requireWebOrigin } from "#platform/member-identity.ts";
import { clientProblem, INTERNAL_ERROR, problemResponse } from "#platform/problem.ts";
import { requestContext } from "#platform/request-context.ts";
import { serverTiming } from "#platform/server-timing.ts";
import { webCors } from "#platform/web-cors.ts";
import { Uuid } from "@repo/contracts";

const MAX_BODY_BYTES = 1024 * 1024;

type ProjectOf = (id: string) => Promise<string | undefined>;

const itself: ProjectOf = async (projectId) => projectId;

const allowedOnProject =
  ({
    projectAccess,
    action,
    param = "projectId",
    projectOf = itself,
  }: {
    readonly projectAccess: ProjectAccess;
    readonly action: Action;
    readonly param?: string;
    readonly projectOf?: ProjectOf;
  }): Replayable =>
  async (c) => {
    const id = Uuid.safeParse(c.req.param(param)).data;
    const projectId = id === undefined ? undefined : await projectOf(id);
    if (projectId === undefined) {
      return false;
    }
    const project = await projectAccess({ projectId, userId: c.get("identity").userId, action });
    return project !== undefined;
  };

const allowedInSpace =
  (spaces: SpaceUseCases, action: Action): Replayable =>
  async (c) => {
    const spaceId = Uuid.safeParse(c.req.param("spaceId")).data;
    return (
      spaceId !== undefined &&
      spaces.allowedInSpace({ spaceId, userId: c.get("identity").userId, action })
    );
  };

const memberOfInvitedSpace =
  (spaces: SpaceUseCases): Replayable =>
  async (c) => {
    const spaceId = await spaces.invitedSpaceOf(c.req.param("token") ?? "");
    return (
      spaceId !== undefined &&
      spaces.allowedInSpace({ spaceId, userId: c.get("identity").userId, action: "space.read" })
    );
  };

const unavailable = (c: Context<AppEnv>) =>
  problemResponse(c, { type: "about:blank", title: "Service indisponible", status: 503 });

export const createApp = ({
  webUrl,
  db,
  auth,
  log,
  account,
  spaces,
  subscriptions,
  projects,
  history,
  tokens,
  proposals,
  recipes,
  idempotent,
  projectAccess,
  serverTiming: timed = false,
}: {
  readonly webUrl: string;
  readonly db: Database;
  readonly auth: Auth;
  readonly log: LogSink;
  readonly account: AccountUseCases & AuthorizedAiUseCases;
  readonly spaces: SpaceUseCases;
  readonly subscriptions: SubscriptionUseCases;
  readonly projects: ProjectUseCases;
  readonly history: HistoryUseCases;
  readonly tokens: TokenUseCases;
  readonly proposals: ProposalUseCases;
  readonly recipes: RecipeUseCases;
  readonly idempotent: Idempotent;
  readonly projectAccess: ProjectAccess;
  readonly serverTiming?: boolean;
}) => {
  const app = new Hono<AppEnv>();

  if (timed) {
    app.use(serverTiming({ db, untimedPaths: ["/auth/", LOGIN_PATH, CONSENT_PATH] }));
  }
  app.use(requestContext(log));
  app.use(
    bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: (c) =>
        problemResponse(c, {
          type: "about:blank",
          title: "Corps de requête trop volumineux",
          status: 413,
        }),
    }),
  );

  app.use("/v1/*", webCors(webUrl));
  app.use("/auth/*", webCors(webUrl));
  app.on(["GET", "POST"], "/auth/*", (c) => auth.handle(c.req.raw));
  app.route("/", authPages({ auth, baseURL: auth.baseURL }));
  const resourceMetadataUrl = new URL("/.well-known/oauth-protected-resource/v1", auth.baseURL)
    .href;
  const mcp = new Hono<AuthenticatedEnv>().use(
    requireAccessToken({ verifyAccessToken: auth.verifyAccessToken, resourceMetadataUrl }),
  );
  const v1 = new Hono<MemberEnv>().use(
    requireMember({
      sessionOf: auth.sessionOf,
      verifyAccessToken: auth.verifyAccessToken,
      resourceMetadataUrl,
      webUrl,
    }),
  );
  const registerSpaceTools = registerListSpaces(spaces);
  const registerProjectTools = registerListProjects(projects);
  const registerFigmaFileTools = registerSetProjectFigmaFile({
    setFigmaFile: projects.setFigmaFile,
    recordProjectCall: history.recordProjectCall,
  });
  const registerCodeRepositoryTools = registerSetProjectCodeRepository({
    setCodeRepository: projects.setCodeRepository,
    recordProjectCall: history.recordProjectCall,
  });
  const registerHistoryTools = registerReadHistory(history);
  const registerTokenTools = registerReadTokens({
    readTokens: tokens.readTokens,
    pendingProposalsOf: proposals.pendingProposalsOf,
    recordProjectCall: history.recordProjectCall,
  });
  const registerExportTools = registerExportTokens({
    exportTokens: tokens.exportTokens,
    recordProjectCall: history.recordProjectCall,
  });
  const registerContrastTools = registerCheckContrast({
    checkContrast: tokens.checkContrast,
    recordProjectCall: history.recordProjectCall,
  });
  const registerFigmaTools = registerDeclareFigmaStates({
    declareFigmaStates: tokens.declareFigmaStates,
    recordProjectCall: history.recordProjectCall,
  });
  const registerProposalTools = registerWriteTokens({
    writeTokens: proposals.writeTokens,
    recordProjectCall: history.recordProjectCall,
  });
  const registerDeletionTools = registerDeleteTokens({
    deleteTokens: proposals.deleteTokens,
    recordProjectCall: history.recordProjectCall,
  });
  const registerBatchTools = registerProposalBatchTools({
    openBatch: proposals.openBatch,
    closeBatch: proposals.closeBatch,
    recordProjectCall: history.recordProjectCall,
  });
  const registerRecipes = registerRecipePrompts({
    ...recipes,
    recordProjectCall: history.recordProjectCall,
  });
  mcp.post(
    "/",
    mcpEndpoint({
      idempotent,
      registerTools: (server, call) => {
        registerWhoami(server, call);
        registerSpaceTools(server, call);
        registerProjectTools(server, call);
        registerFigmaFileTools(server, call);
        registerCodeRepositoryTools(server, call);
        registerHistoryTools(server, call);
        registerTokenTools(server, call);
        registerExportTools(server, call);
        registerContrastTools(server, call);
        registerFigmaTools(server, call);
        registerProposalTools(server, call);
        registerDeletionTools(server, call);
        registerBatchTools(server, call);
        registerRecipes(server, call);
      },
    }),
  );
  v1.post(
    "/spaces/:spaceId/projects",
    idempotentRequest({ idempotent, replayable: allowedInSpace(spaces, "project.create") }),
  );
  v1.post(
    "/spaces/:spaceId/invitations",
    idempotentRequest({ idempotent, replayable: allowedInSpace(spaces, "member.invite") }),
  );
  v1.route("/account", accountRoutes({ ...account, verifyPassword: auth.verifyPassword }));
  v1.route("/spaces", spacesRoutes(spaces));
  v1.route("/spaces", subscriptionRoutes(subscriptions));
  v1.route("/spaces", projectsRoutes(projects));
  v1.use("/projects/:projectId/events", requireWebOrigin(webUrl));
  v1.route("/projects", projectRoutes(projects));
  v1.route("/projects", projectEventsRoutes(projects));
  v1.route("/projects", historyRoutes(history));
  v1.post(
    "/projects/:projectId/tokens",
    idempotentRequest({
      idempotent,
      replayable: allowedOnProject({ projectAccess, action: "token.create" }),
    }),
  );
  v1.post(
    "/projects/:projectId/tokens/import",
    idempotentRequest({
      idempotent,
      replayable: allowedOnProject({ projectAccess, action: "token.create" }),
    }),
  );
  v1.post(
    "/projects/:projectId/modes",
    idempotentRequest({
      idempotent,
      replayable: allowedOnProject({ projectAccess, action: "mode.create" }),
    }),
  );
  v1.delete(
    "/projects/:projectId/tokens/:name",
    idempotentRequest({
      idempotent,
      replayable: allowedOnProject({ projectAccess, action: "token.delete" }),
    }),
  );
  v1.route("/projects", tokensRoutes(tokens));
  v1.route("/projects", projectBatchesRoutes(proposals));
  const reviewIdempotency = (param: string, projectOf: ProjectOf) =>
    idempotentRequest({
      idempotent,
      replayable: allowedOnProject({ projectAccess, action: "proposal.review", param, projectOf }),
    });
  v1.post(
    "/proposals/:proposalId/validate",
    reviewIdempotency("proposalId", proposals.projectOfProposal),
  );
  v1.post(
    "/proposals/:proposalId/reject",
    reviewIdempotency("proposalId", proposals.projectOfProposal),
  );
  v1.post(
    "/proposal-batches/:batchId/validate",
    reviewIdempotency("batchId", proposals.projectOfBatch),
  );
  v1.route("/", reviewRoutes(proposals));
  v1.post(
    "/invitations/:token/accept",
    idempotentRequest({ idempotent, replayable: memberOfInvitedSpace(spaces) }),
  );
  v1.route("/invitations", invitationsRoutes(spaces));
  app.route("/webhooks/polar", polarWebhookRoutes(subscriptions));
  app.route("/v1/mcp", mcp);
  app.route("/v1", v1);
  app.get("/.well-known/oauth-authorization-server", (c) =>
    auth.authorizationServerMetadata(c.req.raw),
  );
  app.get("/.well-known/oauth-authorization-server/auth", (c) =>
    auth.authorizationServerMetadata(c.req.raw),
  );
  app.get("/.well-known/oauth-protected-resource", (c) =>
    auth.protectedResourceMetadata(c.req.raw),
  );
  app.get("/.well-known/oauth-protected-resource/v1", (c) =>
    auth.protectedResourceMetadata(c.req.raw),
  );

  app.get("/health", async (c) => {
    try {
      await db.ping();
    } catch {
      return unavailable(c);
    }
    const signingKey = await auth.checkSigningKey();
    if (!signingKey.ok) {
      log({
        level: "error",
        msg: "signing key unusable",
        correlationId: c.get("correlationId"),
      });
      return unavailable(c);
    }
    return c.json({ status: "ok" });
  });

  app.notFound((c) =>
    problemResponse(c, { type: "about:blank", title: "Ressource introuvable", status: 404 }),
  );

  app.onError((error, c) => {
    const problem = clientProblem(error);
    if (problem !== undefined) {
      return problemResponse(c, problem);
    }
    log({
      level: "error",
      msg: "unhandled",
      correlationId: c.get("correlationId"),
      ...errorDetails(error),
    });
    return problemResponse(c, INTERNAL_ERROR);
  });

  return app;
};
