import { describe, expect, it } from "vitest";
import { createDemo } from "../maintenance-team-tickets/testing/fixture";
import { isDirectMaterialExecutor } from "../../shared/maintenance-team-tickets/direct-executor";
import { remainingReturn } from "../../shared/maintenance-team-tickets/model";

async function direct(quantity = 3) {
  const d = createDemo();
  await d.store.transaction(async s => {
    s.teams = []; s.memberships = [];
    s.users.find(u => u.id === 3)!.role = "it_member";
    const ticket = s.tickets[0];
    ticket.assignmentMode = "name";
    ticket.assignedToId = 3;
    ticket.responsibleDepartment = "maintenance_report_department_it";
    s.assignments.push({id: 50, ticketId: ticket.ticketId, ticketItemId: ticket.ticketItemId,
      ticketNumber: ticket.ticketNumber, title: ticket.title, teamId: 0, directExecutorId: 3,
      warehouseId: 10, responsibleManagerId: 1, location: ticket.location,
      stage: "waiting_material", revision: 0, materialRound: 1, assignedById: 3});
    s.needs.push({id: 51, assignmentId: 50, round: 1, catalogItemId: 102,
      name: "فلتر تكييف", originalName: "فلتر تكييف", unit: "قطعة", requested: quantity,
      used: null, requestedById: 3, warehouseId: 10});
  });
  let key = 0;
  const command = async () => ({assignmentId: 50,
    expectedRevision: (await d.store.read()).assignments[0].revision,
    operationKey: `direct:${++key}`});
  return {...d, command};
}

describe("direct IT material execution without teams or branch warehouses", () => {
  it("reads only the current active named executor, including consecutive reassignments", async () => {
    const d = await direct();
    expect((await d.service.read(3)).assignments.map(a => a.id)).toEqual([50]);
    expect((await d.service.read(4)).assignments).toEqual([]);
    await d.store.transaction(async s => { s.tickets[0].assignedToId = 4; });
    expect((await d.service.read(3)).assignments).toEqual([]);
    const s = await d.store.read();
    expect(isDirectMaterialExecutor(s, s.assignments[0], s.users.find(u => u.id === 3)!)).toBe(false);
  });

  it("does not subtract the main balance twice when purchasing a shortage", async () => {
    const d = await direct(10); // main has eight units in the physical fixture
    expect(await d.service.prepareSupply(2, 50, 51, "purchase")).toMatchObject({
      warehouseId: 10, mainWarehouseId: 10, quantity: 2, branch: 8, availableMain: 0,
    });
    await expect(d.service.prepareSupply(2, 50, 51, "transfer")).rejects.toMatchObject({code:"CONFLICT"});
  });

  it("issues once from main to the assigned IT executor, records use and returns to the same lot at original cost", async () => {
    const d = await direct();
    const c = await d.command();
    await d.service.issueByWarehouse(2, c, 51, 3);
    await d.service.issueByWarehouse(2, c, 51, 3);
    let s = await d.store.read();
    expect(s.assignments[0].stage).toBe("ready_to_repair");
    expect(s.deliveries).toHaveLength(1);
    expect(s.deliveries[0]).toMatchObject({receivedById:3, quantity:3});
    expect((await d.store.inspectPhysical()).deliveries[0]).toMatchObject({warehouseId:10});
    await d.service.submitOutcome(3, await d.command(), "fixed", {
      note: "تم الإصلاح واستخدام قطعتين", usages: [{catalogItemId:102,used:2}],
    });
    expect(remainingReturn(await d.store.read(), 51)).toBe(1);
    const returnCommand = await d.command();
    await d.service.confirmReturn(2, returnCommand, 51);
    await d.service.confirmReturn(2, returnCommand, 51);
    s = await d.store.read();
    const physical = await d.store.inspectPhysical();
    expect(remainingReturn(s, 51)).toBe(0);
    expect(physical.receipts).toHaveLength(1);
    expect(physical.receipts[0]).toMatchObject({lotId:s.deliveries[0].lotId, originalCost:9, quantity:1});
    expect(physical.lots.find(lot => lot.id === s.deliveries[0].lotId)?.quantity).toBe(6);
  });

  it("denies a foreign recipient and inactive executor without physical writes", async () => {
    const d = await direct();
    const before = await d.store.inspectPhysical();
    await expect(d.service.issueByWarehouse(2, await d.command(), 51, 4)).rejects.toMatchObject({code:"FORBIDDEN"});
    await d.store.transaction(async s => { s.users.find(u=>u.id===3)!.active = false; });
    await expect(d.service.issueByWarehouse(2, await d.command(), 51, 3)).rejects.toMatchObject({code:"FORBIDDEN"});
    expect(await d.store.inspectPhysical()).toEqual(before);
  });

  it("does not post stock or advance the request after an issue failure", async () => {
    const d = await direct();
    const before = await d.store.inspectPhysical();
    d.store.failNextIssue = true;
    await expect(d.service.issueByWarehouse(2, await d.command(), 51, 3)).rejects.toMatchObject({code:"UNAVAILABLE"});
    expect(await d.store.inspectPhysical()).toEqual(before);
    expect((await d.store.read()).assignments[0].stage).toBe("waiting_material");
  });
});
