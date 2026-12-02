import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Navigate } from "@tanstack/react-router";
import { useState } from "react";

import type { Result } from "@repo/result";

import type { AuthorizedAi, AuthorizedAiFailure } from "../domain/authorized-ai.ts";

export type ReadAuthorizedAis = () => Promise<Result<readonly AuthorizedAi[], AuthorizedAiFailure>>;
export type WithdrawAuthorizedAi = (
  clientId: string,
) => Promise<Result<undefined, AuthorizedAiFailure>>;

const AUTHORIZED_AIS = ["authorized-ais"];

const LIST_UNAVAILABLE = "La liste des IA autorisées est indisponible pour le moment.";
const WITHDRAWAL_UNAVAILABLE = "Le retrait de l'accès est indisponible pour le moment.";
const NO_AI = "Aucune IA n'a accès à votre compte.";
const UNNAMED = "IA sans nom";

const DAY = new Intl.DateTimeFormat("fr-FR", { dateStyle: "long" });

const nameOf = ({ name }: AuthorizedAi) => name ?? UNNAMED;

const activityOf = ({ lastActivityAt }: AuthorizedAi) =>
  lastActivityAt === undefined
    ? "Aucune activité"
    : `Dernière activité le ${DAY.format(lastActivityAt)}`;

const WithdrawalConfirmation = ({
  ai,
  withdrawAuthorizedAi,
  onCancel,
}: {
  readonly ai: AuthorizedAi;
  readonly withdrawAuthorizedAi: WithdrawAuthorizedAi;
  readonly onCancel: () => void;
}) => {
  const queryClient = useQueryClient();
  const { data, isPending, mutate } = useMutation({
    mutationFn: withdrawAuthorizedAi,
    onSuccess: (result) => {
      if (result.ok) {
        queryClient.setQueryData<Result<readonly AuthorizedAi[], AuthorizedAiFailure>>(
          AUTHORIZED_AIS,
          (listed) =>
            listed?.ok === true
              ? {
                  ...listed,
                  value: listed.value.filter(({ clientId }) => clientId !== ai.clientId),
                }
              : listed,
        );
      }
    },
  });
  const failure = !isPending && data?.ok === false ? data.error : undefined;
  if (failure === "unauthenticated") {
    return <Navigate to="/connexion" />;
  }
  return (
    <div>
      <p>
        Retirer l'accès de « {nameOf(ai)} » ? Elle ne pourra plus appeler dezyn ; pour s'en servir à
        nouveau, il faudra l'autoriser une nouvelle fois.
      </p>
      <button type="button" disabled={isPending} onClick={() => mutate(ai.clientId)}>
        Confirmer le retrait
      </button>
      <button type="button" onClick={onCancel}>
        Annuler
      </button>
      {failure !== undefined && <p role="alert">{WITHDRAWAL_UNAVAILABLE}</p>}
    </div>
  );
};

const AuthorizedAiItem = ({
  ai,
  withdrawAuthorizedAi,
}: {
  readonly ai: AuthorizedAi;
  readonly withdrawAuthorizedAi: WithdrawAuthorizedAi;
}) => {
  const [confirming, setConfirming] = useState(false);
  return (
    <li>
      <strong>{nameOf(ai)}</strong>
      {ai.redirectHost !== undefined && <span> · {ai.redirectHost}</span>}
      <p>
        Autorisée le {DAY.format(ai.authorizedAt)} · {activityOf(ai)}
      </p>
      {confirming ? (
        <WithdrawalConfirmation
          ai={ai}
          withdrawAuthorizedAi={withdrawAuthorizedAi}
          onCancel={() => setConfirming(false)}
        />
      ) : (
        <button
          type="button"
          aria-label={`Retirer l'accès de ${nameOf(ai)}`}
          onClick={() => setConfirming(true)}
        >
          Retirer l'accès
        </button>
      )}
    </li>
  );
};

const AuthorizedAiList = ({
  authorizedAis,
  withdrawAuthorizedAi,
}: {
  readonly authorizedAis: ReadAuthorizedAis;
  readonly withdrawAuthorizedAi: WithdrawAuthorizedAi;
}) => {
  const { data } = useQuery({
    queryKey: AUTHORIZED_AIS,
    queryFn: authorizedAis,
  });
  if (data === undefined) {
    return <p>Chargement…</p>;
  }
  if (!data.ok) {
    return data.error === "unauthenticated" ? (
      <Navigate to="/connexion" />
    ) : (
      <p role="alert">{LIST_UNAVAILABLE}</p>
    );
  }
  if (data.value.length === 0) {
    return <p>{NO_AI}</p>;
  }
  return (
    <ul aria-label="IA autorisées">
      {data.value.map((ai) => (
        <AuthorizedAiItem key={ai.clientId} ai={ai} withdrawAuthorizedAi={withdrawAuthorizedAi} />
      ))}
    </ul>
  );
};

export const AuthorizedAisSection = (props: {
  readonly authorizedAis: ReadAuthorizedAis;
  readonly withdrawAuthorizedAi: WithdrawAuthorizedAi;
}) => (
  <section aria-labelledby="ia-autorisees">
    <h2 id="ia-autorisees">IA autorisées</h2>
    <p>
      Ces IA appellent dezyn en votre nom. Retirez l'accès d'une IA que vous ne reconnaissez pas ou
      que vous n'utilisez plus.
    </p>
    <AuthorizedAiList {...props} />
  </section>
);
