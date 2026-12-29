import { DICTIONARY_PACKED } from "./dictionary-data";

let cachedSet: Set<string> | null = null;

export function getWordSet(): Set<string> {
  if (cachedSet) return cachedSet;
  const set = new Set<string>();
  const raw = DICTIONARY_PACKED;
  let prev = "";
  let i = 0;
  const len = raw.length;
  while (i < len) {
    const shared = raw.charCodeAt(i) - 48; // '0'..'9'
    i++;
    let end = i;
    while (end < len && raw.charCodeAt(end) >= 97) {
      end++;
    }
    const word = prev.slice(0, shared) + raw.slice(i, end);
    set.add(word.toUpperCase());
    prev = word;
    i = end;
  }
  cachedSet = set;
  return set;
}

export function isValidWord(word: string): boolean {
  const normalized = word.trim().toUpperCase();
  if (normalized.length < 2 || normalized.length > 15) return false;
  return getWordSet().has(normalized);
}
