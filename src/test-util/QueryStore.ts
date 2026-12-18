import type { SparqlTableResult } from "@/sparql_queries";

export interface QueryStoreProvider {
  storeFromTtl: (args: { ttl: string }) => Promise<QueryStore>;
}

export interface QueryStore {
  executeQuery: (args: { query: string }) => Promise<SparqlTableResult>;
}
