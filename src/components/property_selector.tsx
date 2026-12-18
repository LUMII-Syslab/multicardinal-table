import { useState, type ReactNode } from "react";
import {
  Combobox,
  ComboboxContent,
  ComboboxList,
  ComboboxItem,
  ComboboxInput,
  ComboboxEmpty,
  ComboboxStatus,
} from "./ui/combobox";
import { useControllableState } from "@radix-ui/react-use-controllable-state";
import { type UseQueryResult } from "@tanstack/react-query";
import { Spinner } from "./ui/spinner";
import {
  DestroyItemButton,
  MultiItemAddButton,
  MultiItemRow,
  MultiItemSelectorBase,
  MultiItemSelectorList,
} from "./MultiItemList";

export function SingleStringCombobox({
  value,
  onValueChange,
  suggestionsQueryResult,
  placeholder,
  hiddenValueList,
  ariaLabel,
  startAddon,
}: {
  value: string;
  onValueChange: (newValue: string) => void;
  suggestionsQueryResult: UseQueryResult<{ label: string; value: string }[], Error>;
  /** Which values should not be displayed in suggestions. */
  hiddenValueList?: string[];
  placeholder?: string;
  /** Accessible name of the input. */
  ariaLabel?: string;
  /** Content shown at the start of the input, e.g. an `InputGroupAddon` with an icon. */
  startAddon?: ReactNode;
}) {
  const suggestions = suggestionsQueryResult.data?.filter(
    ({ value }) => !hiddenValueList || !hiddenValueList.includes(value),
  );
  const isSuggestionsLoading = suggestionsQueryResult.isLoading;

  const valueToLabel = (targetValue: string) =>
    suggestions?.find((item) => item.value === targetValue)?.label ?? targetValue;

  // NOTE: It's important to set the initial value correctly because it could hold stale data.
  const [inputValue, setInputValue] = useState(valueToLabel(value));
  const shouldSuggestCustom =
    inputValue && (!suggestions || !suggestions.find((item) => item.value === inputValue));

  const currentLabel = valueToLabel(value);

  // NOTE: When value or suggestions are changed the label must be forcefully updated
  const [prevLabel, setPrevLabel] = useState(currentLabel);
  if (prevLabel !== currentLabel) {
    setPrevLabel(currentLabel);
    setInputValue(currentLabel);
  }

  return (
    <Combobox
      inputValue={inputValue}
      onInputValueChange={setInputValue}
      value={value}
      onValueChange={(newValue) => onValueChange(newValue || "")}
      items={[
        ...(shouldSuggestCustom
          ? [
              {
                label: inputValue,
                value: inputValue,
                isCustom: true,
              },
            ]
          : []),
        ...(suggestions ?? []),
      ]}
      itemToStringLabel={valueToLabel}
    >
      <ComboboxInput className="grow" placeholder={placeholder} aria-label={ariaLabel}>
        {startAddon}
      </ComboboxInput>
      <ComboboxContent>
        <ComboboxStatus>
          {isSuggestionsLoading && (
            <div className="flex gap-2 p-2 items-center text-gray-500">
              <Spinner />
              Loading
            </div>
          )}
        </ComboboxStatus>
        <ComboboxEmpty>{!suggestionsQueryResult.isPending && "Nothing found"}</ComboboxEmpty>
        <ComboboxList>
          {(item, i) => (
            <ComboboxItem key={`${i}-${item}`} value={item.value}>
              {item.isCustom ? `Use "${item.label}"` : item.label}
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}

/**
 * String array input which is ideal for collecting properties.
 */
export function PropertySelector({
  suggestionsQueryResult,
  value: controlledValue,
  defaultValue,
  onValueChange,
  addButtonContent = "+",
}: {
  suggestionsQueryResult: UseQueryResult<{ label: string; value: string }[], Error>;
  value?: string[];
  defaultValue?: string[];
  onValueChange?: (newValue: string[]) => void;
  addButtonContent?: string;
}) {
  const [selectedProperties, setSelectedProperties] = useControllableState<string[]>({
    prop: controlledValue,
    defaultProp: defaultValue ?? [],
    onChange: onValueChange,
  });

  const suggestions = suggestionsQueryResult.data;

  const unselectedSuggestions =
    suggestions?.filter((item) => !selectedProperties.includes(item.value)) ?? [];

  // NOTE: This is used to add the current value to suggestions. If we just pass
  // `unselectedSuggestions`, we lose the currently selected item's label which is undesirable.
  // NOTE: this is wrapped as array so that we can easily spread the result.
  const valueToSuggestion = (targetValue: string) => {
    const maybeRes = suggestions?.find((suggestion) => suggestion.value === targetValue);
    return maybeRes ? [maybeRes] : [];
  };

  const repackageQueryResult = (item: string) => {
    const { data, ...rest } = suggestionsQueryResult;
    return {
      ...rest,
      data: data ? [...valueToSuggestion(item), ...unselectedSuggestions] : undefined,
    } as UseQueryResult<
      {
        label: string;
        value: string;
      }[],
      Error
    >;
  };

  return (
    <MultiItemSelectorBase>
      <MultiItemSelectorList>
        {selectedProperties.map((item, i) => (
          <MultiItemRow key={`${i}-${item}`}>
            <SingleStringCombobox
              value={item}
              onValueChange={(val) =>
                setSelectedProperties([
                  ...selectedProperties.slice(0, i),
                  val,
                  ...selectedProperties.slice(i + 1),
                ])
              }
              suggestionsQueryResult={repackageQueryResult(item)}
            />
            <DestroyItemButton
              onClick={() =>
                setSelectedProperties([
                  ...selectedProperties.slice(0, i),
                  ...selectedProperties.slice(i + 1),
                ])
              }
            />
          </MultiItemRow>
        ))}
      </MultiItemSelectorList>
      <MultiItemAddButton onClick={() => setSelectedProperties((old) => [...old, ""])}>
        {addButtonContent}
      </MultiItemAddButton>
    </MultiItemSelectorBase>
  );
}

// HACK: A lot of duplication with PropertySelector
/**
 * Like SingleStringComboBox but for synchronous suggestions.
 */
export function SyncSingleStringCombobox({
  value,
  onValueChange,
  suggestions: initialSuggestions,
  placeholder,
  hiddenValueList,
}: {
  value: string;
  onValueChange: (newValue: string) => void;
  suggestions: { label: string; value: string }[];
  /** Which values should not be displayed in suggestions. */
  hiddenValueList?: string[];
  placeholder?: string;
}) {
  const suggestions = initialSuggestions.filter(
    ({ value }) => !hiddenValueList || !hiddenValueList.includes(value),
  );

  const valueToLabel = (targetValue: string) =>
    suggestions?.find((item) => item.value === targetValue)?.label ?? targetValue;

  // NOTE: It's important to set the initial value correctly because it could hold stale data.
  const [inputValue, setInputValue] = useState(valueToLabel(value));
  const shouldSuggestCustom =
    inputValue && (!suggestions || !suggestions.find((item) => item.value === inputValue));

  // NOTE: When value is changed the label must be forcefully updated
  const [prevValue, setPrevValue] = useState(value);
  if (prevValue !== value) {
    setPrevValue(value);
    setInputValue(valueToLabel(value));
  }

  return (
    <Combobox
      inputValue={inputValue}
      onInputValueChange={setInputValue}
      value={value}
      onValueChange={(newValue) => onValueChange(newValue || "")}
      items={[
        ...(shouldSuggestCustom
          ? [
              {
                label: inputValue,
                value: inputValue,
                isCustom: true,
              },
            ]
          : []),
        ...(suggestions ?? []),
      ]}
      itemToStringLabel={valueToLabel}
    >
      <ComboboxInput className="grow" placeholder={placeholder}></ComboboxInput>
      <ComboboxContent>
        <ComboboxEmpty>Nothing found</ComboboxEmpty>
        <ComboboxList>
          {(item, i) => (
            <ComboboxItem key={`${i}-${item}`} value={item.value}>
              {item.isCustom ? `Use "${item.label}"` : item.label}
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}

/**
 * Like PropertySelector but for synchronous suggestions.
 */
export function SyncPropertySelector({
  suggestions: initialSuggestions,
  value: controlledValue,
  defaultValue,
  onValueChange,
  addButtonContent = "+",
}: {
  suggestions: { label: string; value: string }[];
  value?: string[];
  defaultValue?: string[];
  onValueChange?: (newValue: string[]) => void;
  addButtonContent?: string;
}) {
  const [selectedProperties, setSelectedProperties] = useControllableState<string[]>({
    prop: controlledValue,
    defaultProp: defaultValue ?? [],
    onChange: onValueChange,
  });

  const unselectedSuggestions =
    initialSuggestions?.filter((item) => !selectedProperties.includes(item.value)) ?? [];

  // NOTE: This is used to add the current value to suggestions. If we just pass
  // `unselectedSuggestions`, we lose the currently selected item's label which is undesirable.
  // NOTE: this is wrapped as array so that we can easily spread the result.
  const valueToSuggestion = (targetValue: string) => {
    const maybeRes = initialSuggestions?.find((suggestion) => suggestion.value === targetValue);
    return maybeRes ? [maybeRes] : [];
  };

  return (
    <MultiItemSelectorBase>
      <MultiItemSelectorList>
        {selectedProperties.map((item, i) => (
          <MultiItemRow key={`${i}-${item}`}>
            <SyncSingleStringCombobox
              value={item}
              onValueChange={(val) =>
                setSelectedProperties([
                  ...selectedProperties.slice(0, i),
                  val,
                  ...selectedProperties.slice(i + 1),
                ])
              }
              suggestions={[...valueToSuggestion(item), ...unselectedSuggestions]}
            />
            <DestroyItemButton
              onClick={() =>
                setSelectedProperties([
                  ...selectedProperties.slice(0, i),
                  ...selectedProperties.slice(i + 1),
                ])
              }
            />
          </MultiItemRow>
        ))}
      </MultiItemSelectorList>
      <MultiItemAddButton onClick={() => setSelectedProperties((old) => [...old, ""])}>
        {addButtonContent}
      </MultiItemAddButton>
    </MultiItemSelectorBase>
  );
}
