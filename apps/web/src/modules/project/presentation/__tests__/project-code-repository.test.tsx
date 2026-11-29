import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";

import { err, ok, type Result } from "@repo/result";

import type {
  CodeRepository,
  CodeRepositoryFailure,
  CodeRepositoryTarget,
  ListedProject,
  ProjectsFailure,
} from "../../domain/project.ts";
import { projectCodeRepository } from "../project-code-repository.tsx";

const PROJECT_ID = "0b6f3c2a-8d4e-4f1a-9c7b-5e2d1a0f9b8c";

const TARGET: CodeRepositoryTarget = {
  url: "https://github.com/acme/design-system",
  path: "tokens/tokens.json",
  branch: "main",
};

const MOVED_TARGET: CodeRepositoryTarget = {
  url: "https://github.com/acme/site",
  path: "design/tokens.json",
  branch: "develop",
};

const codeRepositoryOf = (target: CodeRepositoryTarget): CodeRepository => ({
  ...target,
  fullName: target.url.replace("https://github.com/", ""),
});

type SetCodeRepository = (change: {
  readonly projectId: string;
  readonly codeRepository: CodeRepositoryTarget | null;
}) => Promise<Result<CodeRepository | undefined, CodeRepositoryFailure>>;

const makeProject = (overrides: Partial<ListedProject> = {}): ListedProject => ({
  id: PROJECT_ID,
  spaceId: "4f2a9c1e-7b3d-4e8a-9f10-2c5d6e7f8a9b",
  name: "Site vitrine",
  createdAt: new Date("2026-01-01T09:00:00.000Z"),
  historyPurgedAt: undefined,
  figmaFile: undefined,
  codeRepository: undefined,
  ...overrides,
});

const WITH_CODE_REPOSITORY = { codeRepository: codeRepositoryOf(TARGET) };

const makeProjectStore = (initial: ListedProject) => {
  const changes: (CodeRepositoryTarget | null)[] = [];
  const store = { project: initial };
  const readProject = (): Promise<Result<ListedProject, ProjectsFailure>> =>
    Promise.resolve(ok(store.project));
  const setCodeRepository: SetCodeRepository = ({ codeRepository: target }) => {
    changes.push(target);
    const codeRepository = target === null ? undefined : codeRepositoryOf(target);
    store.project = { ...store.project, codeRepository };
    return Promise.resolve(ok(codeRepository));
  };
  return { readProject, setCodeRepository, changes };
};

const renderCodeRepository = ({
  readProject,
  setCodeRepository,
}: {
  readonly readProject: () => Promise<Result<ListedProject, ProjectsFailure>>;
  readonly setCodeRepository: SetCodeRepository;
}) => {
  const ProjectCodeRepository = projectCodeRepository({ readProject, setCodeRepository });
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <ProjectCodeRepository projectId={PROJECT_ID} />
    </QueryClientProvider>,
  );
};

type Screen = Awaited<ReturnType<typeof renderCodeRepository>>;

const saveTarget = async (screen: Screen, { url, path, branch }: CodeRepositoryTarget) => {
  await screen.getByLabelText("Lien du dépôt GitHub").fill(url);
  await screen.getByLabelText("Chemin du fichier de tokens").fill(path);
  await screen.getByLabelText("Branche de base").fill(branch);
  await screen.getByRole("button", { name: "Enregistrer le dépôt de code" }).click();
};

describe("le dépôt de code dans les réglages du projet (ADR 0063 §1)", () => {
  it("dit qu'un projet n'a pas encore de dépôt de code", async () => {
    const screen = await renderCodeRepository(makeProjectStore(makeProject()));

    await expect.element(screen.getByText("Aucun dépôt de code pour ce projet.")).toBeVisible();
    expect(screen.getByRole("link").elements()).toHaveLength(0);
  });

  it("montre le dépôt, le chemin et la branche du projet", async () => {
    const screen = await renderCodeRepository(makeProjectStore(makeProject(WITH_CODE_REPOSITORY)));

    await expect
      .element(screen.getByRole("link", { name: "acme/design-system" }))
      .toHaveAttribute("href", TARGET.url);
    await expect.element(screen.getByText("tokens/tokens.json sur la branche main")).toBeVisible();
  });

  it("un membre renseigne la cible, qui s'affiche sur le projet", async () => {
    const store = makeProjectStore(makeProject());
    const screen = await renderCodeRepository(store);

    await saveTarget(screen, TARGET);

    await expect
      .element(screen.getByRole("link", { name: "acme/design-system" }))
      .toHaveAttribute("href", TARGET.url);
    expect(store.changes).toEqual([TARGET]);
  });

  it("un membre modifie la cible, préremplie avec la cible actuelle", async () => {
    const store = makeProjectStore(makeProject(WITH_CODE_REPOSITORY));
    const screen = await renderCodeRepository(store);
    await expect.element(screen.getByLabelText("Lien du dépôt GitHub")).toHaveValue(TARGET.url);
    await expect
      .element(screen.getByLabelText("Chemin du fichier de tokens"))
      .toHaveValue(TARGET.path);
    await expect.element(screen.getByLabelText("Branche de base")).toHaveValue(TARGET.branch);

    await saveTarget(screen, MOVED_TARGET);

    await expect
      .element(screen.getByRole("link", { name: "acme/site" }))
      .toHaveAttribute("href", MOVED_TARGET.url);
    await expect
      .element(screen.getByText("design/tokens.json sur la branche develop"))
      .toBeVisible();
  });

  it("un membre retire le dépôt de code, et le formulaire se vide", async () => {
    const store = makeProjectStore(makeProject(WITH_CODE_REPOSITORY));
    const screen = await renderCodeRepository(store);

    await screen.getByRole("button", { name: "Retirer le dépôt de code" }).click();

    await expect.element(screen.getByText("Aucun dépôt de code pour ce projet.")).toBeVisible();
    await expect.element(screen.getByLabelText("Lien du dépôt GitHub")).toHaveValue("");
    await expect.element(screen.getByLabelText("Chemin du fichier de tokens")).toHaveValue("");
    await expect.element(screen.getByLabelText("Branche de base")).toHaveValue("");
    expect(store.changes).toEqual([null]);
  });

  it("ne propose pas de retirer un dépôt de code absent", async () => {
    const screen = await renderCodeRepository(makeProjectStore(makeProject()));

    await expect.element(screen.getByLabelText("Lien du dépôt GitHub")).toBeVisible();
    expect(screen.getByRole("button", { name: "Retirer le dépôt de code" }).elements()).toEqual([]);
  });

  it("refuse une cible invalide avec un message clair, sans effacer la saisie", async () => {
    const { readProject } = makeProjectStore(makeProject());
    const screen = await renderCodeRepository({
      readProject,
      setCodeRepository: () => Promise.resolve(err("invalid_code_repository")),
    });

    await saveTarget(screen, { ...TARGET, url: "https://gitlab.com/acme/design-system" });

    await expect
      .element(screen.getByRole("alert"))
      .toHaveTextContent(
        "Indiquez un dépôt GitHub (https://github.com/<propriétaire>/<dépôt>), le chemin relatif d'un fichier .json dans ce dépôt, et une branche.",
      );
    await expect
      .element(screen.getByLabelText("Lien du dépôt GitHub"))
      .toHaveValue("https://gitlab.com/acme/design-system");
  });

  it("dit quand l'enregistrement est impossible", async () => {
    const { readProject } = makeProjectStore(makeProject());
    const screen = await renderCodeRepository({
      readProject,
      setCodeRepository: () => Promise.resolve(err("unavailable")),
    });

    await saveTarget(screen, TARGET);

    await expect
      .element(screen.getByRole("alert"))
      .toHaveTextContent("Le dépôt de code ne peut pas être enregistré pour le moment.");
  });
});
