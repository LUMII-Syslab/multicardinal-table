import { inject } from "vite-plus/test";
import { JenaQueryStoreProvider } from "./JenaQueryStore";
import { OxigraphQueryStoreProvider } from "./OxigraphQueryStore";
import { QLeverQueryStoreProvider } from "./QLeverQueryStore";
import type { QueryStoreProvider } from "./QueryStore";

/**
 * The engine that integration tests run against. Every engine has its own Vitest project (see
 * `vite.config.ts`), so that engines are tested in parallel and can be selected with `--project`.
 */
export const engine = inject("engine");

const providers: Record<typeof engine, QueryStoreProvider> = {
  oxigraph: OxigraphQueryStoreProvider,
  qlever: QLeverQueryStoreProvider,
  jena: JenaQueryStoreProvider,
};

export const queryStoreProvider = providers[engine];

/** Whether the engine cannot run here. Only Jena needs Docker, see `jena-global-setup.ts`. */
export const isEngineUnavailable = engine === "jena" && inject("jenaUrl") === null;
