import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { router, protectedProcedure } from "../_shared/procedures";
import * as db from "../../_core/db";
import { storagePut } from "../../_core/storage";

export const backupsRouter = router({
  list: protectedProcedure.query(async ({ ctx }) => {
    if (!["owner", "admin"].includes(ctx.user.role)) throw new TRPCError({ code: "FORBIDDEN", message: "ليس لديك صلاحية" });
    return db.getBackups();
  }),

  create: protectedProcedure.input(z.object({
    description: z.string().optional(),
  }).optional()).mutation(async ({ input, ctx }) => {
    if (!["owner", "admin"].includes(ctx.user.role)) throw new TRPCError({ code: "FORBIDDEN", message: "ليس لديك صلاحية" });
    
    // Export all data
    const exportResult = await db.exportAllTablesData();
    if (!exportResult) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "فشل تصدير البيانات" });

    const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
    const backupName = `backup-${timestamp}`;
    const jsonData = JSON.stringify(exportResult.data, null, 2);
    const buffer = Buffer.from(jsonData, "utf-8");
    
    // Upload to S3
    const fileKey = `cmms/backups/${backupName}.json`;
    const { url } = await storagePut(fileKey, buffer, "application/json");

    // Save backup record
    const id = await db.createBackup({
      name: backupName,
      description: input?.description || `نسخة احتياطية - ${new Date().toLocaleDateString("ar-SA")}`,
      fileUrl: url,
      fileKey,
      fileSize: buffer.length,
      tablesCount: exportResult.tablesCount,
      recordsCount: exportResult.recordsCount,
      createdById: ctx.user.id,
    });

    await db.createAuditLog({
      userId: ctx.user.id,
      action: "create_backup",
      entityType: "backup",
      entityId: id!,
      newValues: { name: backupName, tablesCount: exportResult.tablesCount, recordsCount: exportResult.recordsCount },
    });

    return { id, name: backupName, tablesCount: exportResult.tablesCount, recordsCount: exportResult.recordsCount, fileUrl: url };
  }),

  restore: protectedProcedure.input(z.object({
    id: z.number(),
  })).mutation(async ({ input, ctx }) => {
    if (!["owner", "admin"].includes(ctx.user.role)) throw new TRPCError({ code: "FORBIDDEN", message: "ليس لديك صلاحية" });
    
    // The legacy export includes only eleven tables. Restoring it would leave
    // current inventory/material/workflow references inconsistent. Keep the RPC
    // explicitly unavailable before loading a file or touching persisted data.
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "الاستعادة غير متاحة: هذا تصدير جزئي لبيانات النظام وليس نسخة شاملة قابلة للاستعادة.",
    });
  }),

  delete: protectedProcedure.input(z.object({ id: z.number() })).mutation(async ({ input, ctx }) => {
    if (!["owner", "admin"].includes(ctx.user.role)) throw new TRPCError({ code: "FORBIDDEN", message: "ليس لديك صلاحية" });
    const backup = await db.getBackupById(input.id);
    if (!backup) throw new TRPCError({ code: "NOT_FOUND", message: "النسخة الاحتياطية غير موجودة" });
    await db.deleteBackup(input.id);
    await db.createAuditLog({
      userId: ctx.user.id,
      action: "delete_backup",
      entityType: "backup",
      entityId: input.id,
      oldValues: { name: backup.name },
    });
    return { success: true };
  }),
});
