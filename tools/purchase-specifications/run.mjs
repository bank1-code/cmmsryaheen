import { startVitest } from "vitest/node";
import base from "../maintenance-team-tickets/execution-vitest.config.mjs";

const files = [
  "server/tests/purchaseSpecificationsGuard.test.ts",
  "server/tests/inventoryIssueUnitApproval.test.ts",
  "server/tests/purchaseSpecificationsService.test.ts",
  "server/tests/purchaseSpecificationRejectionPhotos.test.ts",
  "server/tests/purchaseSpecificationRejectionPhotosBatch.test.ts",
  "server/tests/purchaseSpecificationsRejectionMedia.test.ts",
  "server/tests/purchaseSpecificationsRejectionImage.test.ts",
  "server/tests/purchaseSpecificationsPartial.test.ts",
  "server/tests/purchaseSpecificationsPartialCompletion.test.ts",
  "server/tests/purchaseSpecificationsPartialMovement.test.ts",
  "server/tests/purchaseSpecificationsPartialReaders.test.ts",
  "server/tests/purchaseSpecificationsPartialSupplierReturn.test.ts",
  "server/tests/purchaseSpecificationsRpc.test.ts",
  "server/tests/purchaseSpecificationsWriters.test.ts",
  "server/tests/purchaseSpecificationsUi.test.tsx",
  "server/tests/purchaseGroupedReceipt.test.ts",
  "server/tests/purchaseSpecificationsCoverage.test.ts",
  "server/tests/purchaseSpecificationsDraft.test.ts",
];
const runner = await startVitest("test", files, { config: false, watch: false }, {
  ...base,
  test: { ...base.test, include: files },
});
process.exitCode = !runner || runner.state.getFiles().length !== files.length
  || runner.state.getFiles().some(file => file.result?.state === "fail")
  || runner.state.getUnhandledErrors().length ? 1 : 0;
await runner?.close();
