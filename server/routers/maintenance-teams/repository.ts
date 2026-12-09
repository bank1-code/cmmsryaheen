import type { SQL } from "drizzle-orm";


export interface TeamDatabaseTransaction {
  execute(query: SQL): Promise<unknown>;
}

export interface TeamDatabase extends TeamDatabaseTransaction {
  transaction<T>(work: (tx: TeamDatabaseTransaction) => Promise<T>): Promise<T>;
}