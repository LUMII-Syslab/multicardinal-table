import { expect, test, describe } from "vite-plus/test";
import { Parser } from "@traqula/parser-sparql-1-1";
import { AstTransformer } from "@traqula/rules-sparql-1-1";
import { formatQuery, sparqlVarRe, type VarInfo } from "./query-builder";
import type {
  ComplexPropertySelection,
  ConstraintGroup,
  ConstraintNode,
  SelectedProperty,
} from "./shared";
import type { Constraint } from "./constraints";

/**
 * Assert that bgp (basic graph patterns) appear before optional patterns.
 *
 * This has to be checked because some endpoints throw 500 when bgp are after optional.
 */
function expectCorrectOptionalPosition(query: string) {
  const ast = new Parser().parse(query);
  let visitCount = 0;

  new AstTransformer().visitNodeSpecific(
    ast,
    {},
    {
      pattern: {
        group: {
          visitor: ({ patterns }) => {
            visitCount++;
            const indicesOf = (subType: string) =>
              patterns
                .map((it, i) => [it, i] as const)
                .filter(([it]) => it.subType === subType)
                .map(([, i]) => i);
            const bgps = indicesOf("bgp");
            const optionals = indicesOf("optional");
            if (bgps.length === 0 || optionals.length === 0) return;
            expect(Math.max(...bgps)).toBeLessThan(Math.min(...optionals));
          },
        },
      },
    },
  );

  expect(visitCount).toBeGreaterThan(0);
}

function makeCommonAssertions(query: string, varInfos: VarInfo[]) {
  const foundVars = new Set(query.match(sparqlVarRe)?.map((s) => s.slice(1)));
  for (const { varName } of varInfos) {
    // NOTE: the subject only appears when something refers to it
    if (varName !== "this" || varInfos.length > 1) expect(foundVars).toContain(varName);
  }
  expect(new Set(varInfos.map((it) => it.varName)).size).toEqual(varInfos.length);
  expectCorrectOptionalPosition(query);
}

/** Collapses whitespace and trailing dots so that generated queries can be matched as strings. */
function compact(query: string): string {
  return query.replace(/\s+/g, " ").replace(/ \.(?= |$)/g, "");
}

function prop(
  id: string,
  steps: string[] | string[][],
  extra: Partial<SelectedProperty> = {},
): SelectedProperty {
  const alternatives = Array.isArray(steps[0]) ? (steps as string[][]) : [steps as string[]];
  return { id, alternatives, mandatory: false, ...extra };
}

function run(selection: ComplexPropertySelection) {
  const result = formatQuery(selection);
  makeCommonAssertions(result.query, result.varInfos);
  return { ...result, compacted: compact(result.query) };
}

function varOf(varInfos: VarInfo[], propertyId: string): string {
  return varInfos.find((it) => it.propertyId === propertyId)!.varName;
}

describe("formatQuery properties", () => {
  test("each property binds its own variable", () => {
    const { compacted, varInfos } = run({
      properties: [prop("p1", ["http://p0"]), prop("p2", ["http://p1"])],
      constraints: [],
    });

    expect(varInfos).toIncludeSameMembers([
      { varName: "this", propertyId: null, path: [] },
      { varName: "p0", propertyId: "p1", path: ["http://p0"] },
      { varName: "p1", propertyId: "p2", path: ["http://p1"] },
    ]);
    expect(compacted).toContain("OPTIONAL { ?this <http://p0> ?p0 }");
    expect(compacted).toContain("OPTIONAL { ?this <http://p1> ?p1 }");
  });

  test("multi-step path is a property path bound to one variable", () => {
    const { compacted, varInfos } = run({
      properties: [prop("p1", ["http://relation", "http://name"])],
      constraints: [],
    });

    expect(varOf(varInfos, "p1")).toEqual("relation__name");
    expect(compacted).toContain("?this (<http://relation>/<http://name>) ?relation__name");
  });

  test("mandatory property is not wrapped in OPTIONAL", () => {
    const { compacted } = run({
      properties: [prop("p1", ["http://p0"], { mandatory: true }), prop("p2", ["http://p1"])],
      constraints: [],
    });

    expect(compacted).toContain("?this <http://p0> ?p0");
    expect(compacted).not.toContain("OPTIONAL { ?this <http://p0> ?p0 }");
    expect(compacted).toContain("OPTIONAL { ?this <http://p1> ?p1 }");
  });

  test("without hidden properties everything is projected", () => {
    const { compacted } = run({
      properties: [prop("p1", ["http://p0"]), prop("p2", ["http://p1"], { hidden: false })],
      constraints: [],
    });

    expect(compacted).toMatch(/^SELECT \* WHERE/);
  });

  test("hidden property is not projected but still bound", () => {
    const { compacted, varInfos } = run({
      properties: [
        prop("p1", ["http://p0"], { hidden: true, mandatory: true }),
        prop("p2", ["http://p1"]),
      ],
      constraints: [],
    });

    expect(varInfos).toIncludeSameMembers([
      { varName: "this", propertyId: null, path: [] },
      { varName: "p1", propertyId: "p2", path: ["http://p1"] },
    ]);
    expect(compacted).toMatch(/^SELECT \?this \?p1 WHERE/);
    expect(compacted).toContain("?this <http://p0> ?p0");
    expect(compacted).toContain("OPTIONAL { ?this <http://p1> ?p1 }");
  });

  test("hidden property can still be constrained", () => {
    const { compacted } = run({
      properties: [prop("p1", ["http://label"], { hidden: true })],
      constraints: [
        {
          subType: "langEquals",
          id: "c1",
          target: { kind: "property", propertyId: "p1" },
          value: { kind: "literal", value: "en" },
        },
      ],
    });

    expect(compacted).toMatch(/^SELECT \?this WHERE/);
    expect(compacted).toContain("?label");
    expect(compacted).toContain("FILTER");
  });

  test("hidden incomplete property does not change the projection", () => {
    const { compacted } = run({
      properties: [prop("p1", [""], { hidden: true }), prop("p2", ["http://p1"])],
      constraints: [],
    });

    expect(compacted).toMatch(/^SELECT \* WHERE/);
  });

  test("alternatives are a union bound to the alias variable", () => {
    const { compacted, varInfos } = run({
      properties: [
        prop("p1", [["http://a"], ["http://b", "http://c"]], { alias: "label", mandatory: true }),
      ],
      constraints: [],
    });

    expect(varOf(varInfos, "p1")).toEqual("label");
    expect(compacted).toContain(
      "{ ?this <http://a> ?label } UNION { ?this (<http://b>/<http://c>) ?label }",
    );
  });

  test("union without alias is named by the first alternative", () => {
    const { varInfos } = run({
      properties: [prop("p1", [["http://a"], ["http://b"]])],
      constraints: [],
    });

    expect(varOf(varInfos, "p1")).toEqual("a");
  });

  test("incomplete paths are ignored", () => {
    const { compacted, varInfos } = run({
      properties: [prop("p1", [""]), prop("p2", [["http://a", ""], ["http://b"]])],
      constraints: [],
    });

    expect(varInfos.map((it) => it.propertyId)).toIncludeSameMembers([null, "p2"]);
    expect(compacted).toContain("OPTIONAL { ?this <http://b> ?b }");
    expect(compacted).not.toContain("http://a");
  });

  test("colliding names use more URI segments", () => {
    const { varInfos } = run({
      properties: [
        prop("p1", ["http://www.w3.org/2004/02/skos/core#prefLabel"]),
        prop("p2", ["http://www.w3.org/2008/05/skos-xl#prefLabel"]),
        prop("p3", ["http://www.w3.org/2004/02/skos/core#prefLabel123"]),
      ],
      constraints: [],
    });

    expect(varOf(varInfos, "p1")).toEqual("core_prefLabel");
    expect(varOf(varInfos, "p2")).toEqual("skos_xl_prefLabel");
    expect(varOf(varInfos, "p3")).toEqual("prefLabel123");
  });

  test("equal paths get distinct variables", () => {
    const { varInfos } = run({
      properties: [
        prop("p1", ["http://p0"]),
        prop("p2", ["http://p0"]),
        prop("p3", ["http://p01"]),
      ],
      constraints: [],
    });

    expect(new Set(varInfos.map((it) => it.varName)).size).toEqual(4);
  });

  test("property named like the subject does not take its variable", () => {
    const { varInfos } = run({
      properties: [prop("p1", ["http://example/this"])],
      constraints: [],
    });

    expect(varOf(varInfos, "p1")).not.toEqual("this");
  });

  test("IRIs are escaped", () => {
    const { query } = run({
      properties: [prop("p1", ["http://example/a b>c"])],
      constraints: [],
    });

    expect(query).toContain("<http://example/a%20b%3Ec>");
  });
});

describe("formatQuery constraints", () => {
  const equals = (target: Constraint["target"], value: Constraint["value"]): Constraint => ({
    subType: "equals",
    id: "c1",
    target,
    value,
  });
  const langEquals = (target: Constraint["target"], value: Constraint["value"]): Constraint => ({
    subType: "langEquals",
    id: "c2",
    target,
    value,
  });
  const langMatches = (target: Constraint["target"], value: Constraint["value"]): Constraint => ({
    subType: "langMatches",
    id: "c3",
    target,
    value,
  });

  test("equals compares rdf:type property with an IRI", () => {
    const rdfType = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
    const { compacted } = run({
      properties: [prop("p1", [rdfType])],
      constraints: [
        equals({ kind: "property", propertyId: "p1" }, { kind: "literal", value: "http://Person" }),
      ],
    });

    expect(compacted).toContain(`OPTIONAL { ?this <${rdfType}> ?type }`);
    expect(compacted).toContain("FILTER ( ( BOUND( ?type ) && ( ?type = <http://Person> ) ) )");
    expect(compacted).not.toContain("EXISTS");
  });

  test("equals with a non-IRI literal compares with a string literal", () => {
    const { compacted } = run({
      properties: [prop("p1", ["http://name"])],
      constraints: [
        equals({ kind: "property", propertyId: "p1" }, { kind: "literal", value: "Alice" }),
      ],
    });

    expect(compacted).toContain('?name = "Alice"');
  });

  test("equals with subject and IRI literal", () => {
    const { compacted } = run({
      properties: [],
      constraints: [equals({ kind: "subject" }, { kind: "literal", value: "urn:example:a" })],
    });

    expect(compacted).toContain("FILTER ( ( ?this = <urn:example:a> ) )");
    expect(compacted).not.toContain("BOUND");
  });

  test("equals with properties as both arguments guards both", () => {
    const { compacted } = run({
      properties: [prop("p1", ["http://friend"]), prop("p2", ["http://friendOf"])],
      constraints: [
        equals({ kind: "property", propertyId: "p1" }, { kind: "property", propertyId: "p2" }),
      ],
    });

    expect(compacted).toContain("BOUND( ?friend )");
    expect(compacted).toContain("BOUND( ?friendOf )");
    expect(compacted).toContain("?friend = ?friendOf");
  });

  test("negated equals keeps items without the property", () => {
    const { compacted } = run({
      properties: [prop("p1", ["http://type"])],
      constraints: [
        {
          ...equals({ kind: "property", propertyId: "p1" }, { kind: "literal", value: "http://T" }),
          negated: true,
        },
      ],
    });

    // NOTE: Without the BOUND guard the comparison would be an error, which ! keeps as an error
    expect(compacted).toContain("! ( BOUND( ?type ) && ( ?type = <http://T> ) )");
  });

  test("langEquals with property and literal", () => {
    const { compacted } = run({
      properties: [prop("p1", ["http://label"])],
      constraints: [
        langEquals({ kind: "property", propertyId: "p1" }, { kind: "literal", value: "en" }),
      ],
    });

    expect(compacted).toContain('FILTER ( ( LANG( ?label ) = "en" ) )');
  });

  test("langMatches with property and literal", () => {
    const { compacted } = run({
      properties: [prop("p1", ["http://label"])],
      constraints: [
        langMatches({ kind: "property", propertyId: "p1" }, { kind: "literal", value: "en" }),
      ],
    });

    expect(compacted).toContain('FILTER ( LANGMATCHES( LANG( ?label ) , "en" ) )');
  });

  const regex = (
    target: Constraint["target"],
    value: Constraint["value"],
    caseInsensitive?: boolean,
  ): Constraint => ({ subType: "regex", id: "c4", target, value, caseInsensitive });

  test("regex matches property text against a literal pattern", () => {
    const { compacted } = run({
      properties: [prop("p1", ["http://name"])],
      constraints: [
        regex({ kind: "property", propertyId: "p1" }, { kind: "literal", value: "^Ann?a$" }),
      ],
    });

    expect(compacted).toContain(
      'FILTER ( ( BOUND( ?name ) && REGEX( STR( ?name ) , "^Ann?a$" ) ) )',
    );
  });

  test("case-insensitive regex adds the i flag", () => {
    const { compacted } = run({
      properties: [prop("p1", ["http://name"])],
      constraints: [
        regex({ kind: "property", propertyId: "p1" }, { kind: "literal", value: "ann" }, true),
      ],
    });

    expect(compacted).toContain('REGEX( STR( ?name ) , "ann" , "i" )');
  });

  test("regex on the subject is not guarded", () => {
    const { compacted } = run({
      properties: [],
      constraints: [regex({ kind: "subject" }, { kind: "literal", value: "^urn:" })],
    });

    expect(compacted).toContain('FILTER ( REGEX( STR( ?this ) , "^urn:" ) )');
    expect(compacted).not.toContain("BOUND");
  });

  test("regex with properties as target and pattern guards both", () => {
    const { compacted } = run({
      properties: [prop("p1", ["http://name"]), prop("p2", ["http://pattern"])],
      constraints: [
        regex({ kind: "property", propertyId: "p1" }, { kind: "property", propertyId: "p2" }),
      ],
    });

    expect(compacted).toContain(
      "( BOUND( ?name ) && BOUND( ?pattern ) ) && REGEX( STR( ?name ) , STR( ?pattern ) )",
    );
  });

  test("regex with the same property twice guards it once", () => {
    const { compacted } = run({
      properties: [prop("p1", ["http://name"])],
      constraints: [
        regex({ kind: "property", propertyId: "p1" }, { kind: "property", propertyId: "p1" }),
      ],
    });

    expect(compacted.match(/BOUND/g)).toHaveLength(1);
  });

  test("regex with a literal target is not converted with STR", () => {
    const { compacted } = run({
      properties: [],
      constraints: [regex({ kind: "literal", value: "abc" }, { kind: "literal", value: "b" })],
    });

    expect(compacted).toContain('REGEX( "abc" , "b" )');
  });

  test("negated regex keeps items without the property", () => {
    const { compacted } = run({
      properties: [prop("p1", ["http://name"])],
      constraints: [
        {
          ...regex({ kind: "property", propertyId: "p1" }, { kind: "literal", value: "x" }),
          negated: true,
        },
      ],
    });

    expect(compacted).toContain('! ( BOUND( ?name ) && REGEX( STR( ?name ) , "x" ) )');
  });

  test("regex pattern is escaped", () => {
    const { query } = run({
      properties: [prop("p1", ["http://name"])],
      constraints: [
        regex({ kind: "property", propertyId: "p1" }, { kind: "literal", value: '\\d+"' }),
      ],
    });

    expect(query).toContain('"\\\\d+\\""');
  });

  test("incomplete regex is left out", () => {
    const { compacted } = run({
      properties: [prop("p1", ["http://name"])],
      constraints: [
        regex({ kind: "property", propertyId: "p1" }, { kind: "literal", value: "" }),
        regex({ kind: "property", propertyId: "removed" }, { kind: "literal", value: "a" }),
      ],
    });

    expect(compacted).not.toContain("FILTER");
  });

  test("langEquals literal is escaped", () => {
    const { query } = run({
      properties: [prop("p1", ["http://label"])],
      constraints: [
        langEquals({ kind: "property", propertyId: "p1" }, { kind: "literal", value: 'e"n' }),
      ],
    });

    expect(query).toContain('"e\\"n"');
  });

  test("incomplete constraints are left out", () => {
    const { compacted } = run({
      properties: [prop("p1", [""])],
      constraints: [
        equals({ kind: "subject" }, { kind: "literal", value: "" }),
        langEquals({ kind: "property", propertyId: "p1" }, { kind: "literal", value: "en" }),
        equals({ kind: "property", propertyId: "removed" }, { kind: "literal", value: "http://T" }),
      ],
    });

    expect(compacted).toEqual("SELECT * WHERE { }");
  });
});

describe("formatQuery constraint tree", () => {
  const label = { kind: "property", propertyId: "p1" } as const;
  const lit = (value: string) => ({ kind: "literal", value }) as const;
  const lang = (id: string, value: string, negated = false): Constraint => ({
    subType: "langEquals",
    id,
    negated,
    target: label,
    value: lit(value),
  });
  const group = (
    id: string,
    operator: ConstraintGroup["operator"],
    children: ConstraintNode[],
    negated = false,
  ): ConstraintGroup => ({ subType: "group", id, operator, negated, children });
  const properties = [prop("p1", ["http://label"])];

  const filterCount = (query: string) => query.match(/FILTER/g)?.length ?? 0;

  test("top-level constraints are combined with && into one FILTER", () => {
    const { query, compacted } = run({
      properties,
      constraints: [
        lang("c1", "en"),
        { subType: "equals", id: "c2", target: { kind: "subject" }, value: lit("http://T") },
      ],
    });

    expect(filterCount(query)).toEqual(1);
    expect(compacted).toMatch(/LANG\( \?label \) = "en" \) && \( \?this = <http:\/\/T> \)/);
  });

  test("OR group is combined with ||", () => {
    const { query, compacted } = run({
      properties,
      constraints: [group("g1", "or", [lang("c1", "en"), lang("c2", "lv")])],
    });

    expect(filterCount(query)).toEqual(1);
    expect(compacted).toContain('( LANG( ?label ) = "en" ) || ( LANG( ?label ) = "lv" )');
  });

  test("negated constraint is wrapped in !", () => {
    const { compacted } = run({ properties, constraints: [lang("c1", "en", true)] });

    expect(compacted).toContain('! ( LANG( ?label ) = "en" )');
  });

  test("negated group negates the whole group", () => {
    const { compacted } = run({
      properties,
      constraints: [group("g1", "and", [lang("c1", "en"), lang("c2", "lv")], true)],
    });

    expect(compacted).toMatch(
      /! \( \( LANG\( \?label \) = "en" \) && \( LANG\( \?label \) = "lv" \) \)/,
    );
  });

  test("nested groups keep their structure", () => {
    const { compacted } = run({
      properties,
      constraints: [
        group("g1", "or", [
          lang("c1", "en"),
          group("g2", "and", [lang("c2", "lv"), lang("c3", "de", true)]),
        ]),
      ],
    });

    expect(compacted).toMatch(
      /\( LANG\( \?label \) = "en" \) \|\| \( \( LANG\( \?label \) = "lv" \) && ! \( LANG\( \?label \) = "de" \) \)/,
    );
  });

  test("group with one complete constraint is that constraint", () => {
    const { compacted } = run({
      properties,
      constraints: [group("g1", "or", [lang("c1", "en"), lang("c2", "")])],
    });

    expect(compacted).toContain('FILTER ( ( LANG( ?label ) = "en" ) )');
  });

  test("empty groups and groups of incomplete constraints are left out", () => {
    const { compacted } = run({
      properties,
      constraints: [
        group("g1", "and", [], true),
        group("g2", "or", [lang("c1", ""), group("g3", "and", [])]),
      ],
    });

    expect(compacted).not.toContain("FILTER");
  });
});
