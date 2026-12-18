import { Parser } from "@traqula/parser-sparql-1-1";
import { Generator } from "@traqula/generator-sparql-1-1";
import { AstFactory, type Ordering } from "@traqula/rules-sparql-1-1";
import {
  fmtVars,
  formatTermAsLiteral,
  getOrderModifier,
  lineAwareIndent,
} from "@/compact-pagination/util";
import type { MulticardinalTableData } from "@/multi-cardinal-table-util";
import { splitQueryPreamble } from "@/query-util";
import type { RdfTerm, SparqlTableResult } from "@/sparql_queries";
import { formatCellQuery, type CellRequest } from "./cell";
import {
  blankNodePseudoKey,
  isBlankNodePseudoKey,
  isUnboundPseudoKey,
  pseudoKeyVar,
  unboundPseudoKey,
} from "./pseudo-key";

export type Key = MulticardinalTableData["rows"][number]["idValues"];

/**
 * Var that tells what kind of value `idVar` has in a key query result, see `keyRanks`.
 */
export function keyRankVar(idVar: string): string {
  return `__keyRank_${idVar}`;
}

/**
 * Var that holds the value of `idVar` in a key query result. It is unbound unless the value is
 * neither unbound nor a blank node, so that DISTINCT does not tell blank nodes apart.
 */
export function keyValueVar(idVar: string): string {
  return `__keyValue_${idVar}`;
}

/**
 * Var that is never bound. Evaluating it is an error, which leaves the var of a BIND unbound.
 */
const neverBoundVar = "__unbound";

/**
 * Ranks follow the SPARQL ORDER BY order of unbound values, blank nodes and other terms.
 */
const keyRanks = { unbound: 0, bnode: 1, term: 2 } as const;

function formatKeyBinds(idVar: string): string[] {
  return [
    // NOTE: `isBLANK` of an unbound var is an error, so `BOUND` is checked first
    `BIND(IF(!BOUND(?${idVar}), ${keyRanks.unbound}, IF(isBLANK(?${idVar}), ${keyRanks.bnode}, ${keyRanks.term})) AS ?${keyRankVar(idVar)})`,
    // NOTE: An unbound id var is an error in `isBLANK`, so the value var stays unbound for it too
    `BIND(IF(isBLANK(?${idVar}), ?${neverBoundVar}, ?${idVar}) AS ?${keyValueVar(idVar)})`,
  ];
}

/**
 * Condition that holds when `expr` is the same term as `term`, like `sameTerm` (which QLever does
 * not implement). It is never an error.
 *
 * NOTE: `=` does not work here. It compares the values of known datatypes, so it holds for
 * different terms of the same value (`1`, `01`), and it is a type error for terms it cannot compare,
 * such as literals of an unknown datatype or, in QLever, a number and a string or an IRI and a
 * literal. An error in the exclusion FILTER drops the row, so keys would be skipped.
 *
 * NOTE: The parts of `term` are taken by the same functions as those of `expr`, so that both are
 * normalized alike. QLever stores some literals by their value: for `"1.0"^^xsd:decimal` results
 * show `"1.0"`, but `STR` gives `"1"` and `DATATYPE` gives `xsd:double`.
 */
function formatSameTerm(expr: string, term: RdfTerm): string {
  const formatted = formatTermAsLiteral(term);
  if (term.type === "uri") return `(isIRI(${expr}) && ${expr} = ${formatted})`;
  if (term.type !== "literal") throw new Error(`Unexpected key term type: ${term.type}`);
  // NOTE: Some engines do not give the datatype of a language tagged literal
  const datatype = term["xml:lang"] ? [] : [`DATATYPE(${expr}) = DATATYPE(${formatted})`];
  return `(${[
    `isLITERAL(${expr})`,
    // NOTE: Language tags are case-insensitive. `LCASE` also keeps QLever from rewriting the
    // comparison into a language filter, which keeps the wrong rows when the query has ORDER BY
    `LCASE(LANG(${expr})) = LCASE(LANG(${formatted}))`,
    ...datatype,
    `STR(${expr}) = STR(${formatted})`,
  ].join(" && ")})`;
}

/**
 * Condition that holds for the key query rows of `key`. It compares rank and value vars, so that it
 * also matches pseudo-keys. A null value matches anything.
 *
 * NOTE: The value var is only compared once the rank says it is bound.
 *
 * NOTE: Values are not compared with `=`, see `formatSameTerm`.
 */
function formatKeyMatch(idVars: string[], key: Key): string {
  const conditions = idVars.flatMap((idVar) => {
    const value = key[idVar];
    const rankVar = `?${keyRankVar(idVar)}`;
    if (!value) return [];
    if (isUnboundPseudoKey(value)) return [`${rankVar} = ${keyRanks.unbound}`];
    if (isBlankNodePseudoKey(value)) return [`${rankVar} = ${keyRanks.bnode}`];
    return [
      `(${rankVar} = ${keyRanks.term} && ${formatSameTerm(`?${keyValueVar(idVar)}`, value)})`,
    ];
  });
  return conditions.length === 0 ? "true" : conditions.join(" && ");
}

/**
 * Filter that leaves out the key query rows of `excludedKeys`.
 */
function formatKeyExclusion(idVars: string[], excludedKeys: Key[]): string[] {
  if (excludedKeys.length === 0) return [];
  const matches = excludedKeys.map((key) => `(${formatKeyMatch(idVars, key)})`);
  return [`FILTER(!(${matches.join("\n  || ")}))`];
}

/**
 * The order of `queryToWrap`, in which each id var is replaced by its rank and value vars.
 */
function keyOrderDefs(queryToWrap: string, idVars: string[]): Ordering[] {
  const F = new AstFactory();
  return (getOrderModifier(queryToWrap)?.orderDefs ?? []).flatMap((orderDef) => {
    const { expression } = orderDef;
    if (!(F.isTermVariable(expression) && idVars.includes(expression.value))) return [orderDef];
    return [keyRankVar(expression.value), keyValueVar(expression.value)].map((it) => ({
      ...orderDef,
      expression: F.termVariable(it, F.gen()),
    }));
  });
}

/**
 * Format query that only retrieves grouped result keys.
 *
 * Each id var is selected as its rank and value vars, so that all blank nodes of an id var are a
 * single key, as are all its unbound values. Ordering by them instead of the id var keeps the
 * SPARQL order: unbound values first, then blank nodes and then other terms.
 *
 * Pages are not fetched with OFFSET: without ORDER BY the result order may differ between queries,
 * so pages could overlap. Instead every key that was already fetched is passed in `excludedKeys`
 * and the next page is the first `groupLimit` keys of the rest.
 */
export function formatKeyQuery({
  queryToWrap,
  idVars,
  excludedKeys,
  groupLimit,
}: {
  queryToWrap: string;
  idVars: string[];
  excludedKeys: Key[];
  groupLimit: number;
}) {
  const { preamble, main } = splitQueryPreamble(queryToWrap);

  const selectedVars = idVars.flatMap((it) => [keyRankVar(it), keyValueVar(it)]);
  const query = `${preamble}SELECT DISTINCT ${fmtVars(selectedVars)}
WHERE {
${lineAwareIndent(`{\n${lineAwareIndent(main)}\n}`)}
${[...idVars.flatMap(formatKeyBinds), ...formatKeyExclusion(idVars, excludedKeys)].map(lineAwareIndent).join("\n")}
}
LIMIT ${groupLimit}`;

  const orderDefs = keyOrderDefs(queryToWrap, idVars);
  if (orderDefs.length === 0) return query;

  const ast = new Parser().parse(query);
  if (!(ast.type === "query" && ast.subType === "select")) {
    throw new Error("Expected SELECT query, got something else!");
  }

  const F = new AstFactory();
  return new Generator().generate({
    ...ast,
    solutionModifiers: {
      ...ast.solutionModifiers,
      order: F.solutionModifierOrder(orderDefs, F.gen()),
    },
  });
}

export function parseKeyQueryResults({
  table,
  idVars,
}: {
  table: SparqlTableResult;
  idVars: string[];
}): Key[] {
  // NOTE: There might be more vars but as long as we have the required ones, it is fine.
  if (!idVars.every((varName) => table.head.vars.includes(keyRankVar(varName)))) {
    throw new Error("Results do not include all vars!");
  }

  return table.results.bindings.map((it) => {
    const entries = idVars.map((varName) => {
      const rank = Number(it[keyRankVar(varName)]?.value);
      if (rank === keyRanks.unbound) return [varName, unboundPseudoKey] as const;
      if (rank === keyRanks.bnode) return [varName, blankNodePseudoKey] as const;
      const value = it[keyValueVar(varName)];
      if (rank !== keyRanks.term || !value) throw new Error(`Unexpected key of ${varName}`);
      return [varName, value] as const;
    });
    return Object.fromEntries(entries);
  });
}

/**
 * Fetch the first `groupLimit` keys that are not in `excludedKeys`.
 */
export async function fetchKeys({
  queryToWrap,
  idVars,
  excludedKeys,
  groupLimit,
  runQuery,
}: {
  queryToWrap: string;
  idVars: string[];
  excludedKeys: Key[];
  groupLimit: number;
  runQuery: (query: string) => Promise<SparqlTableResult>;
}): Promise<Key[]> {
  const query = formatKeyQuery({ queryToWrap, idVars, excludedKeys, groupLimit });
  return parseKeyQueryResults({ table: await runQuery(query), idVars });
}

export function formatPaginatedQuery({
  cellRequests,
  queryToWrap,
  idVars,
  propNameVar,
  propValVar,
}: {
  cellRequests: CellRequest[];
  queryToWrap: string;
  idVars: string[];
  propNameVar: string;
  propValVar: string;
}): string {
  const { preamble, main } = splitQueryPreamble(queryToWrap);

  const cellQueries = cellRequests.map((cellRequest) =>
    formatCellQuery({
      baseQuery: main,
      cellRequest,
      idVars,
      propNameVar,
      propValVar,
    }),
  );

  const finalQuery = `${preamble}
  SELECT DISTINCT ${fmtVars([...idVars, ...idVars.map(pseudoKeyVar), propNameVar, propValVar])} WHERE {
    ${cellQueries.map((it) => `{${it}}`).join(" UNION ")}
  }`;

  return finalQuery;
}
