import { z } from "zod";

import { Uuid } from "../conventions/schemas.ts";
import { CodeRepositoryOutput } from "./code-repository.ts";
import { FigmaFileOutput } from "./figma-file.ts";

const ListedProjectOutput = z.looseObject({
  id: Uuid,
  name: z.string(),
  createdAt: z.iso.datetime(),
  historyPurgedAt: z.iso.datetime().nullable(),
  figmaFile: FigmaFileOutput.nullable(),
  codeRepository: CodeRepositoryOutput.nullable(),
});

export const ProjectOutput = ListedProjectOutput.extend({
  spaceId: Uuid,
  lastFigmaSurveyAt: z.iso.datetime().nullable(),
});

export const ProjectsOutput = z.looseObject({
  projects: z.array(ListedProjectOutput),
});
