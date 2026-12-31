import type { FieldReferenceTable, InputValues } from "@/lib/types";

type CalculatorPlayReferenceProps = {
  table: FieldReferenceTable;
  currentPlay?: InputValues[string];
  customValues?: Record<string, string | number | null>;
};

function cellValue(row: Record<string, string>, key: string | undefined) {
  return key ? row[key] ?? "" : "";
}

function customCellValue(values: Record<string, string | number | null>, key: string) {
  const value = values[key];
  return value == null || (typeof value === "string" && value.trim() === "") ? "Not set" : String(value);
}

export function CalculatorPlayReference({ table, currentPlay, customValues }: CalculatorPlayReferenceProps) {
  const playIdColumn = table.columns.find((column) => column.key === "playId") ?? table.columns[0];
  const playTypeColumn = table.columns.find((column) => column.key === "playType") ??
    table.columns.find((column) => column !== playIdColumn);
  const metricColumns = table.columns.filter((column) => column !== playIdColumn && column !== playTypeColumn);
  const selectedPlay = currentPlay == null ? undefined : String(currentPlay);

  return (
    <div className="calculator-play-reference">
      {table.description && <p className="small calculator-play-reference__description">{table.description}</p>}
      <ol className="calculator-play-reference__list" aria-label={table.title}>
        {table.rows.map((row, index) => {
          const playId = cellValue(row, playIdColumn?.key);
          const isSelected = selectedPlay !== undefined && playId === selectedPlay;
          const customValueMap = playId === "G" ? customValues : undefined;
          return (
            <li
              className="calculator-play-reference__item"
              key={`${playId || "play"}-${index}`}
              aria-current={isSelected ? "true" : undefined}
            >
              <div className="calculator-play-reference__header">
                <dl className="calculator-play-reference__identity">
                  {playIdColumn && (
                    <div className="calculator-play-reference__identity-item calculator-play-reference__identity-item--id">
                      <dt>{playIdColumn.label}</dt>
                      <dd>{playId}</dd>
                    </div>
                  )}
                  {playTypeColumn && (
                    <div className="calculator-play-reference__identity-item calculator-play-reference__identity-item--type">
                      <dt>{playTypeColumn.label}</dt>
                      <dd>{cellValue(row, playTypeColumn.key)}</dd>
                    </div>
                  )}
                </dl>
                {isSelected && <span className="calculator-play-reference__selected">Selected</span>}
              </div>
              {customValueMap && <p className="calculator-play-reference__custom-note">Your custom inputs</p>}
              {metricColumns.length > 0 && (
                <dl className="calculator-play-reference__metrics">
                  {metricColumns.map((column) => (
                    <div className="calculator-play-reference__metric" key={column.key}>
                      <dt>{column.label}</dt>
                      <dd>{customValueMap ? customCellValue(customValueMap, column.key) : cellValue(row, column.key)}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

export default CalculatorPlayReference;
