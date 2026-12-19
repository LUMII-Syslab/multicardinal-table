import { splitQueryPreamble } from "./query-util";

export interface RDFTermIRI {
  type: "uri";
  // NOTE: IRI
  value: string;
}

export interface RDFTermLiteral {
  type: "literal";
  value: string;
  "xml:lang"?: string;
  // Refer to https://www.w3.org/TR/xmlschema-2/#built-in-datatypes
  // NOTE: IRI
  datatype?: string;
}

export interface RdfTermBnode {
  type: "bnode";
  value: string;
}

export type RdfTerm = RDFTermIRI | RDFTermLiteral | RdfTermBnode;

// NOTE: See https://www.w3.org/TR/sparql11-results-json/ for specification
export interface SparqlTableResult {
  head: {
    vars: string[];
    // NOTE: This exists in spec but its type is not defined and I have never seen that in use.
    //link?: string[],
  };
  results: {
    bindings: {
      [key: string]: RdfTerm;
    }[];
  };
}

export class RequestError extends Error {
  response: Response;

  constructor(response: Response, message: string) {
    super(message);
    this.response = response;
  }
}

export async function requestAsSparqlTableResult(
  url: URL,
  queryString: string,
  signal?: AbortSignal,
): Promise<SparqlTableResult> {
  // NOTE: It's possible to run queries via GET but it doesn't work when queries are long. I
  // managed to obtain 5xx error because Varnish couldn't handle the GET request.

  const req = new Request(url, {
    method: "POST",
    headers: {
      // NOTE: Some endpoints return xml by default, so we have to be explicit
      // NOTE: And it also has to be "sparql-results" because in some rare occasions (e.g.
      // Muziekweb SparQL endpoint) you can get json directly as an array.
      Accept: "application/sparql-results+json",
    },
    body: new URLSearchParams({
      query: queryString,
    }),
    signal,
  });

  const res = await fetch(req);

  if (!res.ok) {
    throw new RequestError(res, "Unexpected response");
  }

  // FIXME: Validate data shape
  const data = (await res.json()) as SparqlTableResult;

  return data;
}

export function formatMultiCardinalTableAsSelectQuery(
  rdfType: string,
  properties: string[],
  idLimit: number,
) {
  const queryString = `
PREFIX rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#>

SELECT ?sub ?pred ?obj
WHERE {
  ?sub ?pred ?obj .
  FILTER(?pred IN (
${properties.map((prop) => `    <${prop}>`).join(",\n")}
  ))
  {
    SELECT DISTINCT ?sub
    WHERE {
      ?sub ?pred ?obj .
      ?sub rdf:type ${rdfType} .
${properties.map((prop, i) => `      ?sub <${prop}> ?tmpObj${i} .`).join("\n")}
    }
    LIMIT ${idLimit}
  }
}
`;

  return queryString;
}

/**
 * Get query that should correspond to `groupLimit` grouped rows.
 *
 * If this query returns a table with rowCount === globalLimit, the results should not be used
 * because the result is incomplete and some target columns may be missing, depending on how the
 * rows are ordered.
 *
 * @property queryToWrap The query that needs to be paginated
 * @property idVars Set of variables that are used as id
 * @property groupLimit Count of grouped rows to receive
 * @property groupOffset OFFSET that is applied to grouped rows
 * @property globalLimit Raw row count limit
 */
export function formatUniversalPaginatorQuery({
  queryToWrap,
  idVars,
  groupLimit,
  groupOffset,
  globalLimit,
}: {
  queryToWrap: string;
  idVars: string[];
  groupLimit: number;
  groupOffset: number;
  globalLimit: number;
}): string {
  const selectedVars = idVars.map((varName) => `?${varName}`).join(" ");

  const indentation = "  ";
  const indent = (line: string) => `${indentation}${line}`;
  const lineAwareIndent = (src: string) => src.split("\n").map(indent).join("\n");

  const { preamble, main } = splitQueryPreamble(queryToWrap);

  const distinctQuery = `SELECT DISTINCT ${selectedVars}
WHERE {
${lineAwareIndent(main)}
}
LIMIT ${groupLimit}
OFFSET ${groupOffset}`;

  // NOTE: The basic principle is to inject `distinctQuery` along with the regular query. The
  // neighboring `distinctQuery` filters the result set and then it's just a matter of wrapping
  // those two queries into same WHERE block which are returned as is, with group limit.
  const fmt = [
    preamble,
    "SELECT * WHERE {",
    lineAwareIndent(["{", lineAwareIndent(distinctQuery), "}"].join("\n")),
    lineAwareIndent(["{", lineAwareIndent(main), "}"].join("\n")),
    `} LIMIT ${globalLimit}`,
  ].join("\n");

  return fmt;
}

/**
 * Make query that counts grouped and total row count.
 *
 * Even though globalLimit is optional, it's advisable to set it in order to avoid seeking too many
 * rows. If `globalLimit` is set and the query returns result with count `globalLimit`, returned
 * grouped count is the minimum count and is not guaranteed to be exact.
 */
export function formatUniversalPaginatorQueryCounter({
  queryToWrap,
  idVars,
  globalLimit,
  globalRowCountVar,
  groupedRowCountVar,
}: {
  /** Query about which the info is retrieved. */
  queryToWrap: string;
  /** Columns that are used as a composite key. */
  idVars: string[];
  /** Name of the variable that will hold global row count. */
  globalRowCountVar: string;
  /** Name of the variable that will hold grouped row count. */
  groupedRowCountVar: string;
  /** Max count of grouped rows. */
  groupLimit?: number;
  /** Max count of total rows. */
  globalLimit?: number;
}): string {
  const colsFmt = idVars.map((colName) => `?${colName}`).join(" ");

  const indentation = "  ";
  const indent = (line: string) => `${indentation}${line}`;
  const lineAwareIndent = (src: string) => src.split("\n").map(indent).join("\n");

  const { preamble, main } = splitQueryPreamble(queryToWrap);

  const query = [
    preamble,
    "SELECT",
    `(COUNT(*) AS ?${globalRowCountVar})`,
    `(COUNT(DISTINCT *) AS ?${groupedRowCountVar})`,
    "{",
    lineAwareIndent(
      [
        `SELECT ${colsFmt} WHERE {`,
        lineAwareIndent(main),
        ["}", ...(globalLimit ? [`LIMIT ${globalLimit}`] : [])].join(" "),
      ].join("\n"),
    ),
    "}",
  ].join("\n");

  return query;
}
