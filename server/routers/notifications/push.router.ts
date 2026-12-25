import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { router, publicProcedure, protectedProcedure } from "../_shared/procedures";
import * as db from "../../_core/db";

export const pushRouter = router({
  getVapidPublicKey: publicProcedure.query(() => {
    return { publicKey: process.env.VAPID_PUBLIC_KEY || "" };
  }),

  subscribe: protectedProcedure.input(z.object({
    endpoint: z.string().url(),
    p256dh: z.string().min(1),
    auth: z.string().min(1),
    userAgent: z.string().optional(),
  })).mutation(async ({ input, ctx }) => {
    if (process.env.WEB_PUSH_ENABLED === "false") {
      throw new TRPCError({ code: "PRECONDITION_FAILED", message: "إشعارات الجوال معطلة على الخادم" });
    }
    const id = await db.savePushSubscription({
      userId: ctx.user.id,
      endpoint: input.endpoint,
      p256dh: input.p256dh,
      auth: input.auth,
      userAgent: input.userAgent,
    });
    if (!id) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "تعذر حفظ اشتراك الجهاز" });
    return { success: true };
  }),

  unsubscribe: protectedProcedure.input(z.object({
    endpoint: z.string(),
  })).mutation(async ({ input, ctx }) => {
    await db.deletePushSubscription(input.endpoint, ctx.user.id);
    return { success: true };
  }),

  getStatus: protectedProcedure.query(async ({ ctx }) => {
    const subs = await db.getPushSubscriptionsByUser(ctx.user.id);
    return { subscribed: subs.length > 0, count: subs.length };
  }),
});
