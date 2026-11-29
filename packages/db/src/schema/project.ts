import { bigint, index, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

import { space } from "./space.ts";

export const project = pgTable(
  "project",
  {
    id: uuid("id").primaryKey(),
    spaceId: uuid("space_id")
      .notNull()
      .references(() => space.id),
    name: text("name").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
    storedBytes: bigint("stored_bytes", { mode: "number" }).notNull().default(0),
    historyPurgedBefore: timestamp("history_purged_before", { withTimezone: true }),
    historyPurgedAt: timestamp("history_purged_at", { withTimezone: true }),
    figmaFileUrl: text("figma_file_url"),
    figmaFileKey: text("figma_file_key"),
    codeRepositoryUrl: text("code_repository_url"),
    codeRepositoryFullName: text("code_repository_full_name"),
    codeRepositoryPath: text("code_repository_path"),
    codeRepositoryBranch: text("code_repository_branch"),
  },
  (table) => [index("project_space_id_idx").on(table.spaceId)],
);
