import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
const source=readFileSync("server/_core/db/warehouses.ts","utf8");
const ast=ts.createSourceFile("warehouse.ts",source,ts.ScriptTarget.Latest,true);
const fn=ast.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text==="createSubWarehouse")!;
const code=ts.transpileModule(`(${fn.getText(ast).replace(/^export /,"")})`,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
function fixture(enabled=false){
 const values=vi.fn(async(_data:any)=>[{insertId:23}]);
 const select=vi.fn(()=>{throw Error("Unexpected Catalog query");});
 const db={select,insert:()=>({values})};
 const create=vm.runInNewContext(code,{getDb:async()=>db,isCatalogEnabled:()=>enabled,randomUUID:()=>"12345678-1234-1234-1234-123456789abc",warehouses:{}});
 return {create,values,select};
}
describe("Optional Catalog warehouse identity",()=>{
 it("creates a branch with independent identity and no taxonomy read when Catalog is off",async()=>{
  const f=fixture();expect(await f.create({nameAr:"مستودع",nameEn:"Warehouse"})).toBe(23);
  expect(f.select).not.toHaveBeenCalled();expect(f.values).toHaveBeenCalledWith(expect.objectContaining({catalogNodeId:null,type:"branch",code:"SUB-1234567812341234",isActive:1}));
 });
 it("rejects a hidden taxonomy reference without inserting anything",async()=>{
  const f=fixture();await expect(f.create({nameAr:"مستودع",catalogNodeId:5})).rejects.toThrow("غير متاح");expect(f.values).not.toHaveBeenCalled();
 });
 it("retains the required Catalog classification in enabled mode",async()=>{
  const f=fixture(true);await expect(f.create({nameAr:"مستودع"})).rejects.toThrow("إلزامي");expect(f.values).not.toHaveBeenCalled();
 });
});
