import { expect } from "vite-plus/test";
import * as matchers from "jest-extended";
import { parseSparql } from "./src/sparql-parser";

expect.extend({
  ...matchers,
  toBeValidSparqlQuery(received: string) {
    try {
      parseSparql(received);
      return {
        pass: true,
        message: () => "ok",
      };
    } catch (e) {
      return {
        pass: false,
        message: () => `${String(e)}\n${received}`,
      };
    }
  },
});
