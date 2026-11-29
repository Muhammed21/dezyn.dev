import { asc, count, eq, max, sql } from "drizzle-orm";
import { z } from "zod";

import type { PostgresDatabase, PostgresTransaction } from "#db";
import type { HistoryWriter } from "#modules/history/contracts/history-writer.ts";
import { PLANS } from "#modules/space/contracts/plan.ts";
import { schema } from "@repo/db";

import type { ProjectUnitOfWork } from "../application/create-project.ts";
import type { ProjectLister } from "../application/list-projects.ts";
import type { ProjectReader } from "../application/read-project.ts";
import type { CodeRepositoryUnitOfWork } from "../application/set-code-repository.ts";
import type { FigmaFileUnitOfWork } from "../application/set-figma-file.ts";
import type { ProjectFinder } from "../domain/project.ts";

const { project, space, token, tokenFigmaState } = schema;

const StoredPlan = z.enum(PLANS);

type StoredFigmaFileColumns = {
  readonly figmaFileUrl: string | null;
  readonly figmaFileKey: string | null;
};

const figmaFileOfRow = ({ figmaFileUrl, figmaFileKey }: StoredFigmaFileColumns) =>
  figmaFileUrl === null || figmaFileKey === null ? null : { url: figmaFileUrl, key: figmaFileKey };

type StoredCodeRepositoryColumns = {
  readonly codeRepositoryUrl: string | null;
  readonly codeRepositoryFullName: string | null;
  readonly codeRepositoryPath: string | null;
  readonly codeRepositoryBranch: string | null;
};

const codeRepositoryOfRow = ({
  codeRepositoryUrl,
  codeRepositoryFullName,
  codeRepositoryPath,
  codeRepositoryBranch,
}: StoredCodeRepositoryColumns) =>
  codeRepositoryUrl === null ||
  codeRepositoryFullName === null ||
  codeRepositoryPath === null ||
  codeRepositoryBranch === null
    ? null
    : {
        url: codeRepositoryUrl,
        fullName: codeRepositoryFullName,
        path: codeRepositoryPath,
        branch: codeRepositoryBranch,
      };

const withTargets = <Row extends StoredFigmaFileColumns & StoredCodeRepositoryColumns>({
  figmaFileUrl,
  figmaFileKey,
  codeRepositoryUrl,
  codeRepositoryFullName,
  codeRepositoryPath,
  codeRepositoryBranch,
  ...row
}: Row) => ({
  ...row,
  figmaFile: figmaFileOfRow({ figmaFileUrl, figmaFileKey }),
  codeRepository: codeRepositoryOfRow({
    codeRepositoryUrl,
    codeRepositoryFullName,
    codeRepositoryPath,
    codeRepositoryBranch,
  }),
});

const StoredFigmaFile = z.object({
  figmaFileUrl: z.string().nullable(),
  figmaFileKey: z.string().nullable(),
});

const StoredCodeRepository = z.object({
  codeRepositoryUrl: z.string().nullable(),
  codeRepositoryFullName: z.string().nullable(),
  codeRepositoryPath: z.string().nullable(),
  codeRepositoryBranch: z.string().nullable(),
});

const StoredProject = StoredFigmaFile.extend({
  ...StoredCodeRepository.shape,
  id: z.string(),
  spaceId: z.string(),
  name: z.string(),
  createdAt: z.date(),
  historyPurgedAt: z.date().nullable(),
  lastFigmaSurveyAt: z.coerce.date().nullable(),
}).transform(withTargets);

const figmaFileColumns = {
  figmaFileUrl: project.figmaFileUrl,
  figmaFileKey: project.figmaFileKey,
};

const codeRepositoryColumns = {
  codeRepositoryUrl: project.codeRepositoryUrl,
  codeRepositoryFullName: project.codeRepositoryFullName,
  codeRepositoryPath: project.codeRepositoryPath,
  codeRepositoryBranch: project.codeRepositoryBranch,
};

export const postgresProjectUnitOfWork = ({
  db,
  historyWriterOn,
}: {
  readonly db: PostgresDatabase;
  readonly historyWriterOn: (tx: PostgresTransaction) => HistoryWriter;
}): ProjectUnitOfWork => ({
  run: (work) =>
    db.orm.transaction((tx) =>
      work({
        projects: {
          lockSpace: async (spaceId) => {
            const [locked] = await tx
              .select({ plan: space.plan })
              .from(space)
              .where(eq(space.id, spaceId))
              .for("update");
            const [counted] = await tx
              .select({ projects: count() })
              .from(project)
              .where(eq(project.spaceId, spaceId));
            return { plan: StoredPlan.parse(locked?.plan), projects: counted?.projects ?? 0 };
          },
          create: async (created) => {
            await tx.insert(project).values(created);
          },
        },
        history: historyWriterOn(tx),
      }),
    ),
});

export const postgresProjectFinder = (db: PostgresDatabase): ProjectFinder => ({
  find: async (projectId) => {
    const [row] = await db.orm
      .select({ id: project.id, spaceId: project.spaceId })
      .from(project)
      .where(eq(project.id, projectId));
    return row;
  },
});

export const postgresProjectLister = (db: PostgresDatabase): ProjectLister => ({
  projectsOf: async (spaceId) => {
    const rows = await db.orm
      .select({
        id: project.id,
        name: project.name,
        createdAt: project.createdAt,
        historyPurgedAt: project.historyPurgedAt,
        ...figmaFileColumns,
        ...codeRepositoryColumns,
      })
      .from(project)
      .where(eq(project.spaceId, spaceId))
      .orderBy(asc(project.name));
    return rows.map(withTargets);
  },
});

export const postgresProjectReader = (db: PostgresDatabase): ProjectReader => ({
  projectOf: async (projectId) => {
    const lastFigmaSurvey = db.orm
      .select({ at: max(tokenFigmaState.declaredAt) })
      .from(tokenFigmaState)
      .innerJoin(token, eq(token.id, tokenFigmaState.tokenId))
      .where(eq(token.projectId, projectId));
    const [row] = await db.orm
      .select({
        id: project.id,
        spaceId: project.spaceId,
        name: project.name,
        createdAt: project.createdAt,
        historyPurgedAt: project.historyPurgedAt,
        lastFigmaSurveyAt: sql<unknown>`(${lastFigmaSurvey})`,
        ...figmaFileColumns,
        ...codeRepositoryColumns,
      })
      .from(project)
      .where(eq(project.id, projectId));
    return StoredProject.parse(row);
  },
});

export const postgresFigmaFileUnitOfWork = ({
  db,
  historyWriterOn,
}: {
  readonly db: PostgresDatabase;
  readonly historyWriterOn: (tx: PostgresTransaction) => HistoryWriter;
}): FigmaFileUnitOfWork => ({
  run: (work) =>
    db.orm.transaction((tx) =>
      work({
        figmaFiles: {
          lockedFigmaFileOf: async (projectId) => {
            const [row] = await tx
              .select(figmaFileColumns)
              .from(project)
              .where(eq(project.id, projectId))
              .for("no key update");
            return figmaFileOfRow(StoredFigmaFile.parse(row));
          },
          replace: async ({ projectId, figmaFile }) => {
            await tx
              .update(project)
              .set({ figmaFileUrl: figmaFile?.url ?? null, figmaFileKey: figmaFile?.key ?? null })
              .where(eq(project.id, projectId));
          },
        },
        history: historyWriterOn(tx),
      }),
    ),
});

export const postgresCodeRepositoryUnitOfWork = ({
  db,
  historyWriterOn,
}: {
  readonly db: PostgresDatabase;
  readonly historyWriterOn: (tx: PostgresTransaction) => HistoryWriter;
}): CodeRepositoryUnitOfWork => ({
  run: (work) =>
    db.orm.transaction((tx) =>
      work({
        codeRepositories: {
          lockedCodeRepositoryOf: async (projectId) => {
            const [row] = await tx
              .select(codeRepositoryColumns)
              .from(project)
              .where(eq(project.id, projectId))
              .for("no key update");
            return codeRepositoryOfRow(StoredCodeRepository.parse(row));
          },
          replace: async ({ projectId, codeRepository }) => {
            await tx
              .update(project)
              .set({
                codeRepositoryUrl: codeRepository?.url ?? null,
                codeRepositoryFullName: codeRepository?.fullName ?? null,
                codeRepositoryPath: codeRepository?.path ?? null,
                codeRepositoryBranch: codeRepository?.branch ?? null,
              })
              .where(eq(project.id, projectId));
          },
        },
        history: historyWriterOn(tx),
      }),
    ),
});
