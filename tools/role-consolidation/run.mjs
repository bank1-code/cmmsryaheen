import {startVitest} from 'vitest/node';
import config from '../documents-center-perf/vitest.config.mjs';
const files=['server/tests/roleConsolidation.test.ts','server/tests/ticketsAccess.test.ts','server/tests/purchaseItemReviewAuthorization.test.ts','server/tests/purchaseItemReviewWorkflow.test.ts','server/tests/purchaseItemReviewPhase1.test.ts','server/tests/purchaseReviewRoutingBoundary.test.ts','server/tests/delegateManagerRoleParity.test.ts','server/tests/delegateManagerAssignment.test.ts','server/tests/delegateManagerUi.test.tsx','server/tests/delegateManagerDocuments.test.ts','server/tests/yourWorkPurchases.test.ts','server/tests/yourWorkOperations.test.ts',...config.test.include];
const context=await startVitest('test',[],{config:false,watch:false},{...config,test:{...config.test,include:files}});
process.exitCode=!context||context.state.getFiles().length!==files.length||context.state.getFiles().some(file=>file.result?.state==='fail')||context.state.getUnhandledErrors().length?1:0;
await context?.close();
