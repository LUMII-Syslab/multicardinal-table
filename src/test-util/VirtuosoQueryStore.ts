import { randomUUID } from "node:crypto";
import { inject } from "vite-plus/test";
import type { QueryStoreProvider } from "./QueryStore";

async function checkedFetch(url: string, init: RequestInit): Promise<Response> {
  const res = await fetch(url, init);
  if (!res.ok) throw new Error(`Virtuoso responded with ${res.status}: ${await res.text()}`);
  return res;
}

/**
 * Every store is a separate named graph of the server started in `virtuoso-global-setup.ts`.
 * Virtuoso has no separate datasets, so the graph is made the default one of every query instead.
 */
export const VirtuosoQueryStoreProvider: QueryStoreProvider = {
  storeFromTtl: async ({ ttl }) => {
    const serverUrl = inject("virtuosoUrl");
    if (serverUrl === null) throw new Error("Virtuoso server is not available");

    const graph = `urn:uuid:${randomUUID()}`;
    await checkedFetch(
      `${serverUrl}/sparql-graph-crud?${new URLSearchParams({ "graph-uri": graph }).toString()}`,
      { method: "PUT", headers: { "Content-Type": "text/turtle" }, body: ttl },
    );

    return {
      executeQuery: async ({ query }) => {
        const res = await checkedFetch(`${serverUrl}/sparql`, {
          method: "POST",
          headers: { Accept: "application/sparql-results+json" },
          body: new URLSearchParams({ query, "default-graph-uri": graph }),
        });
        return await res.json();
      },
    };
  },
};
