// node scripts/api-tests.mjs "A to K"
//
// The API's tests take the best part of half an hour, one after another on one database, so GitHub runs them in halves, each on a machine of
// its own with a database of its own (.github/workflows/rebuild.yml). Which half a test's in goes by the first letter of its class's name, so
// every one there is, and every one there'll be, is in just one of them: the second half is whatever isn't in the first. This prints what
// `dotnet test --filter` wants for a half; scripts/version-before.mjs tries the version before in the same two.
import { pathToFileURL } from 'node:url';

const FIRST = [...'ABCDEFGHIJK'];

/** Each half by its name, as GitHub's checks are called. */
export const HALVES = {
  'A to K': FIRST.map((l) => `FullyQualifiedName~Tyrebiter.Api.Tests.${l}`).join('|'),
  'L to Z': FIRST.map((l) => `FullyQualifiedName!~Tyrebiter.Api.Tests.${l}`).join('&'),
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const filter = HALVES[process.argv[2]];
  if (filter) console.log(filter);
  else { console.error(`Which half? ${Object.keys(HALVES).join(' or ')}.`); process.exitCode = 2; }
}
