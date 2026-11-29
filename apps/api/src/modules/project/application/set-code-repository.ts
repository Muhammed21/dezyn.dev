import type { HistoryWriter } from "#modules/history/contracts/history-writer.ts";
import type { ProjectAccess } from "#modules/space/contracts/membership.ts";
import { type CodeRepository, codeRepositoryOf } from "@repo/contracts";
import { err, ok, type Result } from "@repo/result";

import type { ProjectSignals } from "../domain/project-signals.ts";

export type CodeRepositoryTarget = {
  readonly url: string;
  readonly path: string;
  readonly branch: string;
};

export interface CodeRepositoryWriter {
  lockedCodeRepositoryOf(projectId: string): Promise<CodeRepository | null>;
  replace(change: {
    readonly projectId: string;
    readonly codeRepository: CodeRepository | null;
  }): Promise<void>;
}

export interface CodeRepositoryUnitOfWork {
  run<T>(
    work: (unit: {
      readonly codeRepositories: CodeRepositoryWriter;
      readonly history: HistoryWriter;
    }) => Promise<T>,
  ): Promise<T>;
}

export type CodeRepositoryFailure = "not_found" | "invalid_code_repository";

const codeRepositoryFrom = (
  target: CodeRepositoryTarget | null,
): Result<CodeRepository | null, "invalid_code_repository"> => {
  if (target === null) {
    return ok(null);
  }
  const codeRepository = codeRepositoryOf(target);
  return codeRepository === undefined ? err("invalid_code_repository") : ok(codeRepository);
};

const sameTarget = (before: CodeRepository | null, after: CodeRepository | null): boolean =>
  before?.url === after?.url && before?.path === after?.path && before?.branch === after?.branch;

export const setCodeRepository =
  ({
    access,
    unitOfWork,
    signals,
    now,
  }: {
    readonly access: ProjectAccess;
    readonly unitOfWork: CodeRepositoryUnitOfWork;
    readonly signals: ProjectSignals;
    readonly now: () => Date;
  }) =>
  async ({
    projectId,
    userId,
    clientId,
    codeRepository: target,
    correlationId,
  }: {
    readonly projectId: string;
    readonly userId: string;
    readonly clientId: string | null;
    readonly codeRepository: CodeRepositoryTarget | null;
    readonly correlationId: string;
  }): Promise<Result<CodeRepository | null, CodeRepositoryFailure>> => {
    const project = await access({ projectId, userId, action: "project.setCodeRepository" });
    if (project === undefined) {
      return err("not_found");
    }
    const parsed = codeRepositoryFrom(target);
    if (!parsed.ok) {
      return parsed;
    }
    const codeRepository = parsed.value;
    const changed = await unitOfWork.run(async ({ codeRepositories, history }) => {
      const before = await codeRepositories.lockedCodeRepositoryOf(projectId);
      if (sameTarget(before, codeRepository)) {
        return false;
      }
      await codeRepositories.replace({ projectId, codeRepository });
      await history.append([
        {
          spaceId: project.spaceId,
          projectId,
          action: "project.code_repository_changed",
          userId,
          clientId,
          before: { codeRepository: before },
          after: { codeRepository },
          correlationId,
          occurredAt: now(),
        },
      ]);
      return true;
    });
    if (changed) {
      await signals.changed({ projectId, topics: ["history"] });
    }
    return ok(codeRepository);
  };
