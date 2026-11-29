export type Project = {
  readonly id: string;
  readonly spaceId: string;
  readonly name: string;
  readonly createdAt: Date;
};

export type PlanRequired = { readonly reason: "plan_required"; readonly limit: number | undefined };

export type ProjectCreationFailure =
  | "unauthenticated"
  | "not_found"
  | "forbidden"
  | "invalid_name"
  | "unavailable"
  | "invalid_response"
  | PlanRequired;

export type FigmaFile = { readonly url: string; readonly key: string };

export type CodeRepository = {
  readonly url: string;
  readonly fullName: string;
  readonly path: string;
  readonly branch: string;
};

export type CodeRepositoryTarget = Omit<CodeRepository, "fullName">;

export type ListedProject = Project & {
  readonly historyPurgedAt: Date | undefined;
  readonly figmaFile: FigmaFile | undefined;
  readonly codeRepository: CodeRepository | undefined;
};

export type ProjectDetails = ListedProject & {
  readonly lastFigmaSurveyAt: Date | undefined;
};

export type ProjectsFailure = "unauthenticated" | "not_found" | "unavailable" | "invalid_response";

export type FigmaFileFailure = ProjectsFailure | "invalid_figma_file";

export type CodeRepositoryFailure = ProjectsFailure | "invalid_code_repository";

const PURGE_NOTICE_MS = 7 * 24 * 60 * 60 * 1000;

export const recentPurgeOf = ({
  project,
  now,
}: {
  readonly project: ListedProject;
  readonly now: Date;
}): Date | undefined => {
  const purgedAt = project.historyPurgedAt;
  return purgedAt !== undefined && now.getTime() - purgedAt.getTime() < PURGE_NOTICE_MS
    ? purgedAt
    : undefined;
};

const DAY_MS = 24 * 60 * 60 * 1000;

const STALE_SURVEY_DAYS = 14;

export type FigmaSurveyAge = { readonly days: number; readonly stale: boolean };

export const figmaSurveyAgeOf = ({
  project,
  now,
}: {
  readonly project: ProjectDetails;
  readonly now: Date;
}): FigmaSurveyAge | undefined => {
  const surveyedAt = project.lastFigmaSurveyAt;
  if (surveyedAt === undefined) {
    return undefined;
  }
  const days = Math.max(0, Math.floor((now.getTime() - surveyedAt.getTime()) / DAY_MS));
  return { days, stale: days > STALE_SURVEY_DAYS };
};
