import { allIndustries, findIndustry } from "../data/industries";
import ListingSearchPicker from "./ListingSearchPicker";

const industryOptions = allIndustries.map(({ slug, label, categoryLabel, categorySlug, searchAliases = [] }) => ({
  value: slug,
  label,
  description: categoryLabel,
  searchAliases: [slug, categorySlug, ...searchAliases],
}));

export default function ListingIndustryPicker({ id, value, ...inputProps }) {
  return (
    <ListingSearchPicker
      {...inputProps}
      id={id}
      value={value}
      selectedLabel={findIndustry(value)?.label || ""}
      options={industryOptions}
      placeholder="Search industries"
      listId={`${id}-industries`}
      listLabel="Industries"
      noResults="No industries found. Try another search."
    />
  );
}
