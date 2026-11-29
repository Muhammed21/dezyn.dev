import { randomUUID } from "node:crypto";

import type { PostgresDatabase, PostgresTransaction } from "#db";
import type { HistoryWriter } from "#modules/history/contracts/history-writer.ts";
import type { ProjectLock } from "#modules/project/contracts/project-lock.ts";
import type { ProjectSignals } from "#modules/project/contracts/project-signals.ts";
import type { StorageMeter } from "#modules/project/contracts/storage-meter.ts";
import type { ProjectAccess } from "#modules/space/contracts/membership.ts";
import type {
  StorageAlertDecision,
  StorageAlertSender,
} from "#modules/space/contracts/storage-alert.ts";
import type { Clock } from "#platform/clock.ts";

import { addMode } from "./application/add-mode.ts";
import { addToken, type PendingProposals } from "./application/add-token.ts";
import { checkContrast } from "./application/check-contrast.ts";
import { checkTokens } from "./application/check-tokens.ts";
import { validatedTokenWriter } from "./application/create-validated-token.ts";
import { declareFigmaStates, type FigmaProposals } from "./application/declare-figma-states.ts";
import { deleteToken } from "./application/delete-token.ts";
import { exportTokens } from "./application/export-tokens.ts";
import { importTokens } from "./application/import-tokens.ts";
import { readProjectTokens, readTokens, readValidatedTokens } from "./application/read-tokens.ts";
import { parseTokenDefinition } from "./contracts/token-definition.ts";
import { postgresModeUnitOfWork } from "./infrastructure/postgres-modes.ts";
import {
  postgresCitationReader,
  postgresFigmaStateReader,
  postgresFigmaStateSynchronizer,
  postgresFigmaUnitOfWork,
  postgresModeReader,
  postgresModifierReader,
  postgresTokenImportUnitOfWork,
  postgresProjectTokenReader,
  postgresRejectedValueReader,
  postgresTokenUnitOfWork,
  postgresTokenWriter,
  postgresValidatedTokenReader,
} from "./infrastructure/postgres-tokens.ts";

export const figmaStateOn = postgresFigmaStateSynchronizer;

export const validatedTokenWriterOn = (tx: PostgresTransaction, meter: StorageMeter) =>
  validatedTokenWriter({
    modes: postgresModeReader(tx),
    projectTokens: postgresProjectTokenReader(tx),
    tokens: postgresTokenWriter(tx, { newId: randomUUID, meter }),
    citations: postgresCitationReader(tx),
    newId: randomUUID,
  });

export const citationsOn = postgresCitationReader;

export const checkTokensOn = (tx: PostgresTransaction) =>
  checkTokens({ modes: postgresModeReader(tx), projectTokens: postgresProjectTokenReader(tx) });

export const validatedTokensOn = (tx: PostgresTransaction) => {
  const read = readValidatedTokens({
    modes: postgresModeReader(tx),
    tokens: postgresValidatedTokenReader(tx),
  });
  return async (projectId: string) => (await read(projectId)).tokens;
};

export const tokenModule = ({
  db,
  access,
  projectLockOn,
  historyWriterOn,
  proposalReplacerOn,
  proposalWriterOn,
  storageMeterOn,
  storageAlertOn,
  sendStorageAlert,
  signals,
  clock,
}: {
  readonly db: PostgresDatabase;
  readonly access: ProjectAccess;
  readonly projectLockOn: (tx: PostgresTransaction) => ProjectLock;
  readonly historyWriterOn: (tx: PostgresTransaction) => HistoryWriter;
  readonly proposalReplacerOn: (tx: PostgresTransaction) => PendingProposals;
  readonly proposalWriterOn: (tx: PostgresTransaction) => FigmaProposals;
  readonly storageMeterOn: (tx: PostgresTransaction) => StorageMeter;
  readonly storageAlertOn: (tx: PostgresTransaction) => StorageAlertDecision;
  readonly sendStorageAlert: StorageAlertSender;
  readonly signals: ProjectSignals;
  readonly clock: Clock;
}) => {
  const check = checkTokens({
    modes: postgresModeReader(db.orm),
    projectTokens: postgresProjectTokenReader(db.orm),
  });
  const read = readTokens({
    modes: postgresModeReader(db.orm),
    tokens: postgresValidatedTokenReader(db.orm),
    figmaStates: postgresFigmaStateReader(db),
  });
  return {
    addToken: addToken({
      access,
      unitOfWork: postgresTokenUnitOfWork({
        db,
        projectLockOn,
        historyWriterOn,
        proposalReplacerOn,
        storageMeterOn,
        storageAlertOn,
        newId: randomUUID,
      }),
      sendStorageAlert,
      signals,
      newId: randomUUID,
      now: clock,
    }),
    addMode: addMode({
      access,
      unitOfWork: postgresModeUnitOfWork({
        db,
        projectLockOn,
        historyWriterOn,
        proposalReplacerOn,
        storageMeterOn,
        storageAlertOn,
        newId: randomUUID,
      }),
      sendStorageAlert,
      signals,
      newId: randomUUID,
      now: clock,
    }),
    deleteToken: deleteToken({
      access,
      unitOfWork: postgresTokenUnitOfWork({
        db,
        projectLockOn,
        historyWriterOn,
        proposalReplacerOn,
        storageMeterOn,
        storageAlertOn,
        newId: randomUUID,
      }),
      signals,
      now: clock,
    }),
    checkTokens: check,
    checkContrast: checkContrast({
      readValidatedTokens: readValidatedTokens({
        modes: postgresModeReader(db.orm),
        tokens: postgresValidatedTokenReader(db.orm),
      }),
    }),
    readTokens: read,
    readProjectTokens: readProjectTokens({ access, readTokens: read }),
    importTokens: importTokens({
      access,
      unitOfWork: postgresTokenImportUnitOfWork({
        db,
        projectLockOn,
        historyWriterOn,
        proposalReplacerOn,
        storageMeterOn,
        newId: randomUUID,
      }),
      parseTokenDefinition,
      signals,
      newId: randomUUID,
      now: clock,
    }),
    exportTokens: exportTokens({
      access,
      modifiers: postgresModifierReader(db.orm),
      readValidatedTokens: readValidatedTokens({
        modes: postgresModeReader(db.orm),
        tokens: postgresValidatedTokenReader(db.orm),
      }),
    }),
    declareFigmaStates: declareFigmaStates({
      access,
      projectTokens: postgresProjectTokenReader(db.orm),
      validatedTokensOf: async (projectId) => (await read(projectId)).tokens,
      rejectedValues: postgresRejectedValueReader(db),
      parseFigmaValue: parseTokenDefinition,
      checkTokens: check,
      unitOfWork: postgresFigmaUnitOfWork({
        db,
        projectLockOn,
        checkTokensOn,
        proposalWriterOn,
        storageMeterOn,
        storageAlertOn,
      }),
      sendStorageAlert,
      signals,
      now: clock,
    }),
  };
};
