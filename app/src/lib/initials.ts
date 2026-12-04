// The letters drawn in an avatar and in a server's mark.
//
// A word's letter is its first letter or digit, whole: "🦊 Fox" is F, "👩🏽‍💻 Priya" is P, and a letter keeps the
// marks stacked on it. Taking the first character of the text cut an emoji in half and drew "�P". A name with no
// letter in it at all (only emoji or punctuation) shows its first character, whole.
const LETTER = /[\p{L}\p{N}]\p{M}*/u;

export function initials(name: string, count = 2): string {
  const letters = name.split(/\s+/).map(word => LETTER.exec(word)?.[0]).filter((letter): letter is string => !!letter);
  if (letters.length) return letters.slice(0, count).map(letter => letter.toUpperCase()).join("");
  return Array.from(name.trim())[0] ?? "";
}
