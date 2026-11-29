import type { createProject } from "./create-project.ts";
import type { listProjects } from "./list-projects.ts";
import type { readProject } from "./read-project.ts";
import type { setCodeRepository } from "./set-code-repository.ts";
import type { setFigmaFile } from "./set-figma-file.ts";
import type { subscribeToProject } from "./subscribe-to-project.ts";

export type ProjectUseCases = {
  readonly createProject: ReturnType<typeof createProject>;
  readonly listProjects: ReturnType<typeof listProjects>;
  readonly readProject: ReturnType<typeof readProject>;
  readonly subscribeToProject: ReturnType<typeof subscribeToProject>;
  readonly setFigmaFile: ReturnType<typeof setFigmaFile>;
  readonly setCodeRepository: ReturnType<typeof setCodeRepository>;
};
