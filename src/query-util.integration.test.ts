import { expect, test, describe } from "vite-plus/test";
import type { QueryStore, QueryStoreProvider } from "./test-util/QueryStore";
import { OxigraphQueryStoreProvider } from "./test-util/OxigraphQueryStore";
import { QLeverQueryStoreProvider } from "./test-util/QLeverQueryStore";
import { JenaQueryStoreProvider } from "./test-util/JenaQueryStore";
import { optimize } from "./query-util";

/** Run SELECT query and return its rows in a canonical order. */
async function selectRows(store: QueryStore, query: string): Promise<string[]> {
  const res = await store.executeQuery({ query });
  return res.results.bindings
    .map((row) =>
      JSON.stringify(
        Object.keys(row)
          .sort()
          .map((key) => [key, row[key].value]),
      ),
    )
    .sort();
}

const ttl = `
  @prefix : <http://example.org/> .
  :y1 :p :z ; :name :a ; :q :b .
  :y2 :p :z ; :name :c ; :q :d .
  :y3 :p :z .
`;

// NOTE: Each query has an OPTIONAL binding a VALUES variable, which must not be dropped.
const valuesCases: { name: string; select: string; values: string }[] = [
  { name: "single UNDEF", select: "?y ?x", values: "VALUES ?x { UNDEF }" },
  { name: "single UNDEF, not selected", select: "?y", values: "VALUES ?x { UNDEF }" },
  { name: "single bound value", select: "?y", values: "VALUES ?x { :a }" },
  { name: "bound value and UNDEF", select: "?y ?x", values: "VALUES ?x { :a UNDEF }" },
  {
    name: "multi-variable, all UNDEF",
    select: "?y ?x ?w",
    values: "VALUES (?x ?w) { (UNDEF UNDEF) }",
  },
  {
    name: "multi-variable, some UNDEF",
    select: "?y ?x",
    values: "VALUES (?x ?w) { (:a UNDEF) (UNDEF :d) }",
  },
  {
    name: "multi-variable, mixed amounts of UNDEF",
    select: "?y",
    values: "VALUES (?x ?w) { (UNDEF UNDEF) (:a UNDEF) (UNDEF :d) (:c :d) }",
  },
  {
    name: "multi-variable, no UNDEF",
    select: "?y ?w",
    values: "VALUES (?x ?w) { (:a :b) (:c :b) }",
  },
];

const queries: { name: string; query: string }[] = [
  ...["", "DISTINCT", "REDUCED"].flatMap((modifier) =>
    valuesCases.map(({ name, select, values }) => {
      const optionals = values.includes("?w")
        ? "OPTIONAL { ?y :name ?x } OPTIONAL { ?y :q ?w }"
        : "OPTIONAL { ?y :name ?x }";
      return {
        name: `VALUES: ${name}${modifier ? ` (${modifier})` : ""}`,
        query: `
 PREFIX : <http://example.org/>
 SELECT ${modifier} ${select} { ?y :p ?z .
  ${optionals}
  ${values} }`,
      };
    }),
  ),
  {
    name: "VALUES: unrelated optional is dropped",
    query: `
 PREFIX : <http://example.org/>
 SELECT DISTINCT ?y { ?y :p ?z .
  OPTIONAL { ?y :name ?x }
  OPTIONAL { ?y :q ?w }
  VALUES (?x ?y) { (UNDEF :y1) (:c UNDEF) } }`,
  },
];

function testOptimizerEquivalence({
  name,
  queryStoreProvider,
}: {
  name: string;
  queryStoreProvider: QueryStoreProvider;
}) {
  describe(name, async () => {
    const store = await queryStoreProvider.storeFromTtl({ ttl });

    for (const { name, query } of queries) {
      test(`${name} gives the same rows when optimized`, async () => {
        const expected = await selectRows(store, query);
        const actual = await selectRows(store, optimize(query));
        expect(actual).toEqual(expected);
      });
    }
  });
}

const providers: { name: string; queryStoreProvider: QueryStoreProvider }[] = [
  { name: "Oxigraph", queryStoreProvider: OxigraphQueryStoreProvider },
  { name: "QLever", queryStoreProvider: QLeverQueryStoreProvider },
  { name: "Jena", queryStoreProvider: JenaQueryStoreProvider },
];

for (const provider of providers) {
  testOptimizerEquivalence(provider);
}
