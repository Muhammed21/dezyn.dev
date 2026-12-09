import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";

import { err, ok, type Result } from "@repo/result";

import type {
  AccountDeletion,
  AccountDeletionFailure,
  DeleteAccountFailure,
  PaidSpace,
} from "../../domain/account.ts";
import type { AuthorizedAi, AuthorizedAiFailure } from "../../domain/authorized-ai.ts";
import { accountRoute } from "../account-route.tsx";

type ReadDeletion = () => Promise<Result<AccountDeletion, AccountDeletionFailure>>;
type DeleteAccount = (password: string) => Promise<Result<undefined, DeleteAccountFailure>>;
type ReadAuthorizedAis = () => Promise<Result<readonly AuthorizedAi[], AuthorizedAiFailure>>;
type WithdrawAuthorizedAi = (clientId: string) => Promise<Result<undefined, AuthorizedAiFailure>>;

const STUDIO = { id: "4f2a9c1e-7b3d-4e8a-9f10-2c5d6e7f8a9b", name: "Studio Ada" };

const makePaidSpace = (overrides: Partial<PaidSpace> = {}): PaidSpace => ({
  ...STUDIO,
  currentPeriodEnd: new Date("2026-12-22T10:00:00.000Z"),
  ...overrides,
});

const makeDeletion = (overrides: Partial<AccountDeletion> = {}): AccountDeletion => ({
  paidSpaces: [],
  lastOwnerSpaces: [],
  ...overrides,
});

const reading =
  (deletion: AccountDeletion): ReadDeletion =>
  () =>
    Promise.resolve(ok(deletion));

const deleted: DeleteAccount = () => Promise.resolve(ok(undefined));

const listing =
  (authorizedAis: readonly AuthorizedAi[]): ReadAuthorizedAis =>
  () =>
    Promise.resolve(ok(authorizedAis));

const withdrawn: WithdrawAuthorizedAi = () => Promise.resolve(ok(undefined));

const renderAccount = ({
  accountDeletion = reading(makeDeletion()),
  deleteAccount = deleted,
  authorizedAis = listing([]),
  withdrawAuthorizedAi = withdrawn,
  queryClient = new QueryClient(),
}: {
  readonly accountDeletion?: ReadDeletion;
  readonly deleteAccount?: DeleteAccount;
  readonly authorizedAis?: ReadAuthorizedAis;
  readonly withdrawAuthorizedAi?: WithdrawAuthorizedAi;
  readonly queryClient?: QueryClient;
} = {}) => {
  const root = createRootRoute();
  const signIn = createRoute({
    getParentRoute: () => root,
    path: "/connexion",
    component: () => <p>Page de connexion</p>,
  });
  const members = createRoute({
    getParentRoute: () => root,
    path: "/espaces/$spaceId",
    component: function SpacePage() {
      return <p>Page de l'espace {members.useParams().spaceId}</p>;
    },
  });
  const router = createRouter({
    routeTree: root.addChildren([
      accountRoute({
        parent: root,
        accountDeletion,
        deleteAccount,
        authorizedAis,
        withdrawAuthorizedAi,
      }),
      signIn,
      members,
    ]),
    history: createMemoryHistory({ initialEntries: ["/compte"] }),
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
};

const confirmButton = (screen: Awaited<ReturnType<typeof renderAccount>>) =>
  screen.getByRole("button", { name: "Supprimer définitivement mon compte" });

const PASSWORD = "un-mot-de-passe-solide";

const passwordField = (screen: Awaited<ReturnType<typeof renderAccount>>) =>
  screen.getByLabelText("Mot de passe actuel");

const confirmWith = async (screen: Awaited<ReturnType<typeof renderAccount>>) => {
  await passwordField(screen).fill(PASSWORD);
  await confirmButton(screen).click();
};

describe("suppression du compte depuis l'app (ADR 0015, ADR 0050 §3)", () => {
  it("avertit que l'historique garde les actions du compte sous un membre supprimé", async () => {
    const screen = await renderAccount();

    await expect
      .element(
        screen.getByText(
          "Vos actions restent dans l'historique des projets, sous un membre supprimé, sans votre nom.",
        ),
      )
      .toBeVisible();
  });

  it("nomme chaque espace dont le compte paie l'abonnement, et sa date de fin", async () => {
    const screen = await renderAccount({
      accountDeletion: reading(
        makeDeletion({
          paidSpaces: [
            makePaidSpace(),
            makePaidSpace({
              id: "9b8a7f6e-5d4c-4b3a-8f2e-1d0c9b8a7f6e",
              name: "Studio Grace",
              currentPeriodEnd: undefined,
            }),
          ],
        }),
      ),
    });

    const list = screen.getByRole("list", { name: "Abonnements résiliés" });
    await expect
      .element(list.getByRole("listitem").nth(0))
      .toHaveTextContent(
        "L'abonnement Team de « Studio Ada » sera résilié : il prendra fin le 22 décembre 2026.",
      );
    await expect
      .element(list.getByRole("listitem").nth(1))
      .toHaveTextContent(
        "L'abonnement Team de « Studio Grace » sera résilié : il prendra fin à la fin de la période payée.",
      );
  });

  it("sans espace payé, n'annonce aucune résiliation", async () => {
    const screen = await renderAccount();

    await expect.element(confirmButton(screen)).toBeVisible();
    expect(screen.getByRole("list", { name: "Abonnements résiliés" }).query()).toBeNull();
  });

  it("supprime le compte à la confirmation par le mot de passe saisi, puis renvoie vers la connexion", async () => {
    const asked: string[] = [];
    const screen = await renderAccount({
      deleteAccount: (password) => {
        asked.push(password);
        return Promise.resolve(ok(undefined));
      },
    });

    await confirmWith(screen);

    await expect.element(screen.getByText("Page de connexion")).toBeVisible();
    expect(asked).toEqual([PASSWORD]);
  });

  it("demande le mot de passe actuel, masqué, avant la suppression définitive", async () => {
    const screen = await renderAccount();

    await expect.element(passwordField(screen)).toHaveAttribute("type", "password");
    await expect.element(passwordField(screen)).toHaveAttribute("autocomplete", "current-password");
    await expect.element(confirmButton(screen)).toBeDisabled();
  });

  it("ne supprime rien tant qu'aucun mot de passe n'est saisi", async () => {
    const asked: string[] = [];
    const screen = await renderAccount({
      deleteAccount: (password) => {
        asked.push(password);
        return Promise.resolve(ok(undefined));
      },
    });

    await passwordField(screen).fill("x");
    await passwordField(screen).clear();

    await expect.element(confirmButton(screen)).toBeDisabled();
    expect(asked).toEqual([]);
  });

  it.each([
    ["wrong_password", "Mot de passe incorrect."],
    ["rate_limited", "Trop d'essais. Réessayez dans quelques minutes."],
  ] as const)("sur %s, l'annonce et garde le compte ouvert", async (kind, message) => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(["my-spaces"], [STUDIO]);
    const screen = await renderAccount({
      queryClient,
      deleteAccount: () => Promise.resolve(err({ kind })),
    });

    await confirmWith(screen);

    await expect.element(screen.getByRole("alert")).toHaveTextContent(message);
    await expect.element(confirmButton(screen)).toBeEnabled();
    expect(queryClient.getQueryData(["my-spaces"])).toEqual([STUDIO]);
  });
  it("oublie les données du compte supprimé", async () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(["my-spaces"], [STUDIO]);
    const screen = await renderAccount({ queryClient });

    await confirmWith(screen);

    await expect.element(screen.getByText("Page de connexion")).toBeVisible();
    expect(queryClient.getQueryData(["my-spaces"])).toBeUndefined();
  });

  it("garde les données du compte quand la suppression est refusée", async () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(["my-spaces"], [STUDIO]);
    const screen = await renderAccount({
      queryClient,
      deleteAccount: () => Promise.resolve(err({ kind: "last_owner", spaces: [STUDIO] })),
    });

    await confirmWith(screen);

    await expect.element(screen.getByRole("alert")).toBeVisible();
    expect(queryClient.getQueryData(["my-spaces"])).toEqual([STUDIO]);
  });

  it("désactive la confirmation pendant la suppression", async () => {
    const screen = await renderAccount({ deleteAccount: () => new Promise(() => {}) });

    await confirmWith(screen);

    await expect.element(confirmButton(screen)).toBeDisabled();
  });

  it("le dernier propriétaire d'un espace nomme d'abord un successeur, sans pouvoir confirmer", async () => {
    const screen = await renderAccount({
      accountDeletion: reading(makeDeletion({ lastOwnerSpaces: [STUDIO] })),
    });

    await expect
      .element(
        screen.getByText(
          "Vous êtes le dernier propriétaire de ces espaces : nommez un autre propriétaire avant de supprimer votre compte.",
        ),
      )
      .toBeVisible();
    await screen.getByRole("link", { name: "Studio Ada" }).click();
    await expect.element(screen.getByText(`Page de l'espace ${STUDIO.id}`)).toBeVisible();
  });

  it("ne propose pas la confirmation au dernier propriétaire d'un espace", async () => {
    const screen = await renderAccount({
      accountDeletion: reading(makeDeletion({ lastOwnerSpaces: [STUDIO] })),
    });

    await expect.element(screen.getByRole("link", { name: "Studio Ada" })).toBeVisible();
    expect(confirmButton(screen).query()).toBeNull();
  });

  it("un refus du dernier propriétaire à la confirmation nomme les espaces à transmettre", async () => {
    const screen = await renderAccount({
      deleteAccount: () => Promise.resolve(err({ kind: "last_owner", spaces: [STUDIO] })),
    });

    await confirmWith(screen);

    await expect
      .element(screen.getByRole("alert"))
      .toHaveTextContent(
        "Vous êtes le dernier propriétaire de ces espaces : nommez un autre propriétaire avant de supprimer votre compte.",
      );
    await expect.element(screen.getByRole("link", { name: "Studio Ada" })).toBeVisible();
  });

  it.each(["unavailable", "invalid_response"] as const)(
    "annonce que la suppression est indisponible sur %s",
    async (kind) => {
      const screen = await renderAccount({ deleteAccount: () => Promise.resolve(err({ kind })) });

      await confirmWith(screen);

      await expect
        .element(screen.getByRole("alert"))
        .toHaveTextContent("La suppression du compte est indisponible pour le moment.");
    },
  );

  it("renvoie vers la connexion quand la suppression trouve la session expirée", async () => {
    const screen = await renderAccount({
      deleteAccount: () => Promise.resolve(err({ kind: "unauthenticated" })),
    });

    await confirmWith(screen);

    await expect.element(screen.getByText("Page de connexion")).toBeVisible();
  });

  it("renvoie vers la connexion quand le membre n'a pas de session", async () => {
    const screen = await renderAccount({
      accountDeletion: () => Promise.resolve(err("unauthenticated")),
    });

    await expect.element(screen.getByText("Page de connexion")).toBeVisible();
  });

  it.each(["unavailable", "invalid_response"] as const)(
    "annonce que la page est indisponible sur %s",
    async (failure) => {
      const screen = await renderAccount({
        accountDeletion: () => Promise.resolve(err(failure)),
      });

      await expect
        .element(screen.getByRole("alert"))
        .toHaveTextContent("La suppression du compte est indisponible pour le moment.");
      expect(confirmButton(screen).query()).toBeNull();
    },
  );
});

const CLAUDE: AuthorizedAi = {
  clientId: "client-claude",
  name: "Claude Code",
  redirectHost: "localhost:33418",
  authorizedAt: new Date("2026-11-02T12:00:00.000Z"),
  lastActivityAt: new Date("2026-11-29T12:00:00.000Z"),
};

const makeAuthorizedAi = (overrides: Partial<AuthorizedAi> = {}): AuthorizedAi => ({
  ...CLAUDE,
  ...overrides,
});

const CHATGPT = makeAuthorizedAi({
  clientId: "client-chatgpt",
  name: "ChatGPT",
  redirectHost: "chatgpt.com",
});

const authorizedAiList = (screen: Awaited<ReturnType<typeof renderAccount>>) =>
  screen.getByRole("list", { name: "IA autorisées" });

const withdrawButton = (screen: Awaited<ReturnType<typeof renderAccount>>, name: string) =>
  screen.getByRole("button", { name: `Retirer l'accès de ${name}` });

const confirmWithdrawal = (screen: Awaited<ReturnType<typeof renderAccount>>) =>
  screen.getByRole("button", { name: "Confirmer le retrait" });

const NO_AI = "Aucune IA n'a accès à votre compte.";

describe("IA autorisées dans la page compte (ADR 0064 §3)", () => {
  it("nomme chaque IA, l'hôte de sa redirection, sa date d'autorisation et sa dernière activité", async () => {
    const screen = await renderAccount({ authorizedAis: listing([CLAUDE]) });

    const item = authorizedAiList(screen).getByRole("listitem").nth(0);
    await expect.element(item).toHaveTextContent("Claude Code");
    await expect.element(item).toHaveTextContent("localhost:33418");
    await expect.element(item).toHaveTextContent("Autorisée le 2 novembre 2026");
    await expect.element(item).toHaveTextContent("Dernière activité le 29 novembre 2026");
  });

  it("dit qu'une IA dont aucune chaîne n'est active n'a aucune activité", async () => {
    const screen = await renderAccount({
      authorizedAis: listing([makeAuthorizedAi({ lastActivityAt: undefined })]),
    });

    await expect
      .element(authorizedAiList(screen).getByRole("listitem").nth(0))
      .toHaveTextContent("Aucune activité");
  });

  it("nomme une IA sans nom et sans hôte de redirection sans rien inventer", async () => {
    const screen = await renderAccount({
      authorizedAis: listing([makeAuthorizedAi({ name: undefined, redirectHost: undefined })]),
    });

    const item = authorizedAiList(screen).getByRole("listitem").nth(0);
    await expect.element(item).toHaveTextContent("IA sans nom");
    await expect.element(item).not.toHaveTextContent("localhost");
    await expect.element(withdrawButton(screen, "IA sans nom")).toBeVisible();
  });

  it("rend le nom choisi par l'IA comme un texte, jamais comme du HTML", async () => {
    const hostile = '<img src=x onerror="window.pwned=true">';
    const screen = await renderAccount({
      authorizedAis: listing([makeAuthorizedAi({ name: hostile })]),
    });

    const item = authorizedAiList(screen).getByRole("listitem").nth(0);
    await expect.element(item).toHaveTextContent(hostile);
    expect(item.element().querySelector("img")).toBeNull();
  });

  it("dit clairement qu'aucune IA n'a accès au compte", async () => {
    const screen = await renderAccount({ authorizedAis: listing([]) });

    await expect.element(screen.getByText(NO_AI)).toBeVisible();
    expect(authorizedAiList(screen).query()).toBeNull();
  });

  it.each(["unavailable", "invalid_response"] as const)(
    "annonce que la liste est indisponible sur %s, sans masquer la suppression du compte",
    async (failure) => {
      const screen = await renderAccount({
        authorizedAis: () => Promise.resolve(err(failure)),
      });

      await expect
        .element(screen.getByRole("alert"))
        .toHaveTextContent("La liste des IA autorisées est indisponible pour le moment.");
      await expect.element(confirmButton(screen)).toBeVisible();
    },
  );

  it("renvoie vers la connexion quand la liste trouve la session expirée", async () => {
    const screen = await renderAccount({
      authorizedAis: () => Promise.resolve(err("unauthenticated")),
    });

    await expect.element(screen.getByText("Page de connexion")).toBeVisible();
  });
});

describe("retrait de l'accès d'une IA depuis la page compte (ADR 0064 §1 et §7)", () => {
  it("demande une confirmation dans la page avant de retirer quoi que ce soit", async () => {
    const asked: string[] = [];
    const screen = await renderAccount({
      authorizedAis: listing([CLAUDE]),
      withdrawAuthorizedAi: (clientId) => {
        asked.push(clientId);
        return Promise.resolve(ok(undefined));
      },
    });

    await withdrawButton(screen, "Claude Code").click();

    await expect
      .element(
        screen.getByText("Retirer l'accès de « Claude Code » ?", {
          exact: false,
        }),
      )
      .toBeVisible();
    await expect.element(confirmWithdrawal(screen)).toBeVisible();
    expect(asked).toEqual([]);
  });

  it("retire l'IA confirmée, puis sa ligne disparaît et les autres restent", async () => {
    const asked: string[] = [];
    const remaining = { ais: [CLAUDE, CHATGPT] };
    const screen = await renderAccount({
      authorizedAis: () => Promise.resolve(ok(remaining.ais)),
      withdrawAuthorizedAi: (clientId) => {
        asked.push(clientId);
        remaining.ais = remaining.ais.filter((ai) => ai.clientId !== clientId);
        return Promise.resolve(ok(undefined));
      },
    });

    await withdrawButton(screen, "Claude Code").click();
    await confirmWithdrawal(screen).click();

    await expect.element(withdrawButton(screen, "Claude Code")).not.toBeInTheDocument();
    await expect.element(withdrawButton(screen, "ChatGPT")).toBeVisible();
    expect(asked).toEqual(["client-claude"]);
  });

  it("la ligne retirée disparaît sans relire la liste", async () => {
    const screen = await renderAccount({
      authorizedAis: listing([CLAUDE, CHATGPT]),
    });

    await withdrawButton(screen, "Claude Code").click();
    await confirmWithdrawal(screen).click();

    await expect.element(withdrawButton(screen, "Claude Code")).not.toBeInTheDocument();
    await expect.element(withdrawButton(screen, "ChatGPT")).toBeVisible();
  });

  it("le dernier retrait laisse la page dire qu'aucune IA n'a accès au compte", async () => {
    const screen = await renderAccount({ authorizedAis: listing([CLAUDE]) });

    await withdrawButton(screen, "Claude Code").click();
    await confirmWithdrawal(screen).click();

    await expect.element(screen.getByText(NO_AI)).toBeVisible();
  });

  it("annuler la confirmation ne retire rien et garde la ligne", async () => {
    const asked: string[] = [];
    const screen = await renderAccount({
      authorizedAis: listing([CLAUDE]),
      withdrawAuthorizedAi: (clientId) => {
        asked.push(clientId);
        return Promise.resolve(ok(undefined));
      },
    });

    await withdrawButton(screen, "Claude Code").click();
    await screen.getByRole("button", { name: "Annuler" }).click();

    await expect.element(withdrawButton(screen, "Claude Code")).toBeVisible();
    expect(confirmWithdrawal(screen).query()).toBeNull();
    expect(asked).toEqual([]);
  });

  it("désactive la confirmation pendant le retrait", async () => {
    const screen = await renderAccount({
      authorizedAis: listing([CLAUDE]),
      withdrawAuthorizedAi: () => new Promise(() => {}),
    });

    await withdrawButton(screen, "Claude Code").click();
    await confirmWithdrawal(screen).click();

    await expect.element(confirmWithdrawal(screen)).toBeDisabled();
  });

  it.each(["unavailable", "invalid_response"] as const)(
    "sur %s, annonce que le retrait a échoué et garde la ligne",
    async (failure) => {
      const screen = await renderAccount({
        authorizedAis: listing([CLAUDE]),
        withdrawAuthorizedAi: () => Promise.resolve(err(failure)),
      });

      await withdrawButton(screen, "Claude Code").click();
      await confirmWithdrawal(screen).click();

      await expect
        .element(screen.getByRole("alert"))
        .toHaveTextContent("Le retrait de l'accès est indisponible pour le moment.");
      await expect.element(confirmWithdrawal(screen)).toBeEnabled();
      await expect
        .element(authorizedAiList(screen).getByRole("listitem").nth(0))
        .toHaveTextContent("Claude Code");
    },
  );

  it("renvoie vers la connexion quand le retrait trouve la session expirée", async () => {
    const screen = await renderAccount({
      authorizedAis: listing([CLAUDE]),
      withdrawAuthorizedAi: () => Promise.resolve(err("unauthenticated")),
    });

    await withdrawButton(screen, "Claude Code").click();
    await confirmWithdrawal(screen).click();

    await expect.element(screen.getByText("Page de connexion")).toBeVisible();
  });
});
