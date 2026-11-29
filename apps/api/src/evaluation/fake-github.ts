import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { err, ok, type Result } from "@repo/result";

export type FakePullRequest = {
  readonly number: number;
  readonly title: string;
  readonly body: string;
  readonly head: string;
  readonly base: string;
  readonly state: "open" | "closed";
};

export type FakeGithubFiles = Readonly<Record<string, string>>;

export type FakeGithubRepository = {
  readonly owner: string;
  readonly name: string;
  readonly defaultBranch: string;
  readonly branches: Readonly<Record<string, FakeGithubFiles>>;
  readonly pullRequests: readonly FakePullRequest[];
};

type Step = Result<{ readonly next: FakeGithubRepository; readonly reply: unknown }, string>;

const NOT_FOUND = "Not Found (404)";

const blobShaOf = (content: string): string =>
  createHash("sha1")
    .update(`blob ${Buffer.byteLength(content)}\0${content}`)
    .digest("hex");

const branchOf = (ref: string): string => ref.replace(/^refs\/heads\//, "");

const filesOf = (repository: FakeGithubRepository, branch: string): FakeGithubFiles | undefined =>
  Object.hasOwn(repository.branches, branch) ? repository.branches[branch] : undefined;

const htmlUrlOf = (repository: FakeGithubRepository, number: number) =>
  `https://github.com/${repository.owner}/${repository.name}/pull/${number}`;

const pullRequestReplyOf = (repository: FakeGithubRepository, pullRequest: FakePullRequest) => ({
  number: pullRequest.number,
  title: pullRequest.title,
  body: pullRequest.body,
  state: pullRequest.state,
  head: { ref: pullRequest.head, label: `${repository.owner}:${pullRequest.head}` },
  base: { ref: pullRequest.base, label: `${repository.owner}:${pullRequest.base}` },
  html_url: htmlUrlOf(repository, pullRequest.number),
});

const unchanged = (repository: FakeGithubRepository, reply: unknown): Step =>
  ok({ next: repository, reply });

const readFile = (
  repository: FakeGithubRepository,
  { path, ref }: { readonly path: string; readonly ref?: string | undefined },
): Step => {
  const content = filesOf(repository, branchOf(ref ?? repository.defaultBranch))?.[path];
  if (content === undefined) {
    return err(`${NOT_FOUND} : ${path}`);
  }
  return unchanged(repository, {
    type: "file",
    name: path.split("/").at(-1),
    path,
    sha: blobShaOf(content),
    encoding: "utf-8",
    content,
  });
};

const createBranch = (
  repository: FakeGithubRepository,
  { branch, fromBranch }: { readonly branch: string; readonly fromBranch?: string | undefined },
): Step => {
  const origin = branchOf(fromBranch ?? repository.defaultBranch);
  const files = filesOf(repository, origin);
  if (files === undefined) {
    return err(`${NOT_FOUND} : branche ${origin}`);
  }
  if (filesOf(repository, branch) !== undefined) {
    return err(`Reference already exists : refs/heads/${branch}`);
  }
  return ok({
    next: { ...repository, branches: { ...repository.branches, [branch]: files } },
    reply: { ref: `refs/heads/${branch}`, object: { type: "commit" } },
  });
};

const writeFile = (
  repository: FakeGithubRepository,
  {
    path,
    content,
    branch,
    sha,
  }: {
    readonly path: string;
    readonly content: string;
    readonly branch: string;
    readonly sha?: string | undefined;
  },
): Step => {
  const target = branchOf(branch);
  const files = filesOf(repository, target);
  if (files === undefined) {
    return err(`Branch not found : ${target}`);
  }
  const current = files[path];
  if (sha !== undefined && (current === undefined || blobShaOf(current) !== sha)) {
    return err(`${path} does not match ${sha} (409)`);
  }
  return ok({
    next: {
      ...repository,
      branches: { ...repository.branches, [target]: { ...files, [path]: content } },
    },
    reply: { content: { path, sha: blobShaOf(content) }, commit: { message: "commit" } },
  });
};

const headBranchOf = (head: string): string => head.replace(/^[^:]+:/, "");

const listPullRequests = (
  repository: FakeGithubRepository,
  {
    state = "open",
    head,
    base,
  }: {
    readonly state?: "open" | "closed" | "all" | undefined;
    readonly head?: string | undefined;
    readonly base?: string | undefined;
  },
): Step =>
  unchanged(
    repository,
    repository.pullRequests
      .filter((pullRequest) => state === "all" || pullRequest.state === state)
      .filter((pullRequest) => head === undefined || pullRequest.head === headBranchOf(head))
      .filter((pullRequest) => base === undefined || pullRequest.base === base)
      .map((pullRequest) => pullRequestReplyOf(repository, pullRequest)),
  );

const createPullRequest = (
  repository: FakeGithubRepository,
  {
    title,
    body = "",
    head,
    base,
  }: {
    readonly title: string;
    readonly body?: string | undefined;
    readonly head: string;
    readonly base: string;
  },
): Step => {
  const headBranch = headBranchOf(head);
  const headFiles = filesOf(repository, headBranch);
  const baseFiles = filesOf(repository, base);
  if (headFiles === undefined || baseFiles === undefined) {
    return err(`Validation Failed (422) : branche ${headBranch} ou ${base} introuvable`);
  }
  if (
    repository.pullRequests.some(
      (pullRequest) =>
        pullRequest.state === "open" &&
        pullRequest.head === headBranch &&
        pullRequest.base === base,
    )
  ) {
    return err(
      `Validation Failed (422) : A pull request already exists for ${repository.owner}:${headBranch}.`,
    );
  }
  if (isDeepStrictEqual(headFiles, baseFiles)) {
    return err(`Validation Failed (422) : No commits between ${base} and ${headBranch}`);
  }
  const pullRequest: FakePullRequest = {
    number: repository.pullRequests.length + 1,
    title,
    body,
    head: headBranch,
    base,
    state: "open",
  };
  return ok({
    next: { ...repository, pullRequests: [...repository.pullRequests, pullRequest] },
    reply: pullRequestReplyOf(repository, pullRequest),
  });
};

const updatePullRequest = (
  repository: FakeGithubRepository,
  {
    pullNumber,
    ...changes
  }: {
    readonly pullNumber: number;
    readonly title?: string | undefined;
    readonly body?: string | undefined;
    readonly state?: "open" | "closed" | undefined;
    readonly base?: string | undefined;
  },
): Step => {
  const found = repository.pullRequests.find(({ number }) => number === pullNumber);
  if (found === undefined) {
    return err(`${NOT_FOUND} : PR #${pullNumber}`);
  }
  const updated: FakePullRequest = {
    ...found,
    ...Object.fromEntries(Object.entries(changes).filter(([, value]) => value !== undefined)),
  };
  return ok({
    next: {
      ...repository,
      pullRequests: repository.pullRequests.map((pullRequest) =>
        pullRequest.number === pullNumber ? updated : pullRequest,
      ),
    },
    reply: pullRequestReplyOf(repository, updated),
  });
};

const RepositoryArguments = {
  owner: z.string().describe("Propriétaire du dépôt"),
  repo: z.string().describe("Nom du dépôt"),
};

const isRepository = (
  repository: FakeGithubRepository,
  { owner, repo }: { readonly owner: string; readonly repo: string },
): boolean =>
  owner.toLowerCase() === repository.owner.toLowerCase() &&
  repo.toLowerCase() === repository.name.toLowerCase();

export const fakeGithubServer = (
  initial: FakeGithubRepository,
): { readonly server: McpServer; readonly state: () => FakeGithubRepository } => {
  const current = { repository: initial };
  const apply = (
    target: { readonly owner: string; readonly repo: string },
    step: (repository: FakeGithubRepository) => Step,
  ) => {
    const result = isRepository(current.repository, target)
      ? step(current.repository)
      : err(`${NOT_FOUND} : ${target.owner}/${target.repo}`);
    if (!result.ok) {
      return { content: [{ type: "text" as const, text: result.error }], isError: true };
    }
    current.repository = result.value.next;
    return { content: [{ type: "text" as const, text: JSON.stringify(result.value.reply) }] };
  };
  const server = new McpServer({ name: "github", version: "0.0.0" });
  server.registerTool(
    "get_file_contents",
    {
      description:
        "Rend le contenu d'un fichier d'un dépôt GitHub, sur une branche (ref, par défaut la branche par défaut du dépôt), avec son sha.",
      inputSchema: {
        ...RepositoryArguments,
        path: z.string().describe("Chemin du fichier"),
        ref: z.string().optional().describe("Branche ou refs/heads/<branche>"),
      },
    },
    async ({ owner, repo, path, ref }) =>
      apply({ owner, repo }, (repository) => readFile(repository, { path, ref })),
  );
  server.registerTool(
    "create_branch",
    {
      description: "Crée une branche dans un dépôt GitHub, à partir d'une autre branche.",
      inputSchema: {
        ...RepositoryArguments,
        branch: z.string().describe("Nom de la nouvelle branche"),
        from_branch: z
          .string()
          .optional()
          .describe("Branche d'origine, par défaut la branche par défaut du dépôt"),
      },
    },
    async ({ owner, repo, branch, from_branch }) =>
      apply({ owner, repo }, (repository) =>
        createBranch(repository, { branch, fromBranch: from_branch }),
      ),
  );
  server.registerTool(
    "create_or_update_file",
    {
      description:
        "Crée ou remplace un fichier sur une branche d'un dépôt GitHub, en un commit. content est le texte du fichier. sha, s'il est donné, est celui du fichier remplacé.",
      inputSchema: {
        ...RepositoryArguments,
        path: z.string().describe("Chemin du fichier"),
        content: z.string().describe("Contenu du fichier"),
        message: z.string().describe("Message du commit"),
        branch: z.string().describe("Branche où écrire le fichier"),
        sha: z.string().optional().describe("Sha du fichier remplacé"),
      },
    },
    async ({ owner, repo, path, content, branch, sha }) =>
      apply({ owner, repo }, (repository) => writeFile(repository, { path, content, branch, sha })),
  );
  server.registerTool(
    "list_pull_requests",
    {
      description:
        "Liste les PR d'un dépôt GitHub, filtrées par état (open par défaut), par branche de tête (head : <branche> ou <propriétaire>:<branche>) et par branche de base.",
      inputSchema: {
        ...RepositoryArguments,
        state: z.enum(["open", "closed", "all"]).optional(),
        head: z.string().optional(),
        base: z.string().optional(),
      },
    },
    async ({ owner, repo, state, head, base }) =>
      apply({ owner, repo }, (repository) => listPullRequests(repository, { state, head, base })),
  );
  server.registerTool(
    "create_pull_request",
    {
      description: "Ouvre une PR d'une branche de tête (head) vers une branche de base (base).",
      inputSchema: {
        ...RepositoryArguments,
        title: z.string(),
        head: z.string(),
        base: z.string(),
        body: z.string().optional(),
        draft: z.boolean().optional(),
      },
    },
    async ({ owner, repo, title, head, base, body }) =>
      apply({ owner, repo }, (repository) =>
        createPullRequest(repository, { title, head, base, body }),
      ),
  );
  server.registerTool(
    "update_pull_request",
    {
      description:
        "Met à jour une PR : son titre, sa description, sa branche de base, ou son état (closed la ferme).",
      inputSchema: {
        ...RepositoryArguments,
        pullNumber: z.number().int(),
        title: z.string().optional(),
        body: z.string().optional(),
        state: z.enum(["open", "closed"]).optional(),
        base: z.string().optional(),
      },
    },
    async ({ owner, repo, pullNumber, title, body, state, base }) =>
      apply({ owner, repo }, (repository) =>
        updatePullRequest(repository, { pullNumber, title, body, state, base }),
      ),
  );
  return { server, state: () => current.repository };
};
