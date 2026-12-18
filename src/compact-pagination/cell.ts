import type { MulticardinalTableData } from "@/multi-cardinal-table-util";
import { findVars } from "@/query-util";
import type { RdfTerm } from "@/sparql_queries";
import { Option, MutableHashMap, Data, Equal } from "effect";
import { fmtVars, formatTermAsLiteral } from "./util";
import {
  blankPseudoKeyMarker,
  isBlankNodePseudoKey,
  isUnboundPseudoKey,
  pseudoKeyVar,
} from "./pseudo-key";

type CellKey = MulticardinalTableData["rows"][number]["idValues"];

export interface CellRequest {
  limit: number;
  key: CellKey;
  column: string;
}

export interface MCTCell extends CellRequest {
  values: RdfTerm[];
}

export function initialCellRequests({
  keys,
  queryToWrap,
  idVars,
  limit,
}: {
  keys: CellKey[];
  queryToWrap: string;
  idVars: string[];
  limit: number;
}): CellRequest[] {
  const columns = findVars({ query: queryToWrap }).filter((it) => !idVars.includes(it));

  return keys.flatMap((key) =>
    columns.map(
      (column) =>
        ({
          column,
          key,
          limit,
        }) satisfies CellRequest,
    ),
  );
}

function formatKeyFilters(
  varNames: string[],
  valueMap: MulticardinalTableData["rows"][number]["idValues"],
): string {
  return varNames
    .flatMap((varName) => {
      const item = valueMap[varName];
      if (!item) return [];
      if (isBlankNodePseudoKey(item)) return `FILTER(isBLANK(?${varName}))`;
      if (isUnboundPseudoKey(item)) return `FILTER(!BOUND(?${varName}))`;
      return `FILTER(?${varName} = ${formatTermAsLiteral(item)})`;
    })
    .join("\n");
}

export function formatCellQuery({
  idVars,
  cellRequest: { column, key, limit },
  propNameVar,
  propValVar,
  baseQuery,
}: {
  idVars: string[];
  cellRequest: CellRequest;
  propNameVar: string;
  propValVar: string;
  baseQuery: string;
}) {
  // NOTE: Blank vars are replaced by their pseudo-key var, so that DISTINCT and LIMIT count values
  // instead of blank nodes
  const blankVars = idVars.filter((it) => isBlankNodePseudoKey(key[it]));
  const selectedVars = [
    ...idVars.filter((it) => !blankVars.includes(it)),
    ...blankVars.map(pseudoKeyVar),
    propNameVar,
    propValVar,
  ];

  return `SELECT DISTINCT ${fmtVars(selectedVars)} WHERE {
      {${baseQuery}}
      ${formatKeyFilters(idVars, key)}
      ${blankVars.map((it) => `BIND("${blankPseudoKeyMarker}" AS ?${pseudoKeyVar(it)})`).join("\n      ")}
      BIND("${column}" AS ?${propNameVar})
      BIND(?${column} AS ?${propValVar})
    } LIMIT ${limit}`;
}

// NOTE: Data.struct/Data.array only compare nested values by value if those are Data values too,
// so convert the whole value tree recursively
function toValueData<T>(value: T): T {
  if (Array.isArray(value)) return Data.array(value.map(toValueData)) as T;
  if (value !== null && typeof value === "object") {
    return Data.struct(
      Object.fromEntries(Object.entries(value).map(([k, v]) => [k, toValueData(v)] as const)),
    ) as T;
  }
  return value;
}

/**
 * Convert from cells to multicardinal table and sort by `idVals`.
 **/
export function cellsToMulticardinalTable(
  cells: MCTCell[],
  idVals: CellKey[],
): MulticardinalTableData["rows"] {
  const collector = MutableHashMap.empty<CellKey, MCTCell[]>();

  // NOTE: Group by key
  cells.forEach((cell) => {
    const key = toValueData(cell.key);

    collector.pipe(
      MutableHashMap.modifyAt(key, (cells) => {
        const current = Option.getOrElse(cells, () => []);
        return Option.some([...current, cell]);
      }),
    );
  });

  return collector
    .pipe(MutableHashMap.values)
    .flatMap((cells) => {
      if (cells.length === 0) return [];
      const { key } = cells[0];
      return {
        idValues: key,
        restValues: Object.fromEntries(cells.map((it) => [it.column, it.values] as const)),
      } satisfies MulticardinalTableData["rows"][number];
    })
    .toSorted((a, b) => {
      // FIXME: Sorting not working as expected
      const aNew = idVals.findIndex((it) => Equal.equals(toValueData(it), toValueData(a.idValues)));
      const bNew = idVals.findIndex((it) => Equal.equals(toValueData(it), toValueData(b.idValues)));

      return aNew - bNew;
    });
}
