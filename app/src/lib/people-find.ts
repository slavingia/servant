// People, A to Z, and the ones a few typed letters find: every word typed starts a word of the name.
const words = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase().split(/[\s,.'’-]+/).filter(Boolean);

export function findPeople<T extends { id: string; name: string }>(people: readonly T[], search = ""): T[] {
  const typed = words(search);
  return people.filter(person => { const name = words(person.name); return typed.every(word => name.some(part => part.startsWith(word))); })
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true }) || a.id.localeCompare(b.id));
}
