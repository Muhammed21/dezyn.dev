import { z } from "zod";

const MAX_PATH_LENGTH = 1024;

const MAX_BRANCH_LENGTH = 255;

const GITHUB_HOSTS: ReadonlySet<string> = new Set(["github.com", "www.github.com"]);

const GITHUB_OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;

const GITHUB_REPOSITORY = /^[A-Za-z0-9._-]{1,100}$/;

const isControlCode = (code: number): boolean => code < 0x20 || code === 0x7f;

const hasControlCharacter = (text: string): boolean =>
  Array.from({ length: text.length }, (_, index) => text.charCodeAt(index)).some(isControlCode);

export type CodeRepository = {
  readonly url: string;
  readonly fullName: string;
  readonly path: string;
  readonly branch: string;
};

type GitHubRepository = Pick<CodeRepository, "url" | "fullName">;

const isPlainGitHubUrl = (parsed: URL): boolean =>
  parsed.protocol === "https:" &&
  GITHUB_HOSTS.has(parsed.hostname) &&
  parsed.port === "" &&
  parsed.username === "" &&
  parsed.password === "" &&
  parsed.search === "" &&
  parsed.hash === "";

const repositoryNameOf = (segment: string): string =>
  segment.endsWith(".git") ? segment.slice(0, -".git".length) : segment;

export const gitHubRepositoryOf = (link: string): GitHubRepository | undefined => {
  const parsed = URL.parse(link);
  if (parsed === null || !isPlainGitHubUrl(parsed)) {
    return undefined;
  }
  const segments = parsed.pathname.replace(/\/$/, "").split("/");
  const [, owner = "", segment = "", ...rest] = segments;
  const repository = repositoryNameOf(segment);
  if (
    rest.length > 0 ||
    !GITHUB_OWNER.test(owner) ||
    !GITHUB_REPOSITORY.test(repository) ||
    repository === "." ||
    repository === ".."
  ) {
    return undefined;
  }
  const fullName = `${owner}/${repository}`;
  return { url: `https://github.com/${fullName}`, fullName };
};

export const isTokenFilePath = (path: string): boolean => {
  const trimmed = path.trim();
  if (trimmed.length > MAX_PATH_LENGTH || trimmed.includes("\\") || hasControlCharacter(trimmed)) {
    return false;
  }
  const segments = trimmed.split("/");
  const fileName = segments.at(-1) ?? "";
  return (
    segments.every((segment) => segment !== "" && segment !== "." && segment !== "..") &&
    fileName.endsWith(".json") &&
    fileName !== ".json"
  );
};

export const isBaseBranch = (branch: string): boolean => {
  const trimmed = branch.trim();
  return (
    trimmed.length > 0 &&
    trimmed.length <= MAX_BRANCH_LENGTH &&
    !trimmed.startsWith("-") &&
    !/\s/.test(trimmed) &&
    !hasControlCharacter(trimmed)
  );
};

export const codeRepositoryOf = ({
  url,
  path,
  branch,
}: {
  readonly url: string;
  readonly path: string;
  readonly branch: string;
}): CodeRepository | undefined => {
  const repository = gitHubRepositoryOf(url);
  if (repository === undefined || !isTokenFilePath(path) || !isBaseBranch(branch)) {
    return undefined;
  }
  return { ...repository, path: path.trim(), branch: branch.trim() };
};

export const CodeRepositoryInput = z.object({
  codeRepository: z
    .object({
      url: z
        .string()
        .trim()
        .refine(
          (url) => gitHubRepositoryOf(url) !== undefined,
          "Lien de dépôt GitHub attendu (https://github.com/<propriétaire>/<dépôt>)",
        ),
      path: z
        .string()
        .trim()
        .refine(isTokenFilePath, "Chemin relatif vers un fichier .json attendu, sans segment .."),
      branch: z.string().trim().refine(isBaseBranch, "Nom de branche attendu"),
    })
    .nullable(),
});

export const CodeRepositoryOutput = z.looseObject({
  url: z.string(),
  fullName: z.string(),
  path: z.string(),
  branch: z.string(),
});
