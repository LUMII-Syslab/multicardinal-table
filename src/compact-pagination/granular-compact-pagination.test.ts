import { expect, test, describe } from "vite-plus/test";
import {
  formatKeyQuery,
  keyRankVar,
  keyValueVar,
  parseKeyQueryResults,
} from "./granular-compact-pagination";
import { blankNodePseudoKey, unboundPseudoKey } from "./pseudo-key";
import type { SparqlTableResult, RdfTerm } from "@/sparql_queries";

describe("formatKeyQuery", () => {
  const baseQuery = `SELECT * WHERE {
    ?item <http://example.com/name> ?name .
    OPTIONAL { ?item <http://example.com/age> ?age . }
  }`;

  test("empty idVars array", () => {
    const result = formatKeyQuery({
      queryToWrap: baseQuery,
      idVars: [],
      excludedKeys: [],
      groupLimit: 10,
    });

    expect(result).toContain("SELECT DISTINCT");
    expect(result).toContain("LIMIT 10");
    expect(result).not.toContain("OFFSET");
  });

  test("queryToWrap without ORDER BY", () => {
    const result = formatKeyQuery({
      queryToWrap: baseQuery,
      idVars: ["item", "name"],
      excludedKeys: [],
      groupLimit: 10,
    });

    expect(result).toBeValidSparqlQuery();
    expect(result).toContain(
      "SELECT DISTINCT ?__keyRank_item ?__keyValue_item ?__keyRank_name ?__keyValue_name",
    );
    expect(result).toContain("LIMIT 10");
    // Should not have ORDER BY since original query doesn't have it
    expect(result).not.toContain("ORDER BY");
  });

  test("queryToWrap with ORDER BY", () => {
    const queryWithOrder = `SELECT * WHERE {
      ?item <http://example.com/name> ?name .
      OPTIONAL { ?item <http://example.com/age> ?age . }
    } ORDER BY ?name`;

    const result = formatKeyQuery({
      queryToWrap: queryWithOrder,
      idVars: ["item", "name"],
      excludedKeys: [],
      groupLimit: 20,
    });

    expect(result).toBeValidSparqlQuery();
    expect(result).toContain("LIMIT 20");
    // Should preserve ORDER BY from original query
    expect(result).toContain("ORDER BY");
  });

  test("formatKeyQuery maintains proper pagination", () => {
    const result = formatKeyQuery({
      queryToWrap: baseQuery,
      idVars: ["item"],
      excludedKeys: [],
      groupLimit: 50,
    });

    expect(result).toContain("LIMIT 50");
    expect(result).not.toContain("OFFSET");
    expect(result).not.toContain("FILTER");
  });

  test("excluded keys are filtered out by their rank and value vars", () => {
    const uri: RdfTerm = { type: "uri", value: "http://example.com/a" };
    const typed: RdfTerm = {
      type: "literal",
      value: "1",
      datatype: "http://www.w3.org/2001/XMLSchema#integer",
    };
    const result = formatKeyQuery({
      queryToWrap: baseQuery,
      idVars: ["item", "name"],
      excludedKeys: [
        { item: uri, name: typed },
        { item: blankNodePseudoKey, name: unboundPseudoKey },
        { item: unboundPseudoKey, name: blankNodePseudoKey },
      ],
      groupLimit: 10,
    });

    expect(result).toBeValidSparqlQuery();
    expect(result).not.toContain("OFFSET");
    const int = '"1"^^<http://www.w3.org/2001/XMLSchema#integer>';
    expect(result).toContain(
      "((?__keyRank_item = 2 && (isIRI(?__keyValue_item) && ?__keyValue_item = <http://example.com/a>))" +
        " && (?__keyRank_name = 2 && (isLITERAL(?__keyValue_name)" +
        ` && LCASE(LANG(?__keyValue_name)) = ""` +
        ` && DATATYPE(?__keyValue_name) = DATATYPE(${int})` +
        ` && STR(?__keyValue_name) = STR(${int}))))`,
    );
    // NOTE: `=` on literals can be a type error, which would drop the row, see `formatSameTerm`
    expect(result).not.toMatch(/\?__keyValue_name = "/);
    expect(result).toContain("(?__keyRank_item = 1 && ?__keyRank_name = 0)");
    expect(result).toContain("(?__keyRank_item = 0 && ?__keyRank_name = 1)");
  });

  test("language tag and string datatype of excluded keys are written out", () => {
    const result = formatKeyQuery({
      queryToWrap: "SELECT * WHERE { ?a ?p ?b }",
      idVars: ["b"],
      excludedKeys: [
        { b: { type: "literal", value: "x" } },
        { b: { type: "literal", value: "y", "xml:lang": "en-US" } },
      ],
      groupLimit: 10,
    });

    // NOTE: Virtuoso does not evaluate `LANG("x")` and `DATATYPE("x")` properly
    expect(result).toBeValidSparqlQuery();
    expect(result).toContain(
      'LCASE(LANG(?__keyValue_b)) = "" && DATATYPE(?__keyValue_b) = <http://www.w3.org/2001/XMLSchema#string>',
    );
    expect(result).toContain('LCASE(LANG(?__keyValue_b)) = "en-us" && STR(');
  });

  test("excluded keys with ORDER BY are still a valid query", () => {
    const result = formatKeyQuery({
      queryToWrap: "SELECT * WHERE { ?a ?p ?b } ORDER BY ?a ?b",
      idVars: ["a", "b"],
      excludedKeys: [
        { a: blankNodePseudoKey, b: { type: "literal", value: "x", "xml:lang": "en" } },
      ],
      groupLimit: 10,
    });

    expect(result).toBeValidSparqlQuery();
    expect(result).toContain("ORDER BY");
    expect(result).toMatch(/LCASE\(\s*LANG\(\s*\?__keyValue_b\s*\)\s*\)\s*=\s*"en"/);
    expect(result).toMatch(/STR\(\s*\?__keyValue_b\s*\)\s*=\s*STR\(\s*"x"@en\s*\)/);
  });

  test("excluded literal values are escaped", () => {
    const result = formatKeyQuery({
      queryToWrap: baseQuery,
      idVars: ["name"],
      excludedKeys: [{ name: { type: "literal", value: 'say "hi"\\\n' } }],
      groupLimit: 10,
    });

    expect(result).toBeValidSparqlQuery();
    expect(result).toContain('"say \\"hi\\"\\\\\\n"');
  });

  test("id vars in ORDER BY are replaced by their rank and value vars", () => {
    const result = formatKeyQuery({
      queryToWrap: "SELECT * WHERE { ?a ?p ?b . ?a ?q ?c } ORDER BY ?a DESC(?b) ?c",
      idVars: ["a", "b"],
      excludedKeys: [],
      groupLimit: 10,
    });

    expect(result).toBeValidSparqlQuery();
    const order = result.slice(result.lastIndexOf("ORDER BY"));
    expect(order).toMatch(
      /^ORDER BY ASC \( \?__keyRank_a \) ASC \( \?__keyValue_a \) DESC \( \?__keyRank_b \) DESC \( \?__keyValue_b \) ASC \( \?c \)/,
    );
    // NOTE: Virtuoso would merge keys of equal value but different datatype without these
    expect(order).toMatch(
      /ASC \( \?c \)\s*ASC \(\s*STR\(\s*DATATYPE\(\s*\?__keyValue_a\s*\)\s*\)\s*\)\s*ASC \(\s*STR\(\s*DATATYPE\(\s*\?__keyValue_b\s*\)\s*\)\s*\)\s*LIMIT/,
    );
  });

  test("id vars are not projected themselves", () => {
    const result = formatKeyQuery({
      queryToWrap: "SELECT * WHERE { ?a ?p ?b }",
      idVars: ["a", "b"],
      excludedKeys: [],
      groupLimit: 10,
    });

    expect(result).not.toMatch(/SELECT DISTINCT[^\n]*\?a\b/);
  });
});

describe("parseKeyQueryResults", () => {
  const rank = (value: number): RdfTerm => ({
    type: "literal",
    value: String(value),
    datatype: "http://www.w3.org/2001/XMLSchema#integer",
  });

  const table = (
    idVars: string[],
    bindings: SparqlTableResult["results"]["bindings"],
  ): SparqlTableResult => ({
    head: { vars: idVars.flatMap((it) => [keyRankVar(it), keyValueVar(it)]) },
    results: { bindings },
  });

  test("turns ranks into terms and pseudo-keys", () => {
    const term: RdfTerm = { type: "literal", value: "some text", "xml:lang": "en" };
    const result = parseKeyQueryResults({
      table: table(
        ["a", "b", "c"],
        [
          {
            [keyRankVar("a")]: rank(0),
            [keyRankVar("b")]: rank(1),
            [keyRankVar("c")]: rank(2),
            [keyValueVar("c")]: term,
          },
        ],
      ),
      idVars: ["a", "b", "c"],
    });

    expect(result).toEqual([{ a: unboundPseudoKey, b: blankNodePseudoKey, c: term }]);
  });

  test("preserves RDF term types correctly", () => {
    const uri: RdfTerm = { type: "uri", value: "http://example.com/resource" };
    const typed: RdfTerm = {
      type: "literal",
      value: "1",
      datatype: "http://www.w3.org/2001/XMLSchema#integer",
    };
    const result = parseKeyQueryResults({
      table: table(
        ["uri", "typed"],
        [
          {
            [keyRankVar("uri")]: rank(2),
            [keyValueVar("uri")]: uri,
            [keyRankVar("typed")]: rank(2),
            [keyValueVar("typed")]: typed,
          },
        ],
      ),
      idVars: ["uri", "typed"],
    });

    expect(result).toEqual([{ uri, typed }]);
  });

  test("table vars are superset of idVars", () => {
    const result = parseKeyQueryResults({
      table: table(["a", "b"], [{ [keyRankVar("a")]: rank(0), [keyRankVar("b")]: rank(0) }]),
      idVars: ["a"],
    });

    expect(result).toEqual([{ a: unboundPseudoKey }]);
  });

  test("idVars contains var not in table vars throws error", () => {
    expect(() =>
      parseKeyQueryResults({
        table: table(["a"], []),
        idVars: ["a", "nonexistent"],
      }),
    ).toThrow("Results do not include all vars!");
  });

  test("term rank without value throws error", () => {
    expect(() =>
      parseKeyQueryResults({
        table: table(["a"], [{ [keyRankVar("a")]: rank(2) }]),
        idVars: ["a"],
      }),
    ).toThrow();
  });
});
