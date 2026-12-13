import {branchWhere, currentBranches} from "../authz/branch-scope";
// ============================================================
// db/reports.ts — تقارير الأداء ولوحة التحكم
// (مُقسَّم من db.ts الأصلي حسب المجال الوظيفي)
// ============================================================
import { eq, desc, asc, and, sql, count, sum, inArray, notInArray, like, or, gte, lte, lt, isNull, isNotNull, ne } from "drizzle-orm";
import { drizzle } from "drizzle-orm/mysql2";
import { alias } from "drizzle-orm/mysql-core";
import mysql from "mysql2/promise";
import {
  InsertUser, users, tickets, purchaseOrders, purchaseOrderItems,
  inventory, inventoryTransactions, notifications, auditLogs,
  ticketStatusHistory, attachments, sites, backups,
  assets, assetSpareParts, assetMetrics,
  twoFactorSecrets, twoFactorAuditLogs,
  pushSubscriptions, sections, technicians, inspectionResults,
  type InsertAsset, type InsertSection, type InsertInspectionResult,
  assetCategories,
  centerCategories,
  procurementComments,
  type InsertProcurementComment,
  warehouseReceipts,
  warehouseReturns,
  warehouseReceiptItems,
  ocrJobs,
  type InsertWarehouseReceipt,
  type InsertWarehouseReturn,
  ticketConfirmations,
  type InsertTicketConfirmation,
  deliveryDocuments,
  returnDocuments,
  deliveryNumberCounter,
  itemBarcodeCounter,
  disposalOperations,
  disposalItems,
  disposalNumberCounter,
  poPricingBatches,
  type InsertPOPricingBatch,
  inventoryCountOperations,
  inventoryCountItems,
  inventorySettlements,
  inventorySettlementItems,
  inventoryCountNumberCounter,
  inventorySettlementNumberCounter,
} from "../../../drizzle/schema";
import { ENV } from '../env';


import { getDb } from "./client";
import { TICKET_CLOSED_STATUSES } from "../../../shared/ticketUiRules";
import { groupReadRows, readScopeChunks } from "../authz/read-batch";

const closedTicketStatuses = Array.from(TICKET_CLOSED_STATUSES) as (typeof tickets.$inferSelect)["status"][];

// ============================================================
// TECHNICIAN PERFORMANCE REPORT
// ============================================================
export async function getTechnicianPerformance(filters?: { dateFrom?: Date; dateTo?: Date; siteId?: number; sectionId?: number; technicianName?: string }) {
  const db = await getDb();
  if (!db) return [];

  const dateFrom = filters?.dateFrom;
  const dateTo = filters?.dateTo;
  const technicianName = filters?.technicianName?.trim().toLowerCase();
  const withDateFilter = (baseConditions: any[], dateField: any) => {
    const conds = [...baseConditions, branchWhere("tickets")];
    if (dateFrom) conds.push(gte(dateField, dateFrom));
    if (dateTo) conds.push(lte(dateField, dateTo));
    return conds;
  };
  const siteSection: any[] = [];
  if(currentBranches()) siteSection.push(branchWhere("tickets"));
  if (filters?.siteId) siteSection.push(eq(tickets.siteId, filters.siteId));
  if (filters?.sectionId) siteSection.push(eq(tickets.sectionId, filters.sectionId));

  let techs = await db.select().from(users).where(eq(users.role, "technician" as any));
  if (technicianName) techs = techs.filter(tech => (tech.name || "").toLowerCase().includes(technicianName));
  if (techs.length === 0) return [];

  // Retain the original six calendar windows independently of the report period.
  const trendPeriods = Array.from({ length: 6 }, (_, index) => {
    const date = new Date();
    date.setMonth(date.getMonth() - (5 - index));
    return {
      month: date.toISOString().slice(0, 7),
      start: new Date(date.getFullYear(), date.getMonth(), 1),
      end: new Date(date.getFullYear(), date.getMonth() + 1, 0, 23, 59, 59),
    };
  });
  const createdCondition = and(...withDateFilter([], tickets.createdAt));
  const completedCondition = and(createdCondition, or(eq(tickets.status, "repaired"), eq(tickets.status, "verified"), inArray(tickets.status, closedTicketStatuses)));
  const conditionalCount = (condition: any) => sql<number>`SUM(CASE WHEN ${condition ?? sql`TRUE`} THEN 1 ELSE 0 END)`.mapWith(Number);
  const metricColumns: Record<string, ReturnType<typeof conditionalCount>> = {
    totalAssigned: conditionalCount(createdCondition),
    completed: conditionalCount(completedCondition),
    inProgress: conditionalCount(and(createdCondition, eq(tickets.status, "in_progress"))),
  };
  trendPeriods.forEach((period, index) => {
    metricColumns[`monthlyAssigned${index}`] = conditionalCount(and(gte(tickets.createdAt, period.start), lte(tickets.createdAt, period.end)));
    metricColumns[`monthlyCompleted${index}`] = conditionalCount(and(inArray(tickets.status, closedTicketStatuses), gte(tickets.closedAt, period.start), lte(tickets.closedAt, period.end)));
  });

  const techIds = techs.map(tech => tech.id);
  const category = sql<string>`COALESCE(${centerCategories.name}, ${tickets.category})`;
  // Three reads per bounded ID chunk, rather than seventeen reads per technician.
  // No authorization result or report data is cached beyond this invocation.
  const [metrics, closures, breakdowns] = await Promise.all([
    readScopeChunks(techIds, ids => db.select({ technicianId: tickets.assignedToId, ...metricColumns })
      .from(tickets).where(and(inArray(tickets.assignedToId, ids), ...siteSection)).groupBy(tickets.assignedToId)),
    readScopeChunks(techIds, ids => db.select({ technicianId: tickets.assignedToId, createdAt: tickets.createdAt, closedAt: tickets.closedAt })
      .from(tickets).where(and(...withDateFilter([
        inArray(tickets.assignedToId, ids), inArray(tickets.status, closedTicketStatuses), ...siteSection,
      ], tickets.closedAt)))),
    readScopeChunks(techIds, ids => db.select({ technicianId: tickets.assignedToId, priority: tickets.priority, category, quantity: count() })
      .from(tickets).leftJoin(centerCategories, eq(tickets.categoryId, centerCategories.id))
      .where(and(inArray(tickets.assignedToId, ids), ...siteSection, createdCondition))
      .groupBy(tickets.assignedToId, tickets.priority, category).orderBy(asc(sql`MIN(${tickets.id})`))),
  ]);
  const metricsByTech = new Map(metrics.map(row => [Number(row.technicianId), row as Record<string, number | null>]));
  const closuresByTech = groupReadRows(closures, row => Number(row.technicianId));
  const breakdownsByTech = groupReadRows(breakdowns, row => Number(row.technicianId));

  const results = techs.map(tech => {
    const metric = metricsByTech.get(tech.id);
    const totalAssignedCount = Number(metric?.totalAssigned || 0);
    const completedCount = Number(metric?.completed || 0);
    const inProgressCount = Number(metric?.inProgress || 0);
    let totalHours = 0;
    let resolvedCount = 0;
    const resolutionTimes: number[] = [];
    for (const ticket of closuresByTech.get(tech.id) || []) {
      if (ticket.closedAt && ticket.createdAt) {
        const hours = (new Date(ticket.closedAt).getTime() - new Date(ticket.createdAt).getTime()) / (1000 * 60 * 60);
        totalHours += hours;
        resolvedCount++;
        resolutionTimes.push(hours);
      }
    }
    const avgResolutionHours = resolvedCount > 0 ? totalHours / resolvedCount : 0;
    const minResolutionHours = resolutionTimes.length > 0 ? Math.min(...resolutionTimes) : 0;
    const maxResolutionHours = resolutionTimes.length > 0 ? Math.max(...resolutionTimes) : 0;
    const priorityBreakdown: Record<string, number> = {};
    const categoryBreakdown: Record<string, number> = {};
    for (const row of breakdownsByTech.get(tech.id) || []) {
      priorityBreakdown[row.priority] = (priorityBreakdown[row.priority] || 0) + Number(row.quantity);
      categoryBreakdown[row.category] = (categoryBreakdown[row.category] || 0) + Number(row.quantity);
    }
    const monthlyTrend = trendPeriods.map((period, index) => ({
      month: period.month,
      assigned: Number(metric?.[`monthlyAssigned${index}`] || 0),
      completed: Number(metric?.[`monthlyCompleted${index}`] || 0),
    }));
    const completionRate = totalAssignedCount > 0 ? Math.round((completedCount / totalAssignedCount) * 100) : 0;
    let score = 0;
    if (totalAssignedCount > 0) {
      const rateScore = completionRate * 0.4;
      const speedScore = avgResolutionHours > 0 ? Math.max(0, (1 - avgResolutionHours / (30 * 24)) * 100) * 0.3 : 0;
      const volumeScore = Math.min(100, totalAssignedCount * 5) * 0.3;
      score = Math.round(rateScore + speedScore + volumeScore);
    }
    return {
      technician: { id: tech.id, name: tech.name, email: tech.email, phone: (tech as any).phone, department: (tech as any).department },
      totalAssigned: totalAssignedCount,
      completed: completedCount,
      inProgress: inProgressCount,
      pending: totalAssignedCount - completedCount - inProgressCount,
      completionRate,
      avgResolutionHours: Math.round(avgResolutionHours * 10) / 10,
      minResolutionHours: Math.round(minResolutionHours * 10) / 10,
      maxResolutionHours: Math.round(maxResolutionHours * 10) / 10,
      priorityBreakdown,
      categoryBreakdown,
      monthlyTrend,
      performanceScore: score,
    };
  });
  return results.sort((a, b) => b.performanceScore - a.performanceScore);
}
// ============================================================
// EXTERNAL TECHNICIAN PERFORMANCE
// ============================================================
export async function getExternalTechnicianPerformance(filters?: { dateFrom?: Date; dateTo?: Date }) {
  const db = await getDb();
  if (!db) return [];
  const dateFrom = filters?.dateFrom;
  const dateTo = filters?.dateTo;
  const withDateFilter = (baseConditions: any[], dateField: any) => {
    const conds = [...baseConditions, branchWhere("tickets")];
    if (dateFrom) conds.push(gte(dateField, dateFrom));
    if (dateTo) conds.push(lte(dateField, dateTo));
    return conds;
  };
  const techs = await db.select().from(technicians);
  const results = [];
  for (const tech of techs) {
    const baseCond = [eq(tickets.assignedTechnicianId, tech.id)];
    const dateFilteredCond = withDateFilter(baseCond, tickets.createdAt);
    const [totalAssigned] = await db.select({ cnt: count() }).from(tickets).where(and(...dateFilteredCond));
    const [completed] = await db.select({ cnt: count() }).from(tickets).where(
      and(...dateFilteredCond, or(eq(tickets.status, "repaired"), eq(tickets.status, "verified"), inArray(tickets.status, closedTicketStatuses)))
    );
    const [inProgress] = await db.select({ cnt: count() }).from(tickets).where(
      and(...dateFilteredCond, eq(tickets.status, "in_progress"))
    );
    const closedCond = withDateFilter([eq(tickets.assignedTechnicianId, tech.id), inArray(tickets.status, closedTicketStatuses)], tickets.closedAt);
    const closedTickets = await db.select({
      id: tickets.id,
      assignedAt: tickets.assignedAt,
      closedAt: tickets.closedAt,
      priority: tickets.priority,
      category: sql<string>`COALESCE(${centerCategories.name}, ${tickets.category})`,
    }).from(tickets)
      .leftJoin(centerCategories, eq(tickets.categoryId, centerCategories.id))
      .where(and(...closedCond));
    let totalHours = 0;
    let resolvedCount = 0;
    const resolutionTimes: number[] = [];
    for (const t of closedTickets) {
      if (t.closedAt && t.assignedAt) {
        const hours = (new Date(t.closedAt).getTime() - new Date(t.assignedAt).getTime()) / (1000 * 60 * 60);
        totalHours += hours;
        resolvedCount++;
        resolutionTimes.push(hours);
      }
    }
    const avgResolutionHours = resolvedCount > 0 ? totalHours / resolvedCount : 0;
    const minResolutionHours = resolutionTimes.length > 0 ? Math.min(...resolutionTimes) : 0;
    const maxResolutionHours = resolutionTimes.length > 0 ? Math.max(...resolutionTimes) : 0;
    const allTechTickets = await db
      .select({ priority: tickets.priority, category: sql<string>`COALESCE(${centerCategories.name}, ${tickets.category})` })
      .from(tickets)
      .leftJoin(centerCategories, eq(tickets.categoryId, centerCategories.id))
      .where(and(...dateFilteredCond));
    const priorityBreakdown: Record<string, number> = {};
    allTechTickets.forEach(t => { priorityBreakdown[t.priority] = (priorityBreakdown[t.priority] || 0) + 1; });
    const catBreak: Record<string, number> = {};
    allTechTickets.forEach(t => { catBreak[t.category] = (catBreak[t.category] || 0) + 1; });
    const totalAssignedCount = totalAssigned?.cnt || 0;
    const completedCount = completed?.cnt || 0;
    const completionRate = totalAssignedCount > 0 ? Math.round((completedCount / totalAssignedCount) * 100) : 0;
    let score = 0;
    if (totalAssignedCount > 0) {
      const rateScore = completionRate * 0.4;
      const speedScore = avgResolutionHours > 0 ? Math.max(0, (1 - avgResolutionHours / (30 * 24)) * 100) * 0.3 : 0;
      const volumeScore = Math.min(100, totalAssignedCount * 5) * 0.3;
      score = Math.round(rateScore + speedScore + volumeScore);
    }
    results.push({
      technician: { id: tech.id, name: tech.name, email: null, specialty: tech.specialty, status: tech.status, isExternal: true },
      totalAssigned: totalAssignedCount,
      completed: completedCount,
      inProgress: inProgress?.cnt || 0,
      pending: totalAssignedCount - completedCount - (inProgress?.cnt || 0),
      completionRate,
      avgResolutionHours: Math.round(avgResolutionHours * 10) / 10,
      minResolutionHours: Math.round(minResolutionHours * 10) / 10,
      maxResolutionHours: Math.round(maxResolutionHours * 10) / 10,
      priorityBreakdown,
      categoryBreakdown: catBreak,
      performanceScore: score,
    });
  }
  return results.sort((a, b) => b.performanceScore - a.performanceScore);
}
// ============================================================
// DASHBOARD STATS
// ============================================================
export async function getDashboardStats() {
  const db = await getDb();
  if (!db) return null;
  const [openTickets] = await db.select({ cnt: count() }).from(tickets).where(notInArray(tickets.status, closedTicketStatuses));
  const [closedToday] = await db.select({ cnt: count() }).from(tickets).where(and(inArray(tickets.status, closedTicketStatuses), gte(tickets.closedAt, sql`CURDATE()`)));
  const [criticalTickets] = await db.select({ cnt: count() }).from(tickets).where(and(eq(tickets.priority, "critical"), notInArray(tickets.status, closedTicketStatuses)));
  const [pendingPOs] = await db.select({ cnt: count() }).from(purchaseOrders).where(or(eq(purchaseOrders.status, "pending_accounting"), eq(purchaseOrders.status, "pending_management")));
  const [totalCostResult] = await db.select({ total: sum(purchaseOrderItems.actualTotalCost) }).from(purchaseOrderItems).where(or(eq(purchaseOrderItems.status, "delivered_to_warehouse"), eq(purchaseOrderItems.status, "delivered_to_requester")));
  const [pendingItems] = await db.select({ cnt: count() }).from(purchaseOrderItems).where(ne(purchaseOrderItems.status, "purchased"));
  const [purchasedItems] = await db.select({ cnt: count() }).from(purchaseOrderItems).where(eq(purchaseOrderItems.status, "purchased"));
  // New workflow stats
  const [pendingTriageCount] = await db.select({ cnt: count() }).from(tickets).where(eq(tickets.status, "pending_triage"));
  const [underInspectionCount] = await db.select({ cnt: count() }).from(tickets).where(eq(tickets.status, "under_inspection"));
  // 7-day trend: tickets created per day for the last 7 days
  const trend7: number[] = [];
  for (let i = 6; i >= 0; i--) {
    const dayStart = sql`DATE_SUB(CURDATE(), INTERVAL ${i} DAY)`;
    const dayEnd = sql`DATE_SUB(CURDATE(), INTERVAL ${i - 1} DAY)`;
    const [row] = await db.select({ cnt: count() }).from(tickets).where(
      and(gte(tickets.createdAt, dayStart as any), lt(tickets.createdAt, dayEnd as any))
    );
    trend7.push(row?.cnt || 0);
  }
  // SLA breaches: tickets in non-closed status for > 48 hours
  const [slaBreaches] = await db.select({ cnt: count() }).from(tickets).where(
    and(notInArray(tickets.status, closedTicketStatuses), lt(tickets.createdAt, sql`DATE_SUB(NOW(), INTERVAL 48 HOUR)` as any))
  );
  return {
    openTickets: openTickets?.cnt || 0,
    closedToday: closedToday?.cnt || 0,
    criticalTickets: criticalTickets?.cnt || 0,
    pendingApprovals: pendingPOs?.cnt || 0,
    totalMaintenanceCost: totalCostResult?.total || "0",
    pendingPurchaseItems: pendingItems?.cnt || 0,
    purchasedItems: purchasedItems?.cnt || 0,
    pendingTriage: pendingTriageCount?.cnt || 0,
    underInspection: underInspectionCount?.cnt || 0,
    trend7,
    slaBreaches: slaBreaches?.cnt || 0,
  };
}

