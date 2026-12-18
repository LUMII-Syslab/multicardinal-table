import {
  queryOptions,
  useQueries,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import {
  getCoreRowModel,
  getPaginationRowModel,
  useReactTable,
  type OnChangeFn,
  type ColumnDef,
  type PaginationState,
} from "@tanstack/react-table";
import { defaultColumn, restValuesPlaceholderId, type Props, type Row } from "./shared";
import { fetchKeys, type Key } from "@/compact-pagination/granular-compact-pagination";
import {
  cellsToMulticardinalTable,
  initialCellRequests,
  type CellRequest,
} from "@/compact-pagination/cell";
import { createCellBatcher, defaultBatchingStrategy, type BatchingStrategy } from "./cell-batcher";
import { valueEqual } from "@/func-util";
import { findVars } from "@/query-util";
import { KeyDisplay } from "./TermDisplay";
import { ValueCell } from "./ValueCell";

type QueryCallback = Props["queryCallback"];

/** One key more than a page, so that a full result means there is a next page. */
export function lookaheadKeyLimit(pagination: Pick<PaginationState, "pageSize">) {
  return pagination.pageSize + 1;
}

export interface KeyPage {
  /** Keys of the page, followed by the lookahead key if there is a next page. */
  keys: Key[];
  /** Keys of every earlier page, without their lookahead keys. */
  previousKeys: Key[];
}

/**
 * Keys of the page and of every earlier page, without the lookahead key. The next page excludes them.
 */
export function fetchedKeys(page: KeyPage, pageSize: number): Key[] {
  return [...page.previousKeys, ...page.keys.slice(0, pageSize)];
}

interface KeyPageArgs {
  queryClient: QueryClient;
  queryCallback: QueryCallback;
  queryToWrap: string;
  idVars: string[];
  pageSize: number;
  pageIndex: number;
}

export function keyPageQueryKey({
  queryToWrap,
  idVars,
  pageSize,
  pageIndex,
}: Pick<KeyPageArgs, "queryToWrap" | "idVars" | "pageSize" | "pageIndex">) {
  return ["useKeyPage", { queryToWrap, idVars, pageSize, pageIndex }] as const;
}

/**
 * Each key page has its own cache entry. Without ORDER BY the key order may differ between queries,
 * so a page is not fetched with OFFSET but by excluding the keys of every earlier page. The earlier
 * page is loaded from the cache, or fetched first if it is not there.
 *
 * NOTE: Pages are never refetched or dropped once they are loaded. A refetched page could hold other
 * keys than the one the later pages excluded, and then pages would overlap or skip keys.
 */
export function keyPageQueryOptions(args: KeyPageArgs) {
  const { queryClient, queryCallback, queryToWrap, idVars, pageSize, pageIndex } = args;

  return queryOptions({
    queryKey: keyPageQueryKey(args),
    queryFn: async ({ signal }): Promise<KeyPage> => {
      const previousKeys =
        pageIndex === 0
          ? []
          : fetchedKeys(
              await queryClient.ensureQueryData(
                keyPageQueryOptions({ ...args, pageIndex: pageIndex - 1 }),
              ),
              pageSize,
            );
      const keys = await fetchKeys({
        queryToWrap,
        idVars,
        excludedKeys: previousKeys,
        groupLimit: lookaheadKeyLimit({ pageSize }),
        runQuery: (query) => queryCallback({ query, signal }),
      });
      return { keys, previousKeys };
    },
    staleTime: Infinity,
    gcTime: Infinity,
  });
}

export function useKeyValues({
  queryCallback,
  pageSize,
  pageIndex,
  idVars,
  queryToWrap,
}: {
  queryCallback: QueryCallback;
  queryToWrap: string;
  idVars: string[];
  pageSize: number;
  pageIndex: number;
}) {
  const queryClient = useQueryClient();
  return useQuery({
    ...keyPageQueryOptions({
      queryClient,
      queryCallback,
      queryToWrap,
      idVars,
      pageSize,
      pageIndex,
    }),
    select: (page) => page.keys,
  });
}

function cellQueryKey({
  baseQuery,
  idVars,
  cellRequest,
}: {
  baseQuery: string;
  idVars: string[];
  cellRequest: CellRequest;
}) {
  return ["useCell", { baseQuery, idVars, cellRequest }] as const;
}

export function useCells(args: {
  baseQuery: string;
  idVars: string[];
  cellRequests: CellRequest[];
  queryCallback: QueryCallback;
  batchingStrategy?: BatchingStrategy;
}) {
  const {
    baseQuery,
    idVars,
    cellRequests,
    queryCallback,
    batchingStrategy = defaultBatchingStrategy,
  } = args;

  const queryClient = useQueryClient();

  const batcher = useMemo(
    () => createCellBatcher({ baseQuery, idVars, queryCallback, batchingStrategy }),
    [baseQuery, idVars, queryCallback, batchingStrategy],
  );

  const cellsQuery = useQueries({
    // NOTE: Every cell has its own cache entry. The batcher only changes how the requests
    // are sent, so a changed cell (e.g. after increasing its limit) refetches only itself.
    queries: cellRequests.map((cellRequest) => ({
      queryKey: cellQueryKey({ baseQuery, idVars, cellRequest }),
      queryFn: ({ signal }) => batcher.load(cellRequest, signal),
      retry: false,
    })),
    combine: (queries) => ({
      data: queries.flatMap((it) => (it.data ? [it.data] : [])),
      isPending: queries.some((it) => it.isPending),
      pendingCellRequests: cellRequests.filter((_, i) => queries[i].isPending),
      isError: queries.some((it) => it.isError),
      erroredCellRequests: cellRequests.filter((_, i) => queries[i].isError),
      // NOTE: A failed cell that is being refetched keeps its error until the refetch settles
      retryingCellRequests: cellRequests.filter(
        (_, i) => queries[i].isError && queries[i].isFetching,
      ),
    }),
  });

  // NOTE: Refetches only the given cell, the other cells keep their state
  function retryCell(cellRequest: CellRequest) {
    return queryClient.refetchQueries({
      queryKey: cellQueryKey({ baseQuery, idVars, cellRequest }),
      exact: true,
    });
  }

  // NOTE: Every failed cell is refetched through the same path as `retryCell`, so the batcher still
  // groups their requests
  function retryErroredCells() {
    return Promise.all(cellsQuery.erroredCellRequests.map((cellRequest) => retryCell(cellRequest)));
  }

  return { ...cellsQuery, retryCell, retryErroredCells };
}

/**
 * Variables of the query, in the order they first appear in its text. `findVars` does not keep that
 * order for `SELECT *`.
 */
function findVarsInTextOrder(query: string): string[] {
  const textOrder = [...query.matchAll(/[?$]([A-Za-z0-9_]+)/g)].map((match) => match[1]);
  return findVars({ query }).toSorted((a, b) => textOrder.indexOf(a) - textOrder.indexOf(b));
}

/**
 * Value columns in the order of the query's variables. Columns stay in that order while cells are
 * loading, failing or having their limit increased.
 *
 * A column is hidden when it has no value in any shown row. A column whose cell is loading after a
 * limit increase or has failed is kept, so its spinner or error is still shown.
 */
export function getRestColumns({
  queryToWrap,
  idVars,
  data,
  loadingIncreasedCellRequests,
  erroredCellRequests,
}: {
  queryToWrap: string;
  idVars: string[];
  data: Row[];
  loadingIncreasedCellRequests: CellRequest[];
  erroredCellRequests: CellRequest[];
}): string[] {
  return findVarsInTextOrder(queryToWrap)
    .filter((column) => !idVars.includes(column))
    .filter(
      (column) =>
        loadingIncreasedCellRequests.some((it) => it.column === column) ||
        erroredCellRequests.some((it) => it.column === column) ||
        data.some((row) => (row.restValues[column] ?? []).length > 0),
    );
}

// NOTE: Query results are structurally shared, so a cell request may come back as an equal object
// that is not the same one. Cells are therefore matched by their value.
function isSameCellRequest(a: CellRequest, b: CellRequest) {
  return (
    a.column === b.column && a.limit === b.limit && JSON.stringify(a.key) === JSON.stringify(b.key)
  );
}

function getColumns(
  idCols: string[],
  restCols: string[],
  cellRequests: CellRequest[],
  increaseLimit: (cellRequest: CellRequest) => void,
  loadingCellRequests: CellRequest[],
  erroredCellRequests: CellRequest[],
  retryCell: (cellRequest: CellRequest) => void,
  renderHeader?: (colName: string) => React.ReactNode,
) {
  const idColumns: ColumnDef<Row>[] = idCols.map((idCol) => ({
    id: idCol,
    accessorFn: (row) => row.idValues[idCol],
    ...(renderHeader && { header: () => renderHeader(idCol) }),
    cell: ({ getValue }) => {
      return <KeyDisplay value={getValue<Row["idValues"][string]>()} />;
    },
  }));

  const valueColumns: ColumnDef<Row>[] = restCols.map((restCol) => ({
    id: restCol,
    accessorFn: (row) => row,
    ...(renderHeader && { header: () => renderHeader(restCol) }),
    cell: ({ getValue }) => {
      const row = getValue<Row>();
      const val = row.restValues[restCol] ?? [];

      // TODO: cleaner equality check
      function isSameCell(it: CellRequest) {
        return it.column === restCol && JSON.stringify(it.key) === JSON.stringify(row.idValues);
      }

      const maybeCellRequest = cellRequests.find((it) => isSameCell(it));
      const suggestIncreasingLimit = maybeCellRequest && maybeCellRequest.limit === val.length;
      const isPending =
        !!maybeCellRequest &&
        loadingCellRequests.some((it) => isSameCellRequest(it, maybeCellRequest));
      const isError =
        !!maybeCellRequest &&
        erroredCellRequests.some((it) => isSameCellRequest(it, maybeCellRequest));

      return (
        <ValueCell
          value={{
            data: val,
            isPending,
            isError,
          }}
          onIncreaseLimit={
            maybeCellRequest && suggestIncreasingLimit
              ? () => increaseLimit(maybeCellRequest)
              : undefined
          }
          onRetry={maybeCellRequest && isError ? () => retryCell(maybeCellRequest) : undefined}
        />
      );
    },
  }));

  return [...idColumns, ...valueColumns];
}

// NOTE: Takes the place of the value columns, so that the spinner has a width and a header slot
const restValuesPlaceholderColumn: ColumnDef<Row> = {
  id: restValuesPlaceholderId,
  header: () => null,
  cell: () => null,
};

/**
 * Pagination to run the current query with. When `baseQuery` or `idVars` change, the table goes back
 * to the first page before the new query runs, since the page of the old result may not exist in the
 * new one. The pagination state is reset as well, so the first page stays selected afterwards.
 *
 * Other props, such as `queryCallback`, do not reset the page.
 */
export function usePaginationForQuery({
  baseQuery,
  idVars,
  pagination,
  setPagination,
}: {
  baseQuery: string;
  idVars: string[];
  pagination: PaginationState;
  setPagination: OnChangeFn<PaginationState>;
}): PaginationState {
  const queryKey = JSON.stringify({ baseQuery, idVars });
  const [appliedQueryKey, setAppliedQueryKey] = useState(queryKey);
  const isQueryChanged = appliedQueryKey !== queryKey;

  useEffect(() => {
    if (!isQueryChanged) return;

    // NOTE: The reset has to update the parent's pagination state, which can't be done during
    // render, so this stays an effect.
    // oxlint-disable-next-line react/set-state-in-effect
    setAppliedQueryKey(queryKey);
    if (pagination.pageIndex !== 0) {
      setPagination({ ...pagination, pageIndex: 0 });
    }
  }, [isQueryChanged, queryKey, pagination, setPagination]);

  return isQueryChanged ? { ...pagination, pageIndex: 0 } : pagination;
}

export function useTable({
  idVars,
  pagination,
  renderHeader,
  setPagination,
  queryCallback,
  queryToWrap,
}: {
  idVars: Props["idVars"];
  pagination: PaginationState;
  setPagination: OnChangeFn<PaginationState>;
  renderHeader: Props["renderHeader"];
  queryCallback: QueryCallback;
  queryToWrap: string;
}) {
  const keyValuesQuery = useKeyValues({
    pageSize: pagination.pageSize,
    pageIndex: pagination.pageIndex,
    idVars,
    queryCallback,
    queryToWrap,
  });

  // NOTE: The extra key is only used to know whether there is a next page, so it gets no cells
  const lookaheadKeys = keyValuesQuery.data ?? [];
  const keys = lookaheadKeys.slice(0, pagination.pageSize);
  const hasNextPage = lookaheadKeys.length === lookaheadKeyLimit(pagination);

  const [cellRequests, setCellRequests] = useState<CellRequest[]>([]);
  // NOTE: Identifies the query, id vars and pagination the cell requests were made for
  const cellRequestsSource = JSON.stringify({ queryToWrap, idVars, pagination });
  const [madeCellRequestsSource, setMadeCellRequestsSource] = useState<string | null>(null);
  const cellRequestsReady = madeCellRequestsSource === cellRequestsSource;
  // NOTE: Cell requests made by increasing a limit, so their spinner is shown in the cell itself
  const [increasedCellRequests, setIncreasedCellRequests] = useState<CellRequest[]>([]);

  // NOTE: Change cell requests whenever the query or pagination changes
  useEffect(() => {
    const limit = 5; // FIXME: fix initial limit

    if (!keyValuesQuery.data) return;
    if (madeCellRequestsSource === cellRequestsSource) return;

    setCellRequests(
      initialCellRequests({
        idVars,
        keys: keyValuesQuery.data.slice(0, pagination.pageSize),
        queryToWrap,
        limit,
      }),
    );
    setIncreasedCellRequests([]);
    setMadeCellRequestsSource(cellRequestsSource);
  }, [
    cellRequestsSource,
    madeCellRequestsSource,
    keyValuesQuery.data,
    idVars,
    pagination.pageSize,
    queryToWrap,
  ]);

  const cellsQuery = useCells({
    baseQuery: queryToWrap,
    idVars,
    queryCallback,
    // NOTE: Requests made for an earlier query or page are not sent until the effect above replaces them
    cellRequests: cellRequestsReady ? cellRequests : [],
  });
  const erroredCellRequests = cellsQuery.erroredCellRequests;

  function increaseLimit(cellRequest: CellRequest) {
    const newCellRequest = {
      ...cellRequest,
      limit: cellRequest.limit * 2,
    } satisfies CellRequest;
    setCellRequests([...cellRequests.filter((it) => it !== cellRequest), newCellRequest]);
    setIncreasedCellRequests((prev) => [...prev, newCellRequest]);
  }

  // NOTE: Cell requests are only set in an effect, so right after keys arrive they are not ready yet
  const loadingIncreasedCellRequests = cellsQuery.pendingCellRequests.filter((it) =>
    increasedCellRequests.includes(it),
  );
  // NOTE: Only the initial load of the rest values uses the placeholder column
  const restValuesLoading =
    keyValuesQuery.isSuccess &&
    (!cellRequestsReady ||
      cellsQuery.pendingCellRequests.length > loadingIncreasedCellRequests.length);

  // NOTE: While the initial rest values are loading, nothing is shown from them, so the cells
  // appear all at once when every request is finalized instead of as they arrive
  const cellRows = restValuesLoading ? [] : cellsToMulticardinalTable(cellsQuery.data, keys);

  // NOTE: Every key is shown, even when its rest values have not arrived yet
  const data: Row[] = keys.map(
    (idValues) =>
      cellRows.find((row) => valueEqual(row.idValues, idValues)) ?? { idValues, restValues: {} },
  );

  const restCols = restValuesLoading
    ? []
    : getRestColumns({
        queryToWrap,
        idVars,
        data,
        loadingIncreasedCellRequests,
        erroredCellRequests,
      });
  const columns = keyValuesQuery.data
    ? [
        ...getColumns(
          idVars,
          restCols,
          cellRequests,
          increaseLimit,
          [...loadingIncreasedCellRequests, ...cellsQuery.retryingCellRequests],
          erroredCellRequests,
          cellsQuery.retryCell,
          renderHeader,
        ),
        ...(restValuesLoading ? [restValuesPlaceholderColumn] : []),
      ]
    : [];

  // NOTE: TanStack Table isn't React Compiler compatible; nothing to fix on our side.
  // oxlint-disable-next-line react/incompatible-library
  const table = useReactTable<Row>({
    data,
    columns,
    getCoreRowModel: getCoreRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    onPaginationChange: setPagination,
    // FIXME
    rowCount: -1,
    manualPagination: true,
    state: {
      pagination,
    },
    defaultColumn,
    enableColumnResizing: true,
    columnResizeMode: "onChange",
  });

  return {
    table,
    hasNextPage,
    hasErroredCells: erroredCellRequests.length > 0,
    retryErroredCells: cellsQuery.retryErroredCells,
  };
}
