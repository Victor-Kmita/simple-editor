import { google } from 'googleapis';

const MAX_RESULTS = 8;

function toEntry(person) {
  const email = person?.emailAddresses?.[0]?.value;
  if (!email) return null;
  const name = person?.names?.[0]?.displayName || email;
  return { name, email };
}

export async function searchPeople(oauth2Client, query) {
  const people = google.people({ version: 'v1', auth: oauth2Client });

  const [contacts, directory] = await Promise.allSettled([
    people.people.searchContacts({
      query,
      readMask: 'names,emailAddresses',
      pageSize: 5,
    }),
    people.people.searchDirectoryPeople({
      query,
      readMask: 'names,emailAddresses',
      sources: ['DIRECTORY_SOURCE_TYPE_DOMAIN_PROFILE'],
      pageSize: 5,
    }),
  ]);

  const persons = [];
  if (contacts.status === 'fulfilled') {
    for (const result of contacts.value.data.results || []) {
      persons.push(result.person);
    }
  }
  if (directory.status === 'fulfilled') {
    persons.push(...(directory.value.data.people || []));
  }

  const seen = new Set();
  const entries = [];
  for (const person of persons) {
    const entry = toEntry(person);
    if (!entry) continue;
    const key = entry.email.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    entries.push(entry);
    if (entries.length >= MAX_RESULTS) break;
  }
  return entries;
}
