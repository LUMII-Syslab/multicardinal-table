import "vite-plus/test";

interface CustomMatchers<R> {
  toBeValidSparqlQuery: () => R;
}

// Vitest v5 assertion types take a return type (R) and a received type (T), and no longer read
// `jest.Matchers` (where jest-extended declares its matchers), so merge both into vitest's Matchers.
// https://vitest.dev/guide/migration/#assertion-types-expose-return-and-received-types
declare module "vitest" {
  interface Matchers<R extends void | Promise<void> = void | Promise<void>, T = unknown>
    extends CustomMatchers<R>, jest.Matchers<R> {}
}
