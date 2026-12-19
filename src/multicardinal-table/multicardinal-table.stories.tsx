import type { Meta, StoryObj } from "@storybook/react-vite";
import { MultiCardinalTableServer } from "./index";
import { defaultColumn, type Props } from "./shared";
import { useMemo, useState } from "react";
import { expect, waitFor } from "storybook/test";
import type { SparqlTableResult, RdfTerm } from "@/sparql_queries";
import type { PaginationState } from "@tanstack/react-table";
import { keyRankVar, keyValueVar } from "@/compact-pagination/granular-compact-pagination";

const meta = {
  title: "multicardinal-table/MultiCardinalTable",
  component: MultiCardinalTableServer,
} satisfies Meta<typeof MultiCardinalTableServer>;

export default meta;
type Story = StoryObj<typeof meta>;

type QueryCallback = Props["queryCallback"];

// NOTE: Mirrors the variable names used by `MulticardinalTableBody`'s cell queries
const PROP_NAME_VAR = "__propName";
const PROP_VAL_VAR = "__propVal";

interface Group {
  idValues: { [k: string]: RdfTerm };
  restValues: { [k: string]: RdfTerm[] };
}

const lit = (v: string): RdfTerm => ({ type: "literal", value: v });

// NOTE: Key queries return the rank and value of each id var, see `formatKeyQuery`. The mock
// datasets have no blank nodes or unbound keys, so every key is ranked as a term.
function withKeys(idVars: string[], keys: Group["idValues"][]): SparqlTableResult {
  const termRank: RdfTerm = { type: "literal", value: "2" };
  return {
    head: { vars: idVars.flatMap((it) => [keyRankVar(it), keyValueVar(it)]) },
    results: {
      bindings: keys.map((key) =>
        Object.fromEntries(
          Object.entries(key).flatMap(([idVar, term]) => [
            [keyRankVar(idVar), termRank],
            [keyValueVar(idVar), term],
          ]),
        ),
      ),
    },
  };
}

// NOTE: Cell queries return one row per (key, column, value), see `formatPaginatedQuery`
function withCells(groups: Group[]): SparqlTableResult {
  const rows = groups.flatMap(({ idValues, restValues }) => {
    return Object.entries(restValues).flatMap(([column, values]) =>
      values.map((v) => ({
        ...Object.fromEntries(Object.entries(idValues).map(([k, t]) => [k, t.value])),
        [PROP_NAME_VAR]: column,
        [PROP_VAL_VAR]: v.value,
      })),
    );
  });

  if (rows.length === 0)
    return { head: { vars: [PROP_NAME_VAR, PROP_VAL_VAR] }, results: { bindings: [] } };

  return {
    head: { vars: Object.keys(rows[0]) },
    results: {
      bindings: rows.map((row) =>
        Object.fromEntries(
          Object.entries(row).map(([k, v]) => [k, { type: "literal", value: v }] as const),
        ),
      ),
    },
  };
}

function inferLimit(query: string): number | null {
  const reRes = query.match(/LIMIT\s+(\d+)\s*$/);
  return reRes ? Number(reRes[1]) : null;
}

/**
 * Whether the key query excludes `key`, see `formatKeyQuery`. Every key that is left out is one
 * `||` alternative of the exclusion filter, which compares the lexical form of each key value with
 * `STR(?__keyValue_x) = STR("value")`, see `formatSameTerm`.
 */
function isExcludedKey(query: string, key: Group["idValues"]): boolean {
  const exclusion = query.match(/FILTER\(!\(([\s\S]*)\)\)\s*\}\s*LIMIT/)?.[1];
  if (!exclusion) return false;
  return exclusion.split("||").some((alternative) => {
    const values = [...alternative.matchAll(/STR\(\?__keyValue_(\w+)\) = STR\("([^"]*)"/g)];
    return values.length > 0 && values.every(([, idVar, value]) => key[idVar]?.value === value);
  });
}

function isKeyQuery(query: string) {
  return !query.includes(PROP_NAME_VAR);
}

/**
 * Serves key queries (paginated by LIMIT and excluded keys) and cell queries from an in-memory
 * dataset.
 */
function datasetCallback(idVars: string[], groups: Group[]): QueryCallback {
  return async ({ query }) => {
    if (query.includes(PROP_NAME_VAR)) {
      // NOTE: Only the columns bound in the query are returned, like a real query would
      const columns = new Set(
        [...query.matchAll(/BIND\("([^"]+)" AS \?__propName\)/g)].map((m) => m[1]),
      );
      return withCells(
        groups.map(({ idValues, restValues }) => ({
          idValues,
          restValues: Object.fromEntries(
            Object.entries(restValues).filter(([column]) => columns.has(column)),
          ),
        })),
      );
    }

    const limit = inferLimit(query);
    const keys = groups.map((it) => it.idValues).filter((key) => !isExcludedKey(query, key));
    const pageKeys = limit === null ? keys : keys.slice(0, limit);

    return withKeys(idVars, pageKeys);
  };
}

function waitForLoaded(canvas: { queryByRole: (role: string) => HTMLElement | null }) {
  return waitFor(() => expect(canvas.queryByRole("status")).not.toBeInTheDocument());
}

function delayPromise(delay: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(() => {
      resolve();
    }, delay);
  });
}

function delayed<T>(delay: number, cb: () => Promise<T>): () => Promise<T> {
  return async () => {
    await delayPromise(delay);
    return await cb();
  };
}

// NOTE: Its projected variables decide which columns get requested, and it has to parse because
// the key and cell queries are formatted from it. The mock ignores it otherwise.
const defaultBaseQuery = `SELECT ?key0 ?key1 ?value0 ?value1 ?value2 ?valueConst WHERE {
  ?s ?p ?o
  BIND(?s AS ?key0)
  BIND(?p AS ?key1)
  BIND(?o AS ?value0)
  BIND(?o AS ?value1)
  BIND(?o AS ?value2)
  BIND(?o AS ?valueConst)
}`;

const defaultArgs: Omit<Story["args"], "queryCallback"> = {
  baseQuery: defaultBaseQuery,
  rawRowLimit: 100_000,
  idVars: [],
};

// NOTE: 25 keys so that there are 3 pages at page size 10
function pagedGroups(): Group[] {
  return Array(25)
    .fill(undefined)
    .map((_, i) => ({
      idValues: {
        key0: lit("A"),
        key1: lit(`B${i}`),
      },
      restValues: {
        value0: [lit("Something")],
        valueConst: [lit("i stay the same")],
      },
    }));
}

const dataWithTwoKeys: Group[] = [
  {
    idValues: { key0: lit("AA"), key1: lit("BB") },
    restValues: {
      value0: [lit("Something")],
      value1: [lit("One thing"), lit("Or another")],
      value2: [lit("I'm fine")],
    },
  },
  {
    idValues: { key0: lit("AA"), key1: lit("CC") },
    restValues: {
      value0: [lit("This"), lit("one"), lit("has"), lit("a"), lit("few"), lit("items")],
      value1: [lit("nothing in the next column")],
      value2: [],
    },
  },
  {
    idValues: { key0: lit("AA"), key1: lit("DD") },
    restValues: {
      value0: [lit("Something")],
      value1: [lit("One thing"), lit("Or another")],
      value2: [lit("I'm fine")],
    },
  },
  {
    idValues: { key0: lit("BB"), key1: lit("CC") },
    restValues: {
      value0: [lit("Something")],
      value1: [lit("One thing"), lit("Or another")],
      value2: [lit("I'm fine")],
    },
  },
  {
    idValues: { key0: lit("BB"), key1: lit("DD") },
    restValues: {
      value0: [lit("Something")],
      value1: [lit("One thing"), lit("Or another")],
      value2: [lit("I'm fine")],
    },
  },
];

export const Empty: Story = {
  args: {
    ...defaultArgs,
    queryCallback: datasetCallback([], []),
  },
  play: async ({ canvas }) => {
    const emptyMsg = await canvas.findByText("No results.");
    await expect(emptyMsg).toBeInTheDocument();
  },
};

export const WithData: Story = {
  args: {
    ...defaultArgs,
    idVars: ["key0", "key1"],
    queryCallback: datasetCallback(["key0", "key1"], dataWithTwoKeys),
  },
  play: async ({ canvas, step }) => {
    await waitForLoaded(canvas);

    // NOTE: Cells are loaded after the keys, so their content can appear later than the spinner
    // going away.
    await step("Id values are shown", async () => {
      // NOTE: Keys repeat across rows, so they are matched by all occurrences
      await expect(await canvas.findAllByText("AA")).not.toHaveLength(0);
      await expect(canvas.getAllByText("BB")).not.toHaveLength(0);
    });

    await step("Cell values are shown", async () => {
      await expect(await canvas.findByText("nothing in the next column")).toBeInTheDocument();
      await expect(canvas.getAllByText("Something")).not.toHaveLength(0);
      await expect(canvas.getAllByText("One thing")).not.toHaveLength(0);
    });

    await step("No empty state", async () => {
      await expect(canvas.queryByText("No results.")).not.toBeInTheDocument();
    });
  },
};

export const WithPagination: Story = {
  args: {
    ...defaultArgs,
    idVars: ["key0", "key1"],
    queryCallback: async () => withKeys([], []),
  },
  // NOTE: Disable arguments in UI that will be overriden regardless
  argTypes: {
    pagination: { control: false },
    onPaginationChange: { control: false },
  },
  render: ({ ...args }) => {
    const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize: 10 });

    return (
      <MultiCardinalTableServer
        {...args}
        queryCallback={datasetCallback(["key0", "key1"], pagedGroups())}
        pagination={pagination}
        onPaginationChange={setPagination}
      />
    );
  },
  play: async ({ canvas, userEvent, canvasElement, step }) => {
    const currentPageNumber = canvasElement.querySelector("[data-current-page]");
    const nextPageButton = canvas.getByText(">");

    await waitForLoaded(canvas);

    await step("First page is shown", async () => {
      await expect(currentPageNumber).toHaveTextContent("1");
      await expect(await canvas.findByText("B0")).toBeInTheDocument();
      await expect(canvas.queryByText("B10")).not.toBeInTheDocument();
    });

    await step("Next page is shown", async () => {
      await userEvent.click(nextPageButton);

      await expect(currentPageNumber).toHaveTextContent("2");
      // NOTE: Rows are remounted while the page is loading, so the element is looked up on every try
      await waitFor(() => expect(canvas.getByText("B10")).toBeInTheDocument());
      await expect(canvas.queryByText("B0")).not.toBeInTheDocument();
    });
  },
};

// NOTE: Every query sent by `PageResettingTable`, to check which page the key queries ask for
const sentQueries: string[] = [];

const narrowBaseQuery = defaultBaseQuery.replace("?value2 ?valueConst WHERE", "?value2 WHERE");

// NOTE: Changing the filter changes the query and its result, like changing a prop that affects it
function PageResettingTable(props: Props) {
  const [narrow, setNarrow] = useState(false);
  const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize: 10 });

  const queryCallback = useMemo<QueryCallback>(() => {
    const callback = datasetCallback(
      ["key0", "key1"],
      narrow ? pagedGroups().slice(0, 12) : pagedGroups(),
    );
    return async (args) => {
      sentQueries.push(args.query);
      return callback(args);
    };
  }, [narrow]);

  return (
    <>
      <button onClick={() => setNarrow((it) => !it)}>Change filter</button>
      <MultiCardinalTableServer
        {...props}
        baseQuery={narrow ? narrowBaseQuery : defaultBaseQuery}
        queryCallback={queryCallback}
        pagination={pagination}
        onPaginationChange={setPagination}
      />
    </>
  );
}

export const ResetsToFirstPageWhenQueryChanges: Story = {
  args: {
    ...defaultArgs,
    idVars: ["key0", "key1"],
    queryCallback: datasetCallback([], []),
  },
  render: (args) => <PageResettingTable {...args} />,
  play: async ({ canvas, userEvent, canvasElement, step }) => {
    const currentPageNumber = canvasElement.querySelector("[data-current-page]");
    sentQueries.length = 0;

    await waitForLoaded(canvas);

    await step("Third page is shown", async () => {
      await userEvent.click(canvas.getByText(">"));
      await userEvent.click(canvas.getByText(">"));

      await expect(currentPageNumber).toHaveTextContent("3");
      await waitFor(() => expect(canvas.getByText("B20")).toBeInTheDocument());
    });

    await step("Changing the query goes back to the first page before querying", async () => {
      const sentBeforeChange = sentQueries.length;

      await userEvent.click(canvas.getByRole("button", { name: "Change filter" }));

      await waitFor(() => expect(canvas.getByText("B0")).toBeInTheDocument());
      await expect(currentPageNumber).toHaveTextContent("1");
      await expect(canvas.queryByText("B20")).not.toBeInTheDocument();

      const keyQueriesAfterChange = sentQueries
        .slice(sentBeforeChange)
        .filter((query) => !query.includes(PROP_NAME_VAR));
      await expect(keyQueriesAfterChange.length).toBeGreaterThan(0);
      // NOTE: Only the first page excludes no keys
      keyQueriesAfterChange.forEach((query) => expect(query).not.toContain("FILTER"));
    });

    await step("Pagination still works after the reset", async () => {
      await userEvent.click(canvas.getByText(">"));

      await expect(currentPageNumber).toHaveTextContent("2");
      await waitFor(() => expect(canvas.getByText("B10")).toBeInTheDocument());
      await expect(canvas.queryByText("B0")).not.toBeInTheDocument();
    });
  },
};

export const CustomColumn: Story = {
  args: {
    ...defaultArgs,
    idVars: ["key0", "key1"],
    queryCallback: datasetCallback(
      ["key0", "key1"],
      [
        {
          idValues: {
            key0: lit("AA"),
            key1: lit("BB"),
          },
          restValues: {
            value0: [lit("val0"), lit("val1"), lit("val2")],
            valueConst: [lit("i stay the same")],
          },
        },
      ],
    ),
    renderHeader: (name) => {
      function colorCn(key: string): string {
        switch (key) {
          case "key0":
            return "bg-red-500";
          case "key1":
            return "bg-blue-500";
          case "value0":
            return "bg-green-400";
          case "valueConst":
            return "bg-yellow-400";
        }
        return "";
      }

      return (
        <div className="flex items-center gap-2 p-2">
          <div className={`size-4 rounded-sm ${colorCn(name)}`} />
          <p className="text-lg">{name}</p>
          <div className={`size-4 rounded-sm ${colorCn(name)}`} />
        </div>
      );
    },
  },
  play: async ({ canvas, step }) => {
    await step("Custom headers are rendered", async () => {
      await expect(await canvas.findByText("key0")).toBeInTheDocument();
      // NOTE: Value columns are only known once their cells are loaded
      await expect(await canvas.findByText("valueConst")).toBeInTheDocument();
    });

    await step("Custom cell values are rendered", async () => {
      await expect(await canvas.findByText("val1")).toBeInTheDocument();
    });
  },
};

export const HidesEmptyColumns: Story = {
  args: {
    ...defaultArgs,
    idVars: ["key0", "key1"],
    // NOTE: `value1` has no value for any key, so it should not be shown. `value2` has a value for
    // one key only, so it should still be shown.
    queryCallback: datasetCallback(
      ["key0", "key1"],
      [
        {
          idValues: { key0: lit("AA"), key1: lit("BB") },
          restValues: { value0: [lit("first")], value1: [], value2: [lit("kept")] },
        },
        {
          idValues: { key0: lit("AA"), key1: lit("CC") },
          restValues: { value0: [lit("second")], value1: [], value2: [] },
        },
      ],
    ),
  },
  play: async ({ canvas, step }) => {
    await waitForLoaded(canvas);

    await step("Columns with values are shown", async () => {
      await expect(await canvas.findByText("first")).toBeInTheDocument();
      await expect(canvas.getByText("value0")).toBeInTheDocument();
      await expect(canvas.getByText("value2")).toBeInTheDocument();
    });

    await step("Column without any values is hidden", async () => {
      await expect(canvas.queryByText("value1")).not.toBeInTheDocument();
    });
  },
};

// NOTE: Every key query sent by `KeyPagesAreCached`
const sentKeyQueries: string[] = [];

export const KeyPagesAreCached: Story = {
  args: {
    ...defaultArgs,
    idVars: ["key0", "key1"],
    queryCallback: datasetCallback([], []),
  },
  render: (args) => {
    const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize: 10 });
    const queryCallback = useMemo<QueryCallback>(() => {
      // NOTE: Cleared on mount, since the first page is queried before `play` runs
      sentKeyQueries.length = 0;
      const callback = datasetCallback(["key0", "key1"], pagedGroups());
      return async (queryArgs) => {
        if (isKeyQuery(queryArgs.query)) sentKeyQueries.push(queryArgs.query);
        return callback(queryArgs);
      };
    }, []);

    return (
      <MultiCardinalTableServer
        {...args}
        queryCallback={queryCallback}
        pagination={pagination}
        onPaginationChange={setPagination}
      />
    );
  },
  play: async ({ canvas, userEvent, canvasElement, step }) => {
    const currentPageNumber = canvasElement.querySelector("[data-current-page]");

    await waitForLoaded(canvas);

    await step("Second page excludes the keys of the first page", async () => {
      await userEvent.click(canvas.getByText(">"));

      await expect(currentPageNumber).toHaveTextContent("2");
      await waitFor(() => expect(canvas.getByText("B10")).toBeInTheDocument());
      await expect(sentKeyQueries).toHaveLength(2);
      const secondPageQuery = sentKeyQueries[1];
      await expect(secondPageQuery).not.toContain("OFFSET");
      [...Array(10).keys()].forEach((i) => expect(secondPageQuery).toContain(`"B${i}"`));
      // NOTE: The lookahead key of the first page is not excluded, it is the first key of this page
      await expect(secondPageQuery).not.toContain(`"B10"`);
    });

    await step("Earlier pages come from the cache", async () => {
      await userEvent.click(canvas.getByText("<"));

      await expect(currentPageNumber).toHaveTextContent("1");
      await waitFor(() => expect(canvas.getByText("B0")).toBeInTheDocument());

      await userEvent.click(canvas.getByText(">"));
      await waitFor(() => expect(canvas.getByText("B10")).toBeInTheDocument());
      await expect(sentKeyQueries).toHaveLength(2);
    });
  },
};

export const CanOverpageOnNoSizeInformation: Story = {
  args: {
    ...defaultArgs,
    idVars: ["key0", "key1"],
    queryCallback: datasetCallback(["key0", "key1"], pagedGroups()),
  },
  play: async ({ canvas, userEvent, canvasElement, step }) => {
    const currentPageNumberInitial = canvasElement.querySelector("[data-current-page]");
    const nextPageButton = canvas.getByText(">");

    await step("Assert initial state", async () => {
      await waitForLoaded(canvas);

      await expect(nextPageButton).not.toBeDisabled();

      // NOTE: Page count is not known, so there is no last page button
      await expect(canvas.queryByText(">>")).not.toBeInTheDocument();

      await expect(currentPageNumberInitial).toBeInTheDocument();
      await expect(currentPageNumberInitial).toHaveTextContent("1");
    });

    await step("Page can be changed", async () => {
      await userEvent.click(nextPageButton);

      await expect(currentPageNumberInitial).toHaveTextContent("2");
    });
  },
};

export const Resizable: Story = {
  args: {
    ...defaultArgs,
    idVars: ["key0", "key1"],
    queryCallback: datasetCallback(["key0", "key1"], dataWithTwoKeys),
  },
  play: async ({ userEvent, canvas, canvasElement, step }) => {
    await waitForLoaded(canvas);
    await canvas.findAllByText("AA");

    const columnIndex = 1;
    const dragHandle = canvasElement.querySelector(`[data-column-index="${columnIndex}"]`);
    if (!dragHandle) throw "Unexpected missing drag handle!";

    const col = canvasElement.querySelector(`table > thead > tr > :nth-child(${columnIndex + 1})`);

    if (!col) throw "Unexpected missing column element!";

    const from = { clientX: 800, clientY: 100 };
    const to = { clientX: 10, clientY: 10 };

    // NOTE: How much we move horizontally (signed)
    const dx = to.clientX - from.clientX;
    // NOTE: minimal amount of delta to apply to reach smallest size (signed)
    const minimalDx = defaultColumn.minSize - defaultColumn.size;

    await step("Initial checks", async () => {
      await expect(dx).toBeLessThanOrEqual(minimalDx);
      await expect(col.clientWidth).toBe(defaultColumn.size);
    });

    await step("Resizing", async () => {
      await userEvent.pointer([
        { keys: "[MouseLeft>]", coords: from, target: dragHandle },
        { coords: to, target: dragHandle },
        { keys: "[/MouseLeft]" },
      ]);

      await expect(col.clientWidth).toBe(defaultColumn.minSize);
    });
  },
};

export const QueryFailure: Story = {
  args: {
    ...defaultArgs,
    queryCallback: async () => {
      throw new Error("failure");
    },
  },
  play: async ({ canvas }) => {
    // NOTE: Query is retried by the query client before the error is shown
    const errorMsg = await canvas.findByText("error", { exact: false }, { timeout: 15_000 });
    await expect(errorMsg).toBeInTheDocument();

    const retryButton = canvas.getByText("retry", { exact: false });
    await expect(retryButton).toBeInTheDocument();
  },
};

const SLOW_QUERY_KEY = { key0: lit("AA"), key1: lit("BB") };

export const SlowSuccessfulQuery: Story = {
  args: {
    ...defaultArgs,
    idVars: ["key0", "key1"],
    queryCallback: async (args) =>
      delayed(1000, async () => {
        if (isKeyQuery(args.query)) return withKeys(["key0", "key1"], [SLOW_QUERY_KEY]);
        return withCells([
          {
            idValues: SLOW_QUERY_KEY,
            restValues: { value0: [lit("query successful")] },
          },
        ]);
      })(),
  },
  play: async ({ canvas, step }) => {
    await step("Spinner is shown while loading", async () => {
      const spinner = await canvas.findByRole("status");
      await expect(spinner).toBeInTheDocument();
    });

    await step("Data is shown after loading", async () => {
      const tableItem = await canvas.findByText("query successful", {}, { timeout: 5_000 });
      await expect(tableItem).toBeInTheDocument();

      await waitForLoaded(canvas);
    });
  },
};

// NOTE: Shared between the query callback and play function of `SlowQueryFailThenSucceed`
const flakyQuery = { failing: true };

export const SlowQueryFailThenSucceed: Story = {
  args: {
    ...defaultArgs,
    idVars: ["key0", "key1"],
    queryCallback: async (args) =>
      delayed(1000, async () => {
        if (flakyQuery.failing) throw new Error("womp womp");

        if (isKeyQuery(args.query)) return withKeys(["key0", "key1"], [SLOW_QUERY_KEY]);

        return withCells([
          {
            idValues: SLOW_QUERY_KEY,
            restValues: { value0: [lit("query successful")] },
          },
        ]);
      })(),
  },
  play: async ({ canvas, userEvent, step }) => {
    flakyQuery.failing = true;

    await step("Wait for error", async () => {
      const errorMsg = await canvas.findByText("error", { exact: false }, { timeout: 15_000 });
      await expect(errorMsg).toBeInTheDocument();
    });

    await step("Wait for data", async () => {
      flakyQuery.failing = false;

      const retryButton = canvas.getByText("retry", { exact: false });
      await userEvent.click(retryButton);

      // NOTE: Keys and then cells are fetched, each with a delay
      const tableItem = await canvas.findByText("query successful", {}, { timeout: 5_000 });
      await expect(tableItem).toBeInTheDocument();
    });
  },
};

// NOTE: Delays keys and cells separately so that each loading stage can be observed
function stagedCallback(
  keyDelay: number,
  cellDelay: number,
  callback: QueryCallback,
): QueryCallback {
  return async (args) => {
    await delayPromise(args.query.includes(PROP_NAME_VAR) ? cellDelay : keyDelay);
    return callback(args);
  };
}

export const LoadingSpinners: Story = {
  args: {
    ...defaultArgs,
    idVars: ["key0", "key1"],
    queryCallback: stagedCallback(
      1000,
      2000,
      datasetCallback(
        ["key0", "key1"],
        [
          {
            idValues: { key0: lit("AA"), key1: lit("BB") },
            restValues: { value0: [lit("query successful")] },
          },
        ],
      ),
    ),
  },
  play: async ({ canvas, step }) => {
    await step("Spinner is shown while keys and rest values are loading", async () => {
      await expect(await canvas.findByRole("status")).toBeInTheDocument();
      await expect(canvas.queryByText("AA")).not.toBeInTheDocument();
      await expect(canvas.queryByText("query successful")).not.toBeInTheDocument();
    });

    await step(
      "Keys are shown with spinner in rest values while rest values are loading",
      async () => {
        await expect(await canvas.findByText("AA")).toBeInTheDocument();
        await expect(canvas.getByRole("status")).toBeInTheDocument();
        await expect(canvas.queryByText("query successful")).not.toBeInTheDocument();
      },
    );

    await step("No spinner is shown when everything is loaded", async () => {
      await expect(
        await canvas.findByText("query successful", {}, { timeout: 5_000 }),
      ).toBeInTheDocument();
      // NOTE: Every column is fetched separately, so the spinner can outlast the first cell
      await waitForLoaded(canvas);
    });
  },
};

const initialGroup: Group = {
  idValues: { key0: lit("AA"), key1: lit("BB") },
  restValues: { value0: ["v1", "v2", "v3", "v4", "v5"].map(lit) },
};

const increasedGroup: Group = {
  idValues: { key0: lit("AA"), key1: lit("BB") },
  restValues: { value0: ["v1", "v2", "v3", "v4", "v5", "v6", "v7"].map(lit) },
};

export const IncreasingLimitShowsSpinnerInCell: Story = {
  args: {
    ...defaultArgs,
    idVars: ["key0", "key1"],
    // NOTE: The initial cell is limited to 5 values, so it can be increased. Its increased limit is
    // 10, which fetches 7 values after a delay so that the spinner can be observed.
    queryCallback: async (args) => {
      if (args.query.includes(PROP_NAME_VAR) && args.query.includes("LIMIT 10")) {
        await delayPromise(1000);
        return datasetCallback(["key0", "key1"], [increasedGroup])(args);
      }
      return datasetCallback(["key0", "key1"], [initialGroup])(args);
    },
  },
  play: async ({ canvas, userEvent, canvasElement, step }) => {
    await step("Initial values are shown", async () => {
      await expect(await canvas.findByText("v5")).toBeInTheDocument();
    });

    const headerCount = canvasElement.querySelectorAll("thead th").length;

    await step("Spinner is shown in the increased cell and no column is added", async () => {
      await userEvent.click(canvas.getByRole("button", { name: "Show more values" }));

      const spinner = await canvas.findByRole("status");
      const headers = [...canvasElement.querySelectorAll("thead th")];
      await expect(headers).toHaveLength(headerCount);

      const cell = spinner.closest("td");
      if (!cell?.parentElement) throw "Unexpected spinner outside of a cell!";
      const valueColumnIndex = headers.findIndex((it) => it.textContent === "value0");
      await expect([...cell.parentElement.children].indexOf(cell)).toBe(valueColumnIndex);
    });

    await step("Increased values are shown after loading", async () => {
      await expect(await canvas.findByText("v7", {}, { timeout: 5_000 })).toBeInTheDocument();
      await waitForLoaded(canvas);
    });
  },
};

// NOTE: Fails the first query that fetches `column`, every later query succeeds
function failFirstQueryOfColumn(column: string, callback: QueryCallback): QueryCallback {
  let failed = false;
  return async (args) => {
    if (!failed && args.query.includes(`BIND("${column}" AS ?${PROP_NAME_VAR})`)) {
      failed = true;
      throw new Error("womp womp");
    }
    return callback(args);
  };
}

// NOTE: Both `value1` cells fail on their first load, so each one can be retried on its own
const FAILING_VALUE1_GROUPS: Group[] = [
  {
    idValues: { key0: lit("AA"), key1: lit("BB") },
    restValues: { value0: [lit("kept value")], value1: [lit("first value")] },
  },
  {
    idValues: { key0: lit("AA"), key1: lit("CC") },
    restValues: { value0: [lit("kept value")], value1: [lit("second value")] },
  },
];

export const CellErrorCanBeRetriedPerCell: Story = {
  args: {
    ...defaultArgs,
    idVars: ["key0", "key1"],
    queryCallback: failFirstQueryOfColumn(
      "value1",
      datasetCallback(["key0", "key1"], FAILING_VALUE1_GROUPS),
    ),
  },
  play: async ({ canvas, userEvent, step }) => {
    await step("Failed cells show an error and a retry button", async () => {
      await waitForLoaded(canvas);

      await expect(await canvas.findAllByText("Could not get data")).toHaveLength(2);
      await expect(canvas.getAllByRole("button", { name: "Retry" })).toHaveLength(2);
      await expect(canvas.getByText("value1")).toBeInTheDocument();
      // NOTE: Cells that did not fail are shown as usual
      await expect(canvas.getAllByText("kept value")).toHaveLength(2);
    });

    await step("Retrying one cell only refetches that cell", async () => {
      await userEvent.click(canvas.getAllByRole("button", { name: "Retry" })[0]);

      await expect(await canvas.findByText("first value")).toBeInTheDocument();
      await expect(canvas.getAllByText("Could not get data")).toHaveLength(1);
      await expect(canvas.queryByText("second value")).not.toBeInTheDocument();
    });

    await step("Retrying the other cell shows its value", async () => {
      await userEvent.click(canvas.getByRole("button", { name: "Retry" }));

      await expect(await canvas.findByText("second value")).toBeInTheDocument();
      await expect(canvas.queryByText("Could not get data")).not.toBeInTheDocument();
      await expect(canvas.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
    });
  },
};

// NOTE: Re-renders the table without changing its data, like a parent component that re-renders
function RerenderableTable(props: Props) {
  const [queryCallback] = useState(() =>
    failFirstQueryOfColumn("value1", datasetCallback(["key0", "key1"], FAILING_VALUE1_GROUPS)),
  );
  const [renderCount, setRenderCount] = useState(0);

  return (
    <>
      <button onClick={() => setRenderCount((it) => it + 1)}>Re-render table</button>
      <p>Render count: {renderCount}</p>
      <MultiCardinalTableServer {...props} queryCallback={queryCallback} />
    </>
  );
}

export const RetryWorksAfterParentRerenders: Story = {
  args: {
    ...defaultArgs,
    idVars: ["key0", "key1"],
    // NOTE: Replaced by the failing callback in `RerenderableTable`
    queryCallback: datasetCallback([], []),
  },
  render: (args) => <RerenderableTable {...args} />,
  play: async ({ canvas, userEvent, step }) => {
    await step("Failed cells show an error", async () => {
      await waitForLoaded(canvas);
      await expect(await canvas.findAllByText("Could not get data")).toHaveLength(2);
    });

    await step("Parent re-renders", async () => {
      await userEvent.click(canvas.getByRole("button", { name: "Re-render table" }));
      await expect(canvas.getByText("Render count: 1")).toBeInTheDocument();
    });

    await step("Retry still refetches the cell after re-rendering", async () => {
      await userEvent.click(canvas.getAllByRole("button", { name: "Retry" })[0]);

      await expect(await canvas.findByText("first value")).toBeInTheDocument();
      await expect(canvas.getAllByText("Could not get data")).toHaveLength(1);
    });
  },
};

// NOTE: Every cell query fails while `active`, so every cell is errored until the story turns it off
const failingCells = { active: true };

const ALL_CELLS_GROUPS: Group[] = [
  {
    idValues: { key0: lit("AA"), key1: lit("BB") },
    restValues: { value0: [lit("zero one")], value1: [lit("one one")] },
  },
  {
    idValues: { key0: lit("AA"), key1: lit("CC") },
    restValues: { value0: [lit("zero two")], value1: [lit("one two")] },
  },
];

export const RetryAllRetriesEveryErroredCell: Story = {
  args: {
    ...defaultArgs,
    idVars: ["key0", "key1"],
    queryCallback: async (args) => {
      if (args.query.includes(PROP_NAME_VAR) && failingCells.active) throw new Error("womp womp");
      return datasetCallback(["key0", "key1"], ALL_CELLS_GROUPS)(args);
    },
  },
  play: async ({ canvas, userEvent, step }) => {
    failingCells.active = true;

    await step("Failed cells show an error and a single Retry all button", async () => {
      await waitForLoaded(canvas);

      // NOTE: Every rest column of the base query is errored, including the ones without values
      await expect(await canvas.findAllByText("Could not get data")).toHaveLength(14);
      await expect(canvas.getAllByRole("button", { name: "Retry" })).toHaveLength(14);
      await expect(canvas.getAllByRole("button", { name: "Retry all" })).toHaveLength(1);
    });

    await step("Retry all refetches every failed cell", async () => {
      failingCells.active = false;
      await userEvent.click(canvas.getByRole("button", { name: "Retry all" }));

      await expect(await canvas.findByText("one two")).toBeInTheDocument();
      await expect(canvas.getByText("zero one")).toBeInTheDocument();
      await expect(canvas.getByText("zero two")).toBeInTheDocument();
      await expect(canvas.getByText("one one")).toBeInTheDocument();
      await expect(canvas.queryByText("Could not get data")).not.toBeInTheDocument();
    });

    await step("Retry all is hidden once no cell has failed", async () => {
      await expect(canvas.queryByRole("button", { name: "Retry all" })).not.toBeInTheDocument();
      await expect(canvas.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
    });
  },
};

export const RetryAllIsHiddenWithoutCellErrors: Story = {
  args: {
    ...defaultArgs,
    idVars: ["key0", "key1"],
    queryCallback: datasetCallback(["key0", "key1"], ALL_CELLS_GROUPS),
  },
  play: async ({ canvas, step }) => {
    await step("Cells are shown and Retry all is not", async () => {
      await expect(await canvas.findByText("one two")).toBeInTheDocument();
      await waitForLoaded(canvas);

      await expect(canvas.queryByRole("button", { name: "Retry all" })).not.toBeInTheDocument();
    });
  },
};
