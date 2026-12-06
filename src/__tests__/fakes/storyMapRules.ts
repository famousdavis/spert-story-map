// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * The Firestore rules Story Map's account tests depend on, as pure decisions (ACCT26, v0.62.0). Transcribed from
 * spert-landing-page `firestore.rules` at 8db297f (v2.16.1): `match /spertstorymap_projects` (lines 466-528),
 * `match /spertstorymap_profiles` (529), `match /spertstorymap_settings` (534) and `match /users` (1348). The rules
 * live in another repository and are deployed from there, so this is a copy: if they change, change it here and
 * re-run `rulesFirestore.test.ts`, the control that holds each rule refusing and its legal form passing.
 *
 * Any other path is NOT modelled and is allowed (Connect AI's session documents, the suite profile mirror, ...).
 */
import { isDeepStrictEqual } from 'node:util';

type Doc = Record<string, unknown>;

/** `spertStoryMapProjectFields()` (rules line 466). */
export const STORYMAP_PROJECT_FIELDS: ReadonlySet<string> = new Set([
  'name', 'description', 'createdAt', 'updatedAt', 'schemaVersion',
  'sizeMapping', 'releases', 'sprints', 'sprintCadenceWeeks',
  'themes', 'releaseCardOrder', 'sizingCardOrder', 'cardColorLabels',
  '_originRef', '_changeLog',
  'owner', 'members',
]);

/** The `users/{uid}` write allowlist (rules line 1352). */
export const USERS_FIELDS: ReadonlySet<string> = new Set(['acceptedAt', 'tosVersion', 'privacyPolicyVersion', 'appId', 'authProvider']);

export const PROJECTS = 'spertstorymap_projects';
export const SETTINGS = 'spertstorymap_settings';
export const PROFILES = 'spertstorymap_profiles';
export const USERS = 'users';

const isMap = (v: unknown): v is Doc => typeof v === 'object' && v !== null && !Array.isArray(v);
const has = (o: Doc, k: string) => Object.prototype.hasOwnProperty.call(o, k);

/** `diff().affectedKeys()`: keys added, removed, or whose value changed. */
export function affectedKeys(before: Doc, after: Doc): Set<string> {
  const out = new Set<string>();
  for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (has(before, k) !== has(after, k) || !isDeepStrictEqual(before[k], after[k])) out.add(k);
  }
  return out;
}

function roleOf(data: Doc | null, uid: string): unknown {
  const m = data?.members;
  return isMap(m) && has(m, uid) ? m[uid] : undefined;
}

function projectCreate(uid: string, after: Doc): boolean {
  const m = after.members;
  return after.owner === uid
    && isMap(m) && m[uid] === 'owner' && Object.keys(m).length === 1
    && Object.keys(after).every(k => STORYMAP_PROJECT_FIELDS.has(k));
}

/** The owner/editor update rule (lines 495-508). */
function projectUpdate(uid: string, before: Doc, after: Doc): boolean {
  const role = roleOf(before, uid);
  if (role !== 'owner' && role !== 'editor') return false;
  const aff = affectedKeys(before, after);
  if ((aff.has('owner') || aff.has('members')) && role !== 'owner') return false;
  // `get('members', {}).diff(...)`: a members value that is not a map makes the rule error, which denies.
  const bm = has(before, 'members') ? before.members : {};
  const am = has(after, 'members') ? after.members : {};
  if (!isMap(bm) || !isMap(am)) return false;
  if (Object.keys(am).some(k => !has(bm, k))) return false; // no added member, from a client
  if (aff.has('owner')) return false; // owner never moves
  return [...aff].every(k => STORYMAP_PROJECT_FIELDS.has(k));
}

/** The Leave rule (lines 521-526): a non-owner member deletes only their own entry, and changes nothing else. */
function projectLeave(uid: string, before: Doc, after: Doc): boolean {
  const bm = before.members;
  if (!isMap(bm) || !has(bm, uid) || bm[uid] === 'owner') return false;
  const aff = affectedKeys(before, after);
  if (aff.size !== 1 || !aff.has('members')) return false;
  const am = after.members;
  if (!isMap(am)) return false;
  const maff = affectedKeys(bm, am);
  return maff.size === 1 && maff.has(uid) && !has(am, uid);
}

/** A write to a project document. `before` null: a create; `after` null: a delete. */
export function projectWriteAllowed(uid: string | null, before: Doc | null, after: Doc | null): boolean {
  if (!uid) return false;
  if (before === null) return after !== null && projectCreate(uid, after);
  if (after === null) return roleOf(before, uid) === 'owner';
  return projectUpdate(uid, before, after) || projectLeave(uid, before, after);
}

/** `allow get` (line 478): the reader is a member. A missing document has no members, so its get is refused. */
export function projectReadAllowed(uid: string | null, data: Doc | null): boolean {
  return !!uid && data !== null && isMap(data.members) && has(data.members, uid);
}

/** The collection and document id of a path `col/id` (deeper paths: the first two segments). */
export function splitPath(path: string): { col: string; id: string; depth: number } {
  const segs = path.split('/');
  return { col: segs[0] ?? '', id: segs[1] ?? '', depth: segs.length };
}

/** Whether `uid` may write `after` over `before` at `path` (null `after`: a delete). Unmodelled paths: allowed. */
export function writeAllowed(uid: string | null, path: string, before: Doc | null, after: Doc | null): boolean {
  const { col, id, depth } = splitPath(path);
  if (depth !== 2) return true;
  switch (col) {
    case PROJECTS: return projectWriteAllowed(uid, before, after);
    case SETTINGS: return !!uid && uid === id;
    // The profile rule also requires the token's email to match the document's; not modelled.
    case PROFILES: return !!uid && uid === id;
    // A delete has no request.resource, so `keys()` errors and the write is denied.
    case USERS: return !!uid && uid === id && after !== null && Object.keys(after).every(k => USERS_FIELDS.has(k));
    default: return true;
  }
}

/** Whether `uid` may get the document at `path` (`data` null: it does not exist). Unmodelled paths: allowed. */
export function readAllowed(uid: string | null, path: string, data: Doc | null): boolean {
  const { col, id, depth } = splitPath(path);
  if (depth !== 2) return true;
  switch (col) {
    case PROJECTS: return projectReadAllowed(uid, data);
    case SETTINGS:
    case USERS: return !!uid && uid === id;
    case PROFILES: return !!uid;
    default: return true;
  }
}

/** The list rule (line 477) for the members query: only a query on the reader's own membership passes. */
export function listAllowed(uid: string | null, col: string, field: string | undefined): boolean {
  if (col !== PROJECTS) return col !== PROFILES; // profiles: `allow list: if false`
  return !!uid && field === `members.${uid}`;
}
