import { useEffect, useMemo, useRef, useState } from "react";
import { normalizeListingSearchValue } from "../lib/listingSearch";
import { Input } from "./ui/FormField";

const normalizeSearch = (value) =>
  normalizeListingSearchValue(value).replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export default function ListingSearchPicker({
  id, value, selectedLabel = value, options, onChange, placeholder, listId = `${id}-options`, listLabel, noResults, ...inputProps
}) {
  const [query, setQuery] = useState(null);
  const [activeIndex, setActiveIndex] = useState(-1);
  const optionList = useRef(null);
  const isOpen = query !== null;
  const searchableOptions = useMemo(() => options.map((option) => {
    const exactTerms = [option.label, ...(option.searchAliases || [])].map(normalizeSearch);
    return { ...option, exactTerms, searchText: [...exactTerms, normalizeSearch(option.description)].join(" ") };
  }), [options]);
  const search = normalizeSearch(query);
  const terms = search.split(" ").filter(Boolean);
  const exactMatches = search ? searchableOptions.filter(({ exactTerms }) => exactTerms.includes(search)) : [];
  const matches = search ? [
    ...exactMatches,
    ...searchableOptions.filter(({ exactTerms, searchText }) =>
      !exactTerms.includes(search) && terms.every((term) => searchText.includes(term))),
  ] : searchableOptions;
  const activeOption = isOpen ? matches[activeIndex] : null;
  const activeId = activeOption ? `${listId}-${encodeURIComponent(activeOption.value)}` : undefined;

  useEffect(() => {
    const list = optionList.current;
    const option = activeId && document.getElementById(activeId);
    if (!list || !option) return;
    const listBounds = list.getBoundingClientRect();
    const optionBounds = option.getBoundingClientRect();
    if (optionBounds.top < listBounds.top) {
      list.scrollTop -= listBounds.top - optionBounds.top;
    } else if (optionBounds.bottom > listBounds.bottom) {
      list.scrollTop += optionBounds.bottom - listBounds.bottom;
    }
  }, [activeId]);

  const openOptions = () => setQuery((current) => current ?? "");
  const closeOptions = () => {
    setQuery(null);
    setActiveIndex(-1);
  };
  const choose = (option) => {
    onChange(option.value);
    closeOptions();
  };

  const handleKeyDown = (event) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      openOptions();
      if (!matches.length) return;
      const direction = event.key === "ArrowDown" ? 1 : -1;
      setActiveIndex((current) => current < 0
        ? (direction === 1 ? 0 : matches.length - 1)
        : (current + direction + matches.length) % matches.length);
    } else if (isOpen && event.key === "Enter") {
      event.preventDefault();
      const unambiguousMatches = exactMatches.length ? exactMatches : matches;
      const choice = activeOption || (unambiguousMatches.length === 1 ? unambiguousMatches[0] : null);
      if (choice) choose(choice);
    } else if (isOpen && event.key === "Escape") {
      event.preventDefault();
      closeOptions();
    }
  };

  return (
    <div className="relative">
      <div className="relative">
        <i className="ri-search-line pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-primary-700" aria-hidden="true" />
        <Input
          {...inputProps}
          id={id}
          className="!pl-10 !pr-9"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={isOpen}
          aria-controls={isOpen ? listId : undefined}
          aria-activedescendant={activeId}
          autoComplete="off"
          placeholder={placeholder}
          value={query ?? selectedLabel}
          onFocus={openOptions}
          onClick={openOptions}
          onBlur={closeOptions}
          onChange={(event) => {
            setQuery(event.target.value);
            setActiveIndex(-1);
            if (optionList.current) optionList.current.scrollTop = 0;
          }}
          onKeyDown={handleKeyDown}
        />
        <i className={`ri-arrow-down-s-line pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-foreground-600 ${isOpen ? "rotate-180" : ""}`} aria-hidden="true" />
      </div>
      {isOpen && (
        <div className="z-30 mt-1.5 w-full overflow-hidden rounded-xl border border-background-300 bg-white shadow-lg sm:absolute">
          <ul
            id={listId}
            ref={optionList}
            role="listbox"
            aria-label={listLabel}
            className="max-h-60 overflow-y-auto overscroll-contain py-1"
            hidden={!matches.length}
          >
            {matches.map((option) => (
              <li
                key={option.value}
                id={`${listId}-${encodeURIComponent(option.value)}`}
                role="option"
                aria-selected={option.value === value}
                className={`flex min-h-11 cursor-pointer items-center justify-between gap-2 px-3.5 py-2 text-sm hover:bg-primary-50 ${option === activeOption ? "bg-primary-50" : ""}`}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => choose(option)}
              >
                <span className="min-w-0 break-words">
                  <span className="block font-medium text-foreground-950">{option.label}</span>
                  {option.description && <span className="block text-xs text-foreground-600">{option.description}</span>}
                </span>
                {option.value === value && <i className="ri-check-line shrink-0 text-primary-800" aria-hidden="true" />}
              </li>
            ))}
          </ul>
          {!matches.length && <p role="status" className="px-3.5 py-3 text-sm text-foreground-600">{noResults}</p>}
        </div>
      )}
    </div>
  );
}
