import type { Result } from "@repo/result";

import type {
  CodeRepository,
  CodeRepositoryFailure,
  CodeRepositoryTarget,
  FigmaFile,
  FigmaFileFailure,
  ListedProject,
  Project,
  ProjectDetails,
  ProjectCreationFailure,
  ProjectsFailure,
} from "../domain/project.ts";

export type ProjectToCreate = { readonly spaceId: string; readonly name: string };

export type ProjectGateway = {
  readonly createProject: (
    project: ProjectToCreate,
  ) => Promise<Result<Project, ProjectCreationFailure>>;
  readonly listProjects: (space: {
    readonly spaceId: string;
  }) => Promise<Result<readonly ListedProject[], ProjectsFailure>>;
  readonly readProject: (project: {
    readonly projectId: string;
  }) => Promise<Result<ProjectDetails, ProjectsFailure>>;
  readonly setFigmaFile: (change: {
    readonly projectId: string;
    readonly url: string | null;
  }) => Promise<Result<FigmaFile | undefined, FigmaFileFailure>>;
  readonly setCodeRepository: (change: {
    readonly projectId: string;
    readonly codeRepository: CodeRepositoryTarget | null;
  }) => Promise<Result<CodeRepository | undefined, CodeRepositoryFailure>>;
};
