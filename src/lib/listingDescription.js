const sentenceEnding = /[.!?…]+["'”’»)\]}]*(?=\s|$)|[。！？]+[」』”’）]*/gu;
const abbreviation = /\b(?:mr|mrs|ms|dr|prof|sr|jr|e\.g|i\.e|[a-z])$/i;

export function listingDescriptionError(value, requireTwoSentences = true) {
  const description = String(value ?? "").trim();
  if (!requireTwoSentences) {
    return description ? "" : "Describe the goods or services offered.";
  }

  let count = 0;
  let start = 0;
  for (const ending of description.matchAll(sentenceEnding)) {
    const sentence = description.slice(start, ending.index);
    const next = ending.index + ending[0].length;
    if (ending[0] === "." && next < description.length && abbreviation.test(sentence)) continue;
    if (/\p{L}/u.test(sentence) && ++count === 2) return "";
    start = next;
  }
  return "Write at least two complete sentences.";
}
