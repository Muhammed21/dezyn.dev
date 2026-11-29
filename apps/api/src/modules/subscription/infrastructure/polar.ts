import { createPolarCore, errors, webhooks } from "@polar-sh/sdk/2027-01";
import { createCheckouts } from "@polar-sh/sdk/2027-01/services/checkouts";
import { createCustomerSessions } from "@polar-sh/sdk/2027-01/services/customer_sessions";
import { listOrders } from "@polar-sh/sdk/2027-01/services/orders";
import { createRefunds, listRefunds } from "@polar-sh/sdk/2027-01/services/refunds";
import {
  revokeSubscriptions,
  updateSubscriptions,
} from "@polar-sh/sdk/2027-01/services/subscriptions";
import { z } from "zod";

import { errorDetails, type LogSink } from "#platform/logging.ts";
import { err, ok, type Result } from "@repo/result";

import type {
  MerchantNotification,
  MerchantOfRecord,
  NotificationFailure,
  NotificationReader,
} from "../application/merchant-of-record.ts";

export type PolarServer = "sandbox" | "production";

const PolarSubscriptionEvent = z.object({
  type: z.string().startsWith("subscription."),
  data: z.object({
    id: z.string(),
    status: z.string(),
    cancel_at_period_end: z.boolean(),
    current_period_end: z.iso.datetime({ offset: true }).nullable(),
    created_at: z.iso.datetime({ offset: true }),
    modified_at: z.iso.datetime({ offset: true }).nullable(),
    metadata: z.record(z.string(), z.unknown()),
    customer: z.object({ external_id: z.string().nullable() }),
  }),
});

const SubscriptionType = z.object({ type: z.string().startsWith("subscription.") });

const OrderRefundedType = z.object({ type: z.literal("order.refunded") });

const PolarOrderRefundedEvent = OrderRefundedType.extend({
  data: z.object({ id: z.string(), status: z.string(), subscription_id: z.string().nullable() }),
});

const notificationOf = (payload: unknown): Result<MerchantNotification, NotificationFailure> => {
  if (OrderRefundedType.safeParse(payload).success) {
    const { id, status, subscription_id } = PolarOrderRefundedEvent.parse(payload).data;
    return ok({
      kind: "order_refunded",
      refund: { orderId: id, subscriptionId: subscription_id ?? undefined, orderStatus: status },
    });
  }
  if (!SubscriptionType.safeParse(payload).success) {
    return ok({ kind: "other", type: z.object({ type: z.string() }).parse(payload).type });
  }
  const parsed = PolarSubscriptionEvent.safeParse(payload);
  if (!parsed.success) {
    return err("malformed");
  }
  const { type, data } = parsed.data;
  const referenceId = data.metadata["referenceId"];
  return ok({
    kind: "subscription",
    event: {
      type,
      spaceId: typeof referenceId === "string" ? referenceId : undefined,
      payerId: data.customer.external_id ?? undefined,
      subscriptionId: data.id,
      status: data.status,
      cancelAtPeriodEnd: data.cancel_at_period_end,
      currentPeriodEnd:
        data.current_period_end === null ? undefined : new Date(data.current_period_end),
      modifiedAt: new Date(data.modified_at ?? data.created_at),
    },
  });
};

export const polarNotificationReader = ({
  webhookSecret,
}: {
  readonly webhookSecret: string;
}): NotificationReader => ({
  read: async (body, headers) => {
    try {
      return notificationOf(await webhooks.validateEvent(body, { ...headers }, webhookSecret));
    } catch (error) {
      if (error instanceof webhooks.PolarWebhookUnknownTypeError) {
        return ok({ kind: "other", type: error.eventType ?? "" });
      }
      if (error instanceof webhooks.PolarWebhookVerificationError) {
        return err("invalid_signature");
      }
      return err("malformed");
    }
  },
});

const REFUSED_SUBSCRIPTION_KEY = "dezyn_refused_subscription_id";

const REFUND_COMMENT = "Abonnement payé par un utilisateur qui n'est pas propriétaire de l'espace";

const PAGE_LIMIT = 100;

const PolarPagination = z.object({
  items: z.array(z.unknown()),
  pagination: z.object({ max_page: z.number().int() }),
});

const allPagesOf = async <T>({
  listPage,
  item,
}: {
  readonly listPage: (query: { readonly page: number; readonly limit: number }) => Promise<unknown>;
  readonly item: z.ZodType<T>;
}): Promise<readonly T[]> => {
  const first = PolarPagination.parse(await listPage({ page: 1, limit: PAGE_LIMIT }));
  const next = await Promise.all(
    Array.from({ length: Math.max(first.pagination.max_page - 1, 0) }, async (_, index) =>
      PolarPagination.parse(await listPage({ page: index + 2, limit: PAGE_LIMIT })),
    ),
  );
  return [first, ...next].flatMap(({ items }) => z.array(item).parse(items));
};

const PolarOrder = z.object({
  id: z.string(),
  paid: z.boolean(),
  refundable_amount: z.number().int(),
});

const PolarRefund = z.object({
  order_id: z.string(),
  status: z.string(),
  metadata: z.record(z.string(), z.unknown()),
});

const LIVE_REFUND_STATUSES: ReadonlySet<string> = new Set(["pending", "succeeded"]);

const refundedOrdersOf = (
  refunds: readonly z.infer<typeof PolarRefund>[],
  subscriptionId: string,
) =>
  new Set(
    refunds
      .filter(
        ({ status, metadata }) =>
          LIVE_REFUND_STATUSES.has(status) && metadata[REFUSED_SUBSCRIPTION_KEY] === subscriptionId,
      )
      .map(({ order_id }) => order_id),
  );

export const polarMerchantOfRecord = ({
  accessToken,
  server,
  teamProductId,
  log,
  baseUrl,
}: {
  readonly accessToken: string;
  readonly server: PolarServer;
  readonly teamProductId: string;
  readonly log: LogSink;
  readonly baseUrl?: string;
}): MerchantOfRecord => {
  const client = createPolarCore({
    accessToken,
    environment: server,
    ...(baseUrl === undefined ? {} : { baseUrl }),
  });
  return {
    createCheckout: async ({ spaceId, payerId, successUrl }) => {
      try {
        const checkout = await createCheckouts(client)({
          products: [teamProductId],
          external_customer_id: payerId,
          metadata: { referenceId: spaceId },
          success_url: successUrl,
        });
        return ok({ url: checkout.url });
      } catch (error) {
        log({ level: "error", msg: "polar checkout failed", spaceId, ...errorDetails(error) });
        return err("unavailable");
      }
    },
    createPortal: async ({ spaceId, payerId, returnUrl }) => {
      try {
        const session = await createCustomerSessions(client)({
          external_customer_id: payerId,
          return_url: returnUrl,
        });
        return ok({ url: session.customer_portal_url });
      } catch (error) {
        log({
          level: "error",
          msg: "polar customer portal failed",
          spaceId,
          ...errorDetails(error),
        });
        return err("unavailable");
      }
    },
    cancelAtPeriodEnd: async ({ spaceId, subscriptionId }) => {
      try {
        await updateSubscriptions(client)(subscriptionId, { cancel_at_period_end: true });
        return ok(undefined);
      } catch (error) {
        log({
          level: "error",
          msg: "polar cancel at period end failed",
          spaceId,
          subscriptionId,
          ...errorDetails(error),
        });
        return err("unavailable");
      }
    },
    revokeNow: async ({ spaceId, subscriptionId }) => {
      try {
        await revokeSubscriptions(client)(subscriptionId);
        return ok(undefined);
      } catch (error) {
        if (error instanceof errors.AlreadyCanceledSubscription) {
          return ok(undefined);
        }
        log({
          level: "warn",
          msg: "polar revoke failed",
          spaceId,
          subscriptionId,
          ...errorDetails(error),
        });
        return err("unavailable");
      }
    },
    refundAll: async ({ spaceId, subscriptionId }) => {
      try {
        const orders = (
          await allPagesOf({
            listPage: (page) => listOrders(client)({ subscription_id: subscriptionId, ...page }),
            item: PolarOrder,
          })
        ).filter(({ paid }) => paid);
        if (orders.length === 0) {
          log({
            level: "warn",
            msg: "polar refund failed: no paid order yet",
            spaceId,
            subscriptionId,
          });
          return err("unavailable");
        }
        const refunded = refundedOrdersOf(
          await allPagesOf({
            listPage: (page) => listRefunds(client)({ subscription_id: subscriptionId, ...page }),
            item: PolarRefund,
          }),
          subscriptionId,
        );
        const refundable = orders.filter(
          ({ id, refundable_amount }) => refundable_amount > 0 && !refunded.has(id),
        );
        await Promise.all(
          refundable.map(async ({ id, refundable_amount }) => {
            try {
              await createRefunds(client)({
                order_id: id,
                amount: refundable_amount,
                reason: "other",
                comment: REFUND_COMMENT,
                metadata: { [REFUSED_SUBSCRIPTION_KEY]: subscriptionId },
              });
            } catch (error) {
              if (!(error instanceof errors.RefundedAlready)) {
                throw error;
              }
            }
          }),
        );
        return ok(undefined);
      } catch (error) {
        log({
          level: "warn",
          msg: "polar refund failed",
          spaceId,
          subscriptionId,
          ...errorDetails(error),
        });
        return err("unavailable");
      }
    },
  };
};

export const unavailableMerchantOfRecord: MerchantOfRecord = {
  createCheckout: async () => err("unavailable"),
  createPortal: async () => err("unavailable"),
  cancelAtPeriodEnd: async () => err("unavailable"),
  revokeNow: async () => err("unavailable"),
  refundAll: async () => err("unavailable"),
};

export const unavailableNotificationReader: NotificationReader = {
  read: async () => err("unavailable"),
};
