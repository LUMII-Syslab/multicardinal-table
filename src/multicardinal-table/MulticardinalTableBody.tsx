import { Spinner } from "@/components/ui/spinner";
import { Button } from "@/components/ui/button";
import { flexRender, type Table as TableData } from "@tanstack/react-table";
import { TableBody, TableCell, TableRow } from "@/components/ui/table";
import { restValuesPlaceholderId, type Props, type Row } from "./shared";
import { useKeyValues } from "./hooks";
import { cn } from "@/lib/utils";

function SingletonCell({
  className,
  columnCount,
  ...props
}: React.ComponentProps<typeof TableCell> & { columnCount: number }) {
  return (
    <TableRow>
      <TableCell
        colSpan={columnCount}
        className={cn("flex justify-center items-center p-4", className)}
        {...props}
      />
    </TableRow>
  );
}

export function MulticardinalTableBody({
  table,
  baseQuery,
  idVars,
  queryCallback,
  pagination,
}: {
  table: TableData<Row>;
  pagination: NonNullable<Props["pagination"]>;
} & Pick<Props, "baseQuery" | "idVars" | "queryCallback" | "rawRowLimit">) {
  const columns = table.getAllColumns();

  // NOTE: keyValuesQuery is a subset of rowsQuery -- if you have rows, you will have keys
  const keyValuesQuery = useKeyValues({
    queryCallback,
    pageSize: pagination.pageSize,
    pageIndex: pagination.pageIndex,
    idVars,
    queryToWrap: baseQuery,
  });

  return (
    <TableBody>
      {keyValuesQuery.isLoading && (
        <SingletonCell columnCount={columns.length}>
          <Spinner role="status" />
        </SingletonCell>
      )}
      {keyValuesQuery.isError && (
        <SingletonCell columnCount={columns.length} className="flex flex-col gap-1">
          <p>Unexpected error while getting rows</p>
          <Button className="cursor-pointer" onClick={() => keyValuesQuery.refetch()}>
            Retry
          </Button>
        </SingletonCell>
      )}
      {keyValuesQuery.isSuccess &&
        (table.getRowModel().rows?.length ? (
          <>
            {table.getRowModel().rows.map((row, i) => (
              <TableRow
                className="group"
                key={row.id}
                data-state={row.getIsSelected() && "selected"}
              >
                {row.getVisibleCells().map((cell) => {
                  if (cell.column.id === restValuesPlaceholderId) {
                    // NOTE: One spinner spans all rows where the values will arrive
                    if (i !== 0) return null;

                    return (
                      <TableCell
                        className="align-middle"
                        key={cell.id}
                        rowSpan={table.getRowModel().rows.length}
                        style={{
                          width: cell.column.getSize(),
                        }}
                      >
                        <div className="flex justify-center items-center p-4">
                          <Spinner role="status" />
                        </div>
                      </TableCell>
                    );
                  }

                  return (
                    <TableCell
                      className={cn(
                        idVars.includes(cell.column.id) && "bg-gray-100 group-hover:bg-gray-200",
                      )}
                      key={cell.id}
                      style={{
                        width: cell.column.getSize(),
                      }}
                    >
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </TableCell>
                  );
                })}
              </TableRow>
            ))}
          </>
        ) : (
          <SingletonCell columnCount={columns.length}>No results.</SingletonCell>
        ))}
    </TableBody>
  );
}
