// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * The top-level fields a Story Map product document may hold: `spertStoryMapProjectFields()` in spert-landing-page's
 * `firestore.rules` (lines 466-474 at 8db297f, v2.16.1), which both `allow create` and `allow update` check with
 * `keys().hasOnly(...)`. The rules live in another repository and are deployed from there, so this is a COPY: a field
 * added there must be added here before the move (`upload.ts`) can send it, and the test that compares this list with
 * the account tests' transcription of the rules (`fakes/storyMapRules.ts`) must be updated with it.
 *
 * The move (BUILD-SPEC §6.1) refuses an item that still holds any other field after the strip and the field rule,
 * rather than send a create the rules would refuse.
 */
export const STORYMAP_PROJECT_FIELDS: readonly string[] = [
  'name', 'description', 'createdAt', 'updatedAt', 'schemaVersion',
  'sizeMapping', 'releases', 'sprints', 'sprintCadenceWeeks',
  'themes', 'releaseCardOrder', 'sizingCardOrder', 'cardColorLabels',
  '_originRef', '_changeLog',
  'owner', 'members',
];

const ALLOWED = new Set(STORYMAP_PROJECT_FIELDS);

/** The names in `doc` the rules would refuse at create. */
export function fieldsOutsideAllowlist(doc: object): string[] {
  return Object.keys(doc).filter(k => !ALLOWED.has(k));
}
