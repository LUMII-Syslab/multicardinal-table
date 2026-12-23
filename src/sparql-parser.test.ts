import { expect, test } from "vite-plus/test";
import { Parser } from "@traqula/parser-sparql-1-1";
import { parseSparql, parseSparqlWithLocations } from "./sparql-parser";

test("parsing does not depend on earlier queries", () => {
  const query = "SELECT * WHERE { [] ?p ?o . ?s ?q [] }";
  const expected = new Parser().parse(query);

  expect(parseSparql(query)).toEqual(expected);
  expect(() => parseSparql("SELECT bogus {")).toThrow();
  expect(parseSparql(query)).toEqual(expected);
});

test("locations of one parser do not affect the other", () => {
  const query = "PREFIX ex: <https://example.com/> SELECT * WHERE { [] ex:p ?o }";
  const plain = parseSparql(query);

  const located = parseSparqlWithLocations(query);
  expect(located).toEqual(parseSparqlWithLocations(query));
  expect(located).not.toEqual(plain);
  expect(parseSparql(query)).toEqual(plain);
});

test("prefixes do not leak into later queries", () => {
  parseSparql("PREFIX ex: <https://example.com/> SELECT * WHERE { ?s ex:p ?o }");
  expect(() => parseSparql("SELECT * WHERE { ?s ex:p ?o }")).toThrow("Unknown prefix");
});
