import { describe, expect, it } from "vitest";

import { ACTIONS, type Action, allowedActionsOf, can, type Membership } from "../can.ts";

const makeMembership = (overrides: Partial<Membership> = {}): Membership => ({
  spaceId: "6d1f0c2e-3a4b-4c5d-8e6f-7a8b9c0d1e2f",
  userId: "4f2a9c1e-7b3d-4e8a-9f10-2c5d6e7f8a9b",
  role: "editor",
  ...overrides,
});

const OWNER = makeMembership({ role: "owner" });
const EDITOR = makeMembership({ role: "editor" });

describe("can : ce que peut faire un membre dans un espace (ADR 0017 §3)", () => {
  it.each<[string, Action, boolean, Membership | undefined]>([
    ["un propriétaire", "space.read", true, OWNER],
    ["un propriétaire", "project.create", true, OWNER],
    ["un propriétaire", "member.invite", true, OWNER],
    ["un propriétaire", "member.leave", true, OWNER],
    ["un propriétaire", "token.create", true, OWNER],
    ["un propriétaire", "token.delete", true, OWNER],
    ["un propriétaire", "proposal.review", true, OWNER],
    ["un propriétaire", "token.declareFigmaState", true, OWNER],
    ["un propriétaire", "mode.create", true, OWNER],
    ["un propriétaire", "member.manage", true, OWNER],
    ["un propriétaire", "subscription.checkout", true, OWNER],
    ["un propriétaire", "project.setFigmaFile", true, OWNER],
    ["un propriétaire", "project.setCodeRepository", true, OWNER],
    ["un éditeur", "space.read", true, EDITOR],
    ["un éditeur", "project.create", false, EDITOR],
    ["un éditeur", "member.invite", false, EDITOR],
    ["un éditeur", "member.leave", true, EDITOR],
    ["un éditeur", "token.create", true, EDITOR],
    ["un éditeur", "token.delete", true, EDITOR],
    ["un éditeur", "proposal.review", true, EDITOR],
    ["un éditeur", "token.declareFigmaState", true, EDITOR],
    ["un éditeur", "mode.create", true, EDITOR],
    ["un éditeur", "member.manage", false, EDITOR],
    ["un éditeur", "subscription.checkout", false, EDITOR],
    ["un éditeur", "project.setFigmaFile", true, EDITOR],
    ["un éditeur", "project.setCodeRepository", true, EDITOR],
    ["un non-membre", "space.read", false, undefined],
    ["un non-membre", "project.create", false, undefined],
    ["un non-membre", "member.invite", false, undefined],
    ["un non-membre", "member.leave", false, undefined],
    ["un non-membre", "token.create", false, undefined],
    ["un non-membre", "token.delete", false, undefined],
    ["un non-membre", "proposal.review", false, undefined],
    ["un non-membre", "token.declareFigmaState", false, undefined],
    ["un non-membre", "mode.create", false, undefined],
    ["un non-membre", "member.manage", false, undefined],
    ["un non-membre", "subscription.checkout", false, undefined],
    ["un non-membre", "project.setFigmaFile", false, undefined],
    ["un non-membre", "project.setCodeRepository", false, undefined],
  ])("%s, pour %s : %s", (_who, action, allowed, membership) => {
    expect(can({ membership, action })).toBe(allowed);
  });
});

describe("allowedActionsOf : les actions qu'un rôle accorde, pour les clients (ADR 0044 §5)", () => {
  it("un propriétaire reçoit toutes les actions, dans l'ordre du domaine", () => {
    expect(allowedActionsOf("owner")).toEqual(ACTIONS);
  });

  it("un éditeur reçoit proposal.review, sans inviter, gérer les membres ni créer de projet", () => {
    expect(allowedActionsOf("editor")).toEqual([
      "space.read",
      "member.leave",
      "project.setFigmaFile",
      "project.setCodeRepository",
      "token.create",
      "token.delete",
      "token.declareFigmaState",
      "mode.create",
      "proposal.review",
    ]);
  });

  it.each(["owner", "editor"] as const)("pour %s, suit can() action par action", (role) => {
    const membership = makeMembership({ role });

    expect(allowedActionsOf(role)).toEqual(ACTIONS.filter((action) => can({ membership, action })));
  });

  it("le domaine connaît les 13 actions, chacune une fois", () => {
    expect(new Set(ACTIONS).size).toBe(13);
  });
});
