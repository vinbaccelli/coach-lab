import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { deletePlayer, listStorageObjects, supabaseDeleteStore, type DeletePlayerDeps } from '@/lib/players/deletePlayer';

// docs/KNOWN_ISSUES.md 158: the profile photo, timeline pictures and meal photos stayed online after "Delete player",
// while the answer said that everything was gone.
const COACH = 'coach-1';
const pub = (path: string) => `https://x.supabase.co/storage/v1/object/public/player-assets/${path}`;

type Row = Record<string, unknown>;
/** A tiny stand-in for the Supabase client: just the calls the store makes. */
function client(tables: Record<string, Row[] | 'missing' | 'broken'>) {
  return {
    from(table: string) {
      const filters: Array<(r: Row) => boolean> = [];
      const answer = () => {
        const t = tables[table] ?? [];
        if (t === 'missing') return { data: null, error: { code: 'PGRST205', message: `Could not find the table '${table}'` } };
        if (t === 'broken') return { data: null, error: { code: '57014', message: 'timeout' } };
        return { data: t.filter((r) => filters.every((f) => f(r))), error: null };
      };
      const q: any = { // eslint-disable-line @typescript-eslint/no-explicit-any
        select: () => q,
        delete: () => q,
        eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), q),
        neq: (c: string, v: unknown) => (filters.push((r) => r[c] !== v), q),
        not: (c: string, _op: string, v: unknown) => (filters.push((r) => r[c] !== v), q),
        maybeSingle: async () => { const a = answer(); return { data: a.data?.[0] ?? null, error: a.error }; },
        then: (ok: (v: unknown) => unknown) => Promise.resolve(answer()).then(ok),
      };
      return q;
    },
  };
}

const TABLES = {
  players: [{ id: 'p1', display_name: 'Ana', photo_url: pub(`${COACH}/p1/profile/a.jpg`) }],
  player_entries: [{ player_id: 'p2', coach_id: COACH, screenshots: [pub(`${COACH}/p1/timeline/used-elsewhere.jpg`)] }],
  player_sessions: [],
  player_timeline_items: [
    { player_id: 'p1', media_url: pub(`${COACH}/p1/timeline/b.jpg`) },
    { player_id: 'p1', media_url: null },
    { player_id: 'p2', media_url: pub(`${COACH}/p2/timeline/other.jpg`) },
  ],
  player_meal_logs: [{ player_id: 'p1', photo_url: pub(`${COACH}/p1/meals/c.jpg`) }],
};

function run(tables: Parameters<typeof client>[0], over: Partial<DeletePlayerDeps> = {}) {
  const removed: string[] = [];
  const deps: DeletePlayerDeps = {
    store: supabaseDeleteStore(client(tables), COACH),
    coachId: COACH,
    hasGoogleAccess: false,
    trashDriveItem: async () => undefined,
    removeStorageObjects: async (p) => void removed.push(...p),
    ...over,
  };
  return { removed, result: deletePlayer({ playerId: 'p1', typedName: 'ana' }, deps) };
}

test('deleting a player removes the profile photo, the timeline pictures and the meal photos', async () => {
  const { removed, result } = run(TABLES);
  const r = await result;
  assert.equal(r.status, 200);
  assert.deepEqual(removed.sort(), [`${COACH}/p1/meals/c.jpg`, `${COACH}/p1/profile/a.jpg`, `${COACH}/p1/timeline/b.jpg`]);
  assert.ok('complete' in r.body && r.body.complete);
});

test('files in the player\'s folder that no row points at any more go too; other folders and pictures still in use stay', async () => {
  const asked: string[] = [];
  const { removed, result } = run(TABLES, {
    listStorageFolder: async (folder) => {
      asked.push(folder);
      return [`${COACH}/p1/profile/old.jpg`, `${COACH}/p1/meals/c.jpg`, `${COACH}/p1/timeline/used-elsewhere.jpg`, `${COACH}/p2/x.jpg`, `${COACH}/p1/../p2/y.jpg`];
    },
  });
  await result;
  assert.deepEqual(asked, [`${COACH}/p1`]);
  assert.deepEqual(removed.sort(), [`${COACH}/p1/meals/c.jpg`, `${COACH}/p1/profile/a.jpg`, `${COACH}/p1/profile/old.jpg`, `${COACH}/p1/timeline/b.jpg`]);
});

test('a folder that cannot be read: the player is still deleted, the known pictures go, and the answer does not claim everything is gone', async () => {
  const { removed, result } = run(TABLES, { listStorageFolder: async () => { throw new Error('storage is down'); } });
  const r = await result;
  assert.equal(r.status, 200);
  assert.equal(removed.length, 3);
  assert.ok('complete' in r.body && !r.body.complete && /storage is down/.test(r.body.message));
});

test('a database without the timeline or meal tables still deletes; a read that fails stops before anything is deleted', async () => {
  const older = run({ ...TABLES, player_timeline_items: 'missing', player_meal_logs: 'missing' });
  assert.equal((await older.result).status, 200);
  assert.deepEqual(older.removed, [`${COACH}/p1/profile/a.jpg`]);
  const broken = run({ ...TABLES, player_meal_logs: 'broken' });
  const r = await broken.result;
  assert.equal(r.status, 500);
  assert.ok('nothingElseTouched' in r.body && r.body.nothingElseTouched);
  assert.deepEqual(broken.removed, []);
});

test('listing goes through subfolders and through more than one page', async () => {
  const names = Array.from({ length: 1003 }, (_, i) => ({ name: `f${i}.jpg`, id: `${i}` }));
  const tree: Record<string, Array<{ name: string; id: string | null }>> = {
    'c/p': [{ name: 'profile', id: null }, { name: 'meals', id: null }, { name: 'top.png', id: '1' }],
    'c/p/profile': [{ name: 'a.jpg', id: '2' }],
    'c/p/meals': names,
  };
  const files = await listStorageObjects({ list: async (p, o) => ({ data: (tree[p] ?? []).slice(o.offset, o.offset + o.limit), error: null }) }, 'c/p');
  assert.equal(files.length, 1005);
  assert.ok(files.includes('c/p/top.png') && files.includes('c/p/profile/a.jpg') && files.includes('c/p/meals/f1002.jpg'));
  await assert.rejects(listStorageObjects({ list: async () => ({ data: null, error: { message: 'no' } }) }, 'c/p'), /no/);
});

test('the route gives the delete its folder listing', () => {
  assert.match(readFileSync('app/api/players/[id]/route.ts', 'utf8'), /listStorageFolder: \(folder\) => listStorageObjects\(session\.supabase\.storage\.from\('player-assets'\), folder\)/);
});
