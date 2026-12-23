import { inject } from "vite-plus/test";
import { JenaQueryStoreProvider } from "./JenaQueryStore";
import { OxigraphQueryStoreProvider } from "./OxigraphQueryStore";
import { QLeverQueryStoreProvider } from "./QLeverQueryStore";
import type { QueryStoreProvider } from "./QueryStore";
import { VirtuosoQueryStoreProvider } from "./VirtuosoQueryStore";

/**
 * The engine that integration tests run against. Every engine has its own Vitest project (see
 * `vite.config.ts`), so that engines are tested in parallel and can be selected with `--project`.
 */
const engine = inject("engine");

const providers: Record<typeof engine, QueryStoreProvider> = {
  oxigraph: OxigraphQueryStoreProvider,
  qlever: QLeverQueryStoreProvider,
  jena: JenaQueryStoreProvider,
  virtuoso: VirtuosoQueryStoreProvider,
};

export const queryStoreProvider: QueryStoreProvider = {
  storeFromTtl: async (args) => {
    const store = await providers[engine].storeFromTtl(args);
    // NOTE: The first query of a fresh engine is slow (e.g. JVM warm-up), it should not be
    // attributed to whichever test happens to run first
    await store.executeQuery({ query: "SELECT * WHERE { ?s ?p ?o } LIMIT 1" });
    return store;
  },
};

/** Whether the engine cannot run here. Only the engines that run in a container need Docker. */
export const isEngineUnavailable =
  (engine === "jena" && inject("jenaUrl") === null) ||
  (engine === "virtuoso" && inject("virtuosoUrl") === null);
