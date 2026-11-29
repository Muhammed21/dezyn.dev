import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type SubmitEvent, useState } from "react";

import type { Result } from "@repo/result";

import type {
  CodeRepository,
  CodeRepositoryFailure,
  CodeRepositoryTarget,
  ListedProject,
  ProjectsFailure,
} from "../domain/project.ts";

type ReadProject = (project: {
  readonly projectId: string;
}) => Promise<Result<ListedProject, ProjectsFailure>>;

type SetCodeRepository = (change: {
  readonly projectId: string;
  readonly codeRepository: CodeRepositoryTarget | null;
}) => Promise<Result<CodeRepository | undefined, CodeRepositoryFailure>>;

const UNAVAILABLE = "Le dépôt de code ne peut pas être enregistré pour le moment.";

const FAILURE_MESSAGES: Readonly<Record<CodeRepositoryFailure, string>> = {
  invalid_code_repository:
    "Indiquez un dépôt GitHub (https://github.com/<propriétaire>/<dépôt>), le chemin relatif d'un fichier .json dans ce dépôt, et une branche.",
  not_found: "Ce projet est introuvable.",
  unauthenticated: "Votre session a expiré. Reconnectez-vous pour modifier le dépôt de code.",
  unavailable: UNAVAILABLE,
  invalid_response: UNAVAILABLE,
};

const EMPTY_TARGET: CodeRepositoryTarget = { url: "", path: "", branch: "" };

const targetOf = (codeRepository: CodeRepository | undefined): CodeRepositoryTarget =>
  codeRepository === undefined
    ? EMPTY_TARGET
    : { url: codeRepository.url, path: codeRepository.path, branch: codeRepository.branch };

const CodeRepositoryForm = ({
  projectId,
  codeRepository,
  setCodeRepository,
}: {
  readonly projectId: string;
  readonly codeRepository: CodeRepository | undefined;
  readonly setCodeRepository: SetCodeRepository;
}) => {
  const [target, setTarget] = useState(targetOf(codeRepository));
  const queryClient = useQueryClient();
  const { data, isPending, mutate } = useMutation({
    mutationFn: setCodeRepository,
    onSuccess: async (result) => {
      if (result.ok) {
        setTarget(targetOf(result.value));
        await queryClient.invalidateQueries({ queryKey: ["project", projectId] });
      }
    },
  });
  const onSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    mutate({ projectId, codeRepository: target });
  };
  const failure = !isPending && data?.ok === false ? data.error : undefined;
  return (
    <>
      {codeRepository === undefined ? (
        <p>Aucun dépôt de code pour ce projet.</p>
      ) : (
        <p>
          <a href={codeRepository.url} target="_blank" rel="noreferrer">
            {codeRepository.fullName}
          </a>{" "}
          <span>
            {codeRepository.path} sur la branche {codeRepository.branch}
          </span>
        </p>
      )}
      <form onSubmit={onSubmit}>
        <label>
          Lien du dépôt GitHub
          <input
            type="text"
            inputMode="url"
            name="codeRepositoryUrl"
            placeholder="https://github.com/…/…"
            value={target.url}
            onChange={(event) => setTarget({ ...target, url: event.target.value })}
          />
        </label>
        <label>
          Chemin du fichier de tokens
          <input
            type="text"
            name="codeRepositoryPath"
            placeholder="tokens/tokens.json"
            value={target.path}
            onChange={(event) => setTarget({ ...target, path: event.target.value })}
          />
        </label>
        <label>
          Branche de base
          <input
            type="text"
            name="codeRepositoryBranch"
            placeholder="main"
            value={target.branch}
            onChange={(event) => setTarget({ ...target, branch: event.target.value })}
          />
        </label>
        <button type="submit" disabled={isPending}>
          Enregistrer le dépôt de code
        </button>
        {codeRepository !== undefined && (
          <button
            type="button"
            disabled={isPending}
            onClick={() => mutate({ projectId, codeRepository: null })}
          >
            Retirer le dépôt de code
          </button>
        )}
      </form>
      {failure !== undefined && <p role="alert">{FAILURE_MESSAGES[failure]}</p>}
    </>
  );
};

export const projectCodeRepository = ({
  readProject,
  setCodeRepository,
}: {
  readonly readProject: ReadProject;
  readonly setCodeRepository: SetCodeRepository;
}) =>
  function ProjectCodeRepository({ projectId }: { readonly projectId: string }) {
    const { data } = useQuery({
      queryKey: ["project", projectId],
      queryFn: () => readProject({ projectId }),
    });
    if (data?.ok !== true) {
      return null;
    }
    return (
      <section aria-labelledby="depot-de-code">
        <h3 id="depot-de-code">Dépôt de code</h3>
        <CodeRepositoryForm
          projectId={projectId}
          codeRepository={data.value.codeRepository}
          setCodeRepository={setCodeRepository}
        />
      </section>
    );
  };
