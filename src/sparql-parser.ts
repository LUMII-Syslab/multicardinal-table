import { Parser } from "@traqula/parser-sparql-1-1";
import { AstFactory } from "@traqula/rules-sparql-1-1";

export type SparqlAst = ReturnType<Parser["parse"]>;

// NOTE: Constructing a parser builds the whole grammar, which takes ~20ms, while parsing a query
// takes well under a millisecond. Thus parsers are shared, use these functions instead of
// `new Parser()`.
let parser: Parser | undefined;
let locationParser: Parser | undefined;

/**
 * Parse a SPARQL query. Throws if it is not valid.
 */
export function parseSparql(query: string): SparqlAst {
  parser ??= new Parser();
  // NOTE: The factory numbers the blank nodes of `[]`. With a shared one the same query would get
  // different labels on every parse, and generated queries are used as cache keys.
  return parser.parse(query, { astFactory: new AstFactory({ tracksSourceLocation: false }) });
}

/**
 * Like `parseSparql`, but AST nodes also have their location in `query`.
 */
export function parseSparqlWithLocations(query: string): SparqlAst {
  locationParser ??= new Parser({
    defaultContext: { astFactory: new AstFactory() },
    lexerConfig: { positionTracking: "full" },
  });
  return locationParser.parse(query, { astFactory: new AstFactory() });
}
