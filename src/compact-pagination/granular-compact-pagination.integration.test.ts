import { beforeAll, describe, expect, test } from "vite-plus/test";
import { QueryClient } from "@tanstack/react-query";
import { fetchedKeys, keyPageQueryOptions } from "@/multicardinal-table/hooks";
import type { QueryStore, QueryStoreProvider } from "@/test-util/QueryStore";
import { OxigraphQueryStoreProvider } from "@/test-util/OxigraphQueryStore";
import { QLeverQueryStoreProvider } from "@/test-util/QLeverQueryStore";
import { JenaQueryStoreProvider } from "@/test-util/JenaQueryStore";
import { createCellBatcher, batchByColumn } from "@/multicardinal-table/cell-batcher";
import type { KeyValue } from "@/multi-cardinal-table-util";
import { fetchKeys, type Key } from "./granular-compact-pagination";
import { blankNodePseudoKey, isBlankNodePseudoKey, unboundPseudoKey } from "./pseudo-key";
import type { CellRequest } from "./cell";

const ex = "https://example.com/";

// NOTE: Blank node pseudo-key is written as "B", unbound pseudo-key as "-" and other values by
// their value
function fmtKeyValue(value: KeyValue): string {
  if (value === null) return "null";
  if (isBlankNodePseudoKey(value)) return "B";
  if (value.type === "pseudo-key") return "-";
  if (value.type === "literal" && value["xml:lang"]) return `${value.value}@${value["xml:lang"]}`;
  return value.value.replace(ex, "");
}

const ttl = `
@prefix ex: <${ex}> .
ex:a ex:p "1" ; ex:k "x" .
ex:a2 ex:p "1b" ; ex:k _:k1 .
ex:b ex:p "2" .
_:s1 ex:p "3" ; ex:k "x" .
_:s2 ex:p "4" ; ex:k "y" .
_:s3 ex:p "5" ; ex:k _:k2 .
_:s4 ex:p "6" ; ex:k _:k3 .
_:s6 ex:p "5" ; ex:k _:k4 .
_:s5 ex:p "7" .
_:s7 ex:p "7" .
_:s8 ex:p "7" .
_:s9 ex:p "7" .
_:s10 ex:p "8" .

ex:c ex:p2 "c1" ; ex:k2 "plain" ; ex:j2 1 .
ex:c2 ex:p2 "c2" ; ex:k2 "plain"@en ; ex:j2 2 .
ex:d ex:p2 "d1" ; ex:k2 "say \\"hi\\"\\n" ; ex:j2 1 .
ex:d2 ex:p2 "d2" ; ex:k2 42 ; ex:j2 _:j1 .
ex:d3 ex:p2 "d3" ; ex:k2 "2020-01-01"^^<http://www.w3.org/2001/XMLSchema#date> .
_:t1 ex:p2 "t1" ; ex:k2 _:k5 ; ex:j2 1 .
_:t2 ex:p2 "t2" ; ex:k2 _:k6 .
_:t3 ex:p2 "t3" ; ex:k2 "plain" .
_:t4 ex:p2 "t4" ; ex:j2 2 .
_:t5 ex:p2 "t5" .
ex:e ex:p2 "e1" ; ex:j2 _:j2 .
ex:e2 ex:p2 "e2" .

ex:f1 ex:p3 "f1" ; ex:k3 "a"^^ex:custom .
ex:f2 ex:p3 "f2" ; ex:k3 "b"^^ex:custom .
ex:f3 ex:p3 "f3" ; ex:k3 1 .
ex:f4 ex:p3 "f4" ; ex:k3 "01"^^<http://www.w3.org/2001/XMLSchema#integer> .
ex:f5 ex:p3 "f5" ; ex:k3 1.0 .
ex:f6 ex:p3 "f6" ; ex:k3 "1"^^<http://www.w3.org/2001/XMLSchema#int> .
ex:f7 ex:p3 "f7" ; ex:k3 "1" .
ex:f8 ex:p3 "f8" ; ex:k3 "a"@en .
ex:f9 ex:p3 "f9" ; ex:k3 "a"@en-US .
ex:f10 ex:p3 "f10" ; ex:k3 "true"^^<http://www.w3.org/2001/XMLSchema#boolean> .
ex:f11 ex:p3 "f11" ; ex:k3 "2020-01-01T00:00:00Z"^^<http://www.w3.org/2001/XMLSchema#dateTime> .
ex:f12 ex:p3 "f12" ; ex:k3 "2020-01-01T02:00:00+02:00"^^<http://www.w3.org/2001/XMLSchema#dateTime> .
ex:f13 ex:p3 "f13" ; ex:k3 _:k7 .
ex:f14 ex:p3 "f14" .
ex:f15 ex:p3 "f15" ; ex:k3 ex:a .
`;

// NOTE: Key values that `=` cannot tell apart: literals of an unknown datatype (a type error),
// different terms of the same value and literals of incomparable datatypes
const trickyEqualityQuery = (orderBy: string) => `PREFIX ex: <${ex}>
SELECT ?s ?k ?v WHERE {
  ?s ex:p3 ?v .
  OPTIONAL { ?s ex:k3 ?k . }
} ${orderBy}`;

// NOTE: Three key columns with every kind of key: terms, blank node and unbound pseudo-keys, and
// literals with a language tag, a datatype or characters that need escaping
const mixedQuery = (orderBy: string) => `PREFIX ex: <${ex}>
SELECT ?s ?k ?j ?v WHERE {
  ?s ex:p2 ?v .
  OPTIONAL { ?s ex:k2 ?k . }
  OPTIONAL { ?s ex:j2 ?j . }
} ${orderBy}`;

const baseQuery = (orderBy: string) => `PREFIX ex: <${ex}>
SELECT ?s ?k ?v WHERE {
  ?s ex:p ?v .
  OPTIONAL { ?s ex:k ?k . }
} ${orderBy}`;

function testPseudoKeys({ name, provider }: { name: string; provider: QueryStoreProvider }) {
  describe(name, { timeout: 60_000 }, () => {
    let store: QueryStore;

    beforeAll(async () => {
      store = await provider.storeFromTtl({ ttl });
    }, 600_000);

    /** Runs the queries and records how many of them were running at the same time. */
    function trackedRunner() {
      const stats = { count: 0, inFlight: 0, maxInFlight: 0 };
      const runQuery = async (query: string) => {
        stats.count += 1;
        stats.inFlight += 1;
        stats.maxInFlight = Math.max(stats.maxInFlight, stats.inFlight);
        try {
          return await store.executeQuery({ query });
        } finally {
          stats.inFlight -= 1;
        }
      };
      return { stats, runQuery };
    }

    const fmtKey = (idVars: string[]) => (key: Key) =>
      idVars.map((it) => fmtKeyValue(key[it])).join(" ");

    async function fetchPage(
      queryToWrap: string,
      idVars: string[],
      excludedKeys: Key[],
      groupLimit: number,
    ) {
      const { runQuery } = trackedRunner();
      return await fetchKeys({ queryToWrap, idVars, excludedKeys, groupLimit, runQuery });
    }

    /**
     * Fetches every page, each one excluding the keys of the earlier ones, and checks that each one
     * except the last is full.
     */
    async function fetchAllPages(queryToWrap: string, idVars: string[], pageSize: number) {
      const pages: Key[][] = [];
      for (;;) {
        const page = await fetchPage(queryToWrap, idVars, pages.flat(), pageSize);
        pages.push(page);
        if (page.length < pageSize) break;
        // NOTE: A key that is not excluded comes back on every page, so the loop would never end
        expect(pages.length, "too many pages, a key is not excluded").toBeLessThan(100);
      }
      pages.slice(0, -1).forEach((page) => expect(page).toHaveLength(pageSize));
      return pages.flat().map(fmtKey(idVars));
    }

    /** Fetches every page through the key page cache, in the order of `pageIndexes`. */
    async function fetchCachedPages(
      queryToWrap: string,
      idVars: string[],
      pageSize: number,
      pageIndexes: number[],
    ) {
      const queryClient = new QueryClient();
      const { stats, runQuery } = trackedRunner();
      const pages = new Map<number, string[]>();
      for (const pageIndex of pageIndexes) {
        const page = await queryClient.fetchQuery(
          keyPageQueryOptions({
            queryClient,
            queryCallback: ({ query }) => runQuery(query),
            queryToWrap,
            idVars,
            pageSize,
            pageIndex,
          }),
        );
        expect(fetchedKeys(page, pageSize)).toHaveLength(
          page.previousKeys.length + Math.min(page.keys.length, pageSize),
        );
        pages.set(pageIndex, page.keys.slice(0, pageSize).map(fmtKey(idVars)));
      }
      return { stats, pages };
    }

    test("collapses blank node keys into one pseudo-key", async () => {
      const keys = await fetchPage(baseQuery(""), ["s"], [], 100);
      expect(keys.map(fmtKey(["s"])).toSorted()).toEqual(["B", "a", "a2", "b"]);
    });

    test("orders keys like SPARQL: unbound, then blank nodes, then other terms", async () => {
      for (const pageSize of [1, 2, 3, 100]) {
        const keys = await fetchAllPages(baseQuery("ORDER BY ?s ?k"), ["s", "k"], pageSize);
        expect(keys).toEqual(["B -", "B B", "B x", "B y", "a x", "a2 B", "b -"]);
      }
    });

    test("reverses the order of pseudo-keys when DESC", async () => {
      for (const pageSize of [1, 2, 3, 100]) {
        const keys = await fetchAllPages(
          baseQuery("ORDER BY DESC(?s) DESC(?k)"),
          ["s", "k"],
          pageSize,
        );
        expect(keys).toEqual(["b -", "a2 B", "a x", "B y", "B x", "B B", "B -"]);
      }
    });

    test("finds pseudo-keys on a page after the other keys", async () => {
      const queryToWrap = baseQuery("ORDER BY DESC(?s) DESC(?k)");
      const firstKeys = await fetchPage(queryToWrap, ["s", "k"], [], 5);
      const keys = await fetchPage(queryToWrap, ["s", "k"], firstKeys, 2);
      expect(keys.map(fmtKey(["s", "k"]))).toEqual(["B B", "B -"]);
    });

    test("excluding pseudo-keys only leaves out keys with that pseudo-key combination", async () => {
      const keys = await fetchPage(
        baseQuery(""),
        ["s", "k"],
        [
          { s: blankNodePseudoKey, k: unboundPseudoKey },
          { s: blankNodePseudoKey, k: blankNodePseudoKey },
          { s: { type: "uri", value: `${ex}a2` }, k: blankNodePseudoKey },
        ],
        100,
      );
      expect(keys.map(fmtKey(["s", "k"])).toSorted()).toEqual(["B x", "B y", "a x", "b -"]);
    });

    test("excluding a key that is not in the results changes nothing", async () => {
      const keys = await fetchPage(
        baseQuery(""),
        ["s", "k"],
        [
          { s: { type: "uri", value: `${ex}a` }, k: unboundPseudoKey },
          { s: unboundPseudoKey, k: blankNodePseudoKey },
        ],
        100,
      );
      expect(keys).toHaveLength(7);
    });

    test("pages of several key columns with pseudo-keys and literals neither overlap nor skip keys", async () => {
      const idVars = ["s", "k", "j"];
      const all = (await fetchPage(mixedQuery(""), idVars, [], 100)).map(fmtKey(idVars)).toSorted();
      expect(all).toEqual([
        "B - -",
        "B - 2",
        "B B -",
        "B B 1",
        "B plain -",
        "c plain 1",
        "c2 plain@en 2",
        'd say "hi"\n 1',
        "d2 42 B",
        "d3 2020-01-01 -",
        "e - B",
        "e2 - -",
      ]);

      for (const pageSize of [1, 2, 5]) {
        const keys = await fetchAllPages(mixedQuery(""), idVars, pageSize);
        expect(keys.toSorted()).toEqual(all);
      }
    });

    test("pages of several key columns keep the ORDER BY order", async () => {
      const idVars = ["s", "k", "j"];
      const queryToWrap = mixedQuery("ORDER BY ?s DESC(?k) ?j");
      const all = (await fetchPage(queryToWrap, idVars, [], 100)).map(fmtKey(idVars));
      expect(all.slice(0, 5)).toEqual(["B plain -", "B B -", "B B 1", "B - -", "B - 2"]);
      expect(all.slice(5)).toEqual([
        "c plain 1",
        "c2 plain@en 2",
        'd say "hi"\n 1',
        "d2 42 B",
        "d3 2020-01-01 -",
        "e - B",
        "e2 - -",
      ]);

      for (const pageSize of [1, 3, 4]) {
        expect(await fetchAllPages(queryToWrap, idVars, pageSize)).toEqual(all);
      }
    });

    test("cached key pages neither overlap nor skip keys, in any order of visiting", async () => {
      const idVars = ["s", "k", "j"];
      const pageSize = 3;
      // NOTE: 12 keys are 4 full pages and an empty fifth one
      for (const pageIndexes of [
        [0, 1, 2, 3, 4],
        [3, 0, 4, 1, 2],
        [4, 2, 0, 1, 3],
      ]) {
        const { stats, pages } = await fetchCachedPages(
          mixedQuery(""),
          idVars,
          pageSize,
          pageIndexes,
        );
        const keys = [0, 1, 2, 3, 4].flatMap((it) => pages.get(it) ?? []);
        expect(keys).toHaveLength(12);
        expect(new Set(keys).size).toEqual(12);
        [0, 1, 2, 3].forEach((it) => expect(pages.get(it)).toHaveLength(pageSize));
        // NOTE: Every page is fetched once, earlier pages come from the cache
        expect(stats.count).toEqual(5);
      }
    });

    test("pages neither overlap nor skip keys that `=` cannot compare or tell apart", async () => {
      const idVars = ["k"];
      for (const orderBy of ["", "ORDER BY ?k", "ORDER BY DESC(?k)"]) {
        const queryToWrap = trickyEqualityQuery(orderBy);
        const all = (await fetchPage(queryToWrap, idVars, [], 100)).map(fmtKey(idVars)).toSorted();
        // NOTE: Page size 1 excludes every earlier key, so every pair of keys is compared
        for (const pageSize of [1, 2, 5]) {
          const keys = await fetchAllPages(queryToWrap, idVars, pageSize);
          expect(keys.toSorted(), `${orderBy || "no ORDER BY"}, page size ${pageSize}`).toEqual(
            all,
          );
        }
      }
    }, 300_000);

    test("pages neither overlap nor skip keys when the order changes between queries", async () => {
      const idVars = ["s", "k", "j"];
      const all = (await fetchPage(mixedQuery(""), idVars, [], 100)).map(fmtKey(idVars)).toSorted();
      // NOTE: ORDER BY RAND() gives every key query its own order, so OFFSET pages would overlap
      for (const pageSize of [1, 2, 5]) {
        const keys = await fetchAllPages(mixedQuery("ORDER BY RAND()"), idVars, pageSize);
        expect(keys.toSorted()).toEqual(all);
      }
      const { pages } = await fetchCachedPages(mixedQuery("ORDER BY RAND()"), idVars, 5, [2, 0, 1]);
      expect([0, 1, 2].flatMap((it) => pages.get(it) ?? []).toSorted()).toEqual(all);
    });

    test("cached key pages with pseudo-keys in two key columns follow ORDER BY", async () => {
      const queryToWrap = baseQuery("ORDER BY ?s ?k");
      const { pages } = await fetchCachedPages(queryToWrap, ["s", "k"], 2, [2, 0, 3, 1]);
      expect([0, 1, 2, 3].map((it) => pages.get(it))).toEqual([
        ["B -", "B B"],
        ["B x", "B y"],
        ["a x", "a2 B"],
        ["b -"],
      ]);
    });

    test("pages keep their size and do not repeat pseudo-keys without ORDER BY", async () => {
      for (const pageSize of [1, 2, 3]) {
        const keys = await fetchAllPages(baseQuery(""), ["s", "k"], pageSize);
        expect(keys).toHaveLength(7);
        expect(new Set(keys).size).toEqual(7);
      }
    });

    test("sends a single key query per page", async () => {
      const { stats, runQuery } = trackedRunner();
      await fetchKeys({
        queryToWrap: baseQuery("ORDER BY ?s ?k"),
        idVars: ["s", "k"],
        excludedKeys: [{ s: blankNodePseudoKey, k: unboundPseudoKey }],
        groupLimit: 2,
        runQuery,
      });
      expect(stats.count).toEqual(1);
    });

    test("cells of pseudo-keys contain the values of every blank node", async () => {
      const queryToWrap = baseQuery("");
      const batcher = createCellBatcher({
        baseQuery: queryToWrap,
        idVars: ["s", "k"],
        queryCallback: ({ query }) => store.executeQuery({ query }),
        batchingStrategy: batchByColumn,
      });
      const signal = new AbortController().signal;
      const lit = (value: string) => ({ type: "literal", value }) as const;
      const request = (s: KeyValue, k: KeyValue, limit = 10): CellRequest => ({
        column: "v",
        key: { s, k },
        limit,
      });

      const cells = await Promise.all(
        [
          request(blankNodePseudoKey, blankNodePseudoKey),
          request(blankNodePseudoKey, lit("x")),
          request({ type: "uri", value: `${ex}a2` }, blankNodePseudoKey),
          request({ type: "uri", value: `${ex}a` }, lit("x")),
        ].map((it) => batcher.load(it, signal)),
      );

      const values = cells.map((cell) => cell.values.map((it) => it.value).toSorted());
      // NOTE: "5" belongs to two blank nodes but is a single value of the pseudo-key cell
      expect(values).toEqual([["5", "6"], ["3"], ["1b"], ["1"]]);

      // NOTE: Loaded separately, since a batch has at most one request per cell
      const limited = await batcher.load(
        request(blankNodePseudoKey, blankNodePseudoKey, 1),
        signal,
      );
      expect(limited.values).toHaveLength(1);
    });

    test("cells of unbound pseudo-keys contain only the values of rows where the key is unbound", async () => {
      const batcher = createCellBatcher({
        baseQuery: baseQuery(""),
        idVars: ["s", "k"],
        queryCallback: ({ query }) => store.executeQuery({ query }),
        batchingStrategy: batchByColumn,
      });
      const signal = new AbortController().signal;
      const request = (s: KeyValue, k: KeyValue): CellRequest => ({
        column: "v",
        key: { s, k },
        limit: 10,
      });

      const cells = await Promise.all(
        [
          request(blankNodePseudoKey, unboundPseudoKey),
          request({ type: "uri", value: `${ex}b` }, unboundPseudoKey),
          // NOTE: ex:a has a bound key, so there is no unbound cell for it
          request({ type: "uri", value: `${ex}a` }, unboundPseudoKey),
          request(blankNodePseudoKey, blankNodePseudoKey),
        ].map((it) => batcher.load(it, signal)),
      );

      const values = cells.map((cell) => cell.values.map((it) => it.value).toSorted());
      expect(values).toEqual([["7", "8"], ["2"], [], ["5", "6"]]);
    });

    test("every fetched key has cells with values", async () => {
      const queryToWrap = baseQuery("ORDER BY ?s ?k");
      const { runQuery } = trackedRunner();
      const keys = await fetchKeys({
        queryToWrap,
        idVars: ["s", "k"],
        excludedKeys: [],
        groupLimit: 100,
        runQuery,
      });
      expect(keys.some((key) => key.k === unboundPseudoKey)).toBe(true);
      expect(keys.every((key) => Object.values(key).every((it) => it !== null))).toBe(true);

      const batcher = createCellBatcher({
        baseQuery: queryToWrap,
        idVars: ["s", "k"],
        queryCallback: ({ query }) => store.executeQuery({ query }),
        batchingStrategy: batchByColumn,
      });
      const signal = new AbortController().signal;
      const cells = await Promise.all(
        keys.map((key) => batcher.load({ column: "v", key, limit: 10 }, signal)),
      );
      cells.forEach((cell) => expect(cell.values.length).toBeGreaterThan(0));
    });

    test("cell limit of a pseudo-key counts values, not blank nodes", async () => {
      const batcher = createCellBatcher({
        baseQuery: baseQuery(""),
        idVars: ["s"],
        queryCallback: ({ query }) => store.executeQuery({ query }),
        batchingStrategy: batchByColumn,
      });
      const signal = new AbortController().signal;

      // NOTE: 10 blank nodes share 6 distinct values, so a limit of 6 fits all values but not
      // all blank nodes
      const cell = await batcher.load(
        { column: "v", key: { s: blankNodePseudoKey }, limit: 6 },
        signal,
      );
      expect(cell.values.map((it) => it.value).toSorted()).toEqual(["3", "4", "5", "6", "7", "8"]);
    });
  });
}

const providers: { name: string; provider: QueryStoreProvider }[] = [
  { name: "Oxigraph", provider: OxigraphQueryStoreProvider },
  { name: "QLever", provider: QLeverQueryStoreProvider },
  { name: "Jena", provider: JenaQueryStoreProvider },
];

providers.forEach(testPseudoKeys);
