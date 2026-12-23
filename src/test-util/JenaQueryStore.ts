import { randomUUID } from "node:crypto";
import { inject } from "vite-plus/test";
import type { QueryStoreProvider } from "./QueryStore";

async function checkedFetch(url: string, init: RequestInit): Promise<Response> {
  const res = await fetch(url, init);
  if (!res.ok) throw new Error(`Jena responded with ${res.status}: ${await res.text()}`);
  return res;
}

/**
 * Every store is a separate in-memory dataset of the server started in `jena-global-setup.ts`.
 */
export const JenaQueryStoreProvider: QueryStoreProvider = {
  storeFromTtl: async ({ ttl }) => {
    const serverUrl = inject("jenaUrl");
    if (serverUrl === null) throw new Error("Jena server is not available");

    const name = randomUUID();
    await checkedFetch(`${serverUrl}/$/datasets`, {
      method: "POST",
      body: new URLSearchParams({ dbName: name, dbType: "mem" }),
    });
    await checkedFetch(`${serverUrl}/${name}/data?default`, {
      method: "PUT",
      headers: { "Content-Type": "text/turtle" },
      body: ttl,
    });

    return {
      executeQuery: async ({ query }) => {
        const res = await checkedFetch(`${serverUrl}/${name}/sparql`, {
          method: "POST",
          headers: { Accept: "application/sparql-results+json" },
          body: new URLSearchParams({ query }),
        });
        return await res.json();
      },
    };
  },
};
