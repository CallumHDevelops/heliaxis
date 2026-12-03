/**
 * A small in-memory stand-in for the Supabase client, enough for the calls pipeline: select / insert /
 * update / upsert / delete with eq, is, in, lt, lte, like, not, or, order, limit, single, maybeSingle,
 * plus storage upload / download / remove. Not a general fake.
 */
import { randomUUID } from 'node:crypto';

type Row = Record<string, unknown>;
type Filter = (r: Row) => boolean;

const col = (r: Row, c: string): unknown => {
  const m = c.match(/^(\w+)->>(\w+)$/);
  if (m) return (r[m[1]!] as Row | null)?.[m[2]!] ?? null;
  return r[c];
};
const likeRe = (p: string) => new RegExp(`^${p.replace(/[.+?^${}()|[\]]/g, '\\$&').replace(/\\\\([%_])/g, '<<$1>>').replace(/[%*]/g, '.*').replace(/_/g, '.').replace(/<<([%_])>>/g, '\\$1')}$`, 'i');

function parseOr(expr: string): Filter {
  const parts = expr.split(/,(?![^"]*"(?:[^"]*"[^"]*")*[^"]*$)/);
  const fs = parts.map((p) => {
    const [c, op, ...rest] = p.split('.');
    const v = rest.join('.').replace(/^"|"$/g, '');
    if (op === 'is') return (r: Row) => (v === 'null' ? col(r, c!) == null : col(r, c!) === v);
    if (op === 'lt') return (r: Row) => col(r, c!) != null && String(col(r, c!)) < v;
    if (op === 'eq') return (r: Row) => String(col(r, c!)) === v;
    if (op === 'ilike') return (r: Row) => typeof col(r, c!) === 'string' && likeRe(v).test(col(r, c!) as string);
    throw new Error(`fake db: or op ${op}`);
  });
  return (r) => fs.some((f) => f(r));
}

export class FakeDb {
  tables: Record<string, Row[]> = {};
  files: Record<string, Uint8Array> = {};
  uniques: Record<string, string[]> = { calls: ['rinkel_call_id'], tasks: ['source_key'] };

  rows(t: string) {
    return (this.tables[t] ??= []);
  }

  from(table: string) {
    return new Query(this, table);
  }

  storage = {
    from: (bucket: string) => ({
      upload: async (path: string, data: Uint8Array) => {
        this.files[`${bucket}/${path}`] = new Uint8Array(data);
        return { data: { path }, error: null };
      },
      download: async (path: string) => {
        const f = this.files[`${bucket}/${path}`];
        return f ? { data: new Blob([f as unknown as BlobPart]), error: null } : { data: null, error: { message: 'not found' } };
      },
      remove: async (paths: string[]) => {
        for (const p of paths) delete this.files[`${bucket}/${p}`];
        return { data: [], error: null };
      },
      createSignedUrl: async (path: string) => ({ data: { signedUrl: `https://signed/${path}` }, error: null }),
    }),
  };
}

class Query implements PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }> {
  private filters: Filter[] = [];
  private op: 'select' | 'insert' | 'update' | 'upsert' | 'delete' = 'select';
  private payload: Row | Row[] | null = null;
  private returning = false;
  private one: 'single' | 'maybe' | null = null;
  private max: number | null = null;
  private sort: { c: string; asc: boolean } | null = null;
  private upsertOpts: { onConflict?: string; ignoreDuplicates?: boolean } = {};

  constructor(
    private db: FakeDb,
    private table: string
  ) {}

  select() {
    if (this.op !== 'select') this.returning = true;
    return this;
  }
  insert(p: Row | Row[]) {
    this.op = 'insert';
    this.payload = p;
    return this;
  }
  update(p: Row) {
    this.op = 'update';
    this.payload = p;
    return this;
  }
  upsert(p: Row | Row[], o: { onConflict?: string; ignoreDuplicates?: boolean } = {}) {
    this.op = 'upsert';
    this.payload = p;
    this.upsertOpts = o;
    return this;
  }
  delete() {
    this.op = 'delete';
    return this;
  }
  eq(c: string, v: unknown) {
    this.filters.push((r) => col(r, c) === v);
    return this;
  }
  neq(c: string, v: unknown) {
    this.filters.push((r) => col(r, c) !== v);
    return this;
  }
  is(c: string, v: null) {
    this.filters.push((r) => (v === null ? col(r, c) == null : col(r, c) === v));
    return this;
  }
  in(c: string, vs: unknown[]) {
    this.filters.push((r) => vs.includes(col(r, c)));
    return this;
  }
  lt(c: string, v: string) {
    this.filters.push((r) => col(r, c) != null && String(col(r, c)) < v);
    return this;
  }
  lte(c: string, v: string) {
    this.filters.push((r) => col(r, c) != null && String(col(r, c)) <= v);
    return this;
  }
  like(c: string, p: string) {
    this.filters.push((r) => typeof col(r, c) === 'string' && likeRe(p).test(col(r, c) as string));
    return this;
  }
  not(c: string, op: string, v: unknown) {
    if (op === 'in') {
      const list = String(v).replace(/[()]/g, '').split(',');
      this.filters.push((r) => !list.includes(String(col(r, c))));
    } else if (op === 'is') this.filters.push((r) => (v === null ? col(r, c) != null : col(r, c) !== v));
    else throw new Error(`fake db: not ${op}`);
    return this;
  }
  or(expr: string) {
    this.filters.push(parseOr(expr));
    return this;
  }
  order(c: string, o: { ascending?: boolean } = {}) {
    this.sort = { c, asc: o.ascending !== false };
    return this;
  }
  limit(n: number) {
    this.max = n;
    return this;
  }
  single() {
    this.one = 'single';
    return this;
  }
  maybeSingle() {
    this.one = 'maybe';
    return this;
  }

  private matches() {
    return this.db.rows(this.table).filter((r) => this.filters.every((f) => f(r)));
  }

  private clash(row: Row): Row | undefined {
    const keys = this.db.uniques[this.table] ?? [];
    return this.db.rows(this.table).find((r) => keys.some((k) => row[k] != null && r[k] === row[k]));
  }

  private run(): { data: unknown; error: { message: string; code?: string } | null } {
    let out: Row[] = [];
    const stamp = (r: Row): Row => ({ id: randomUUID(), created_at: new Date().toISOString(), ...r });
    if (this.op === 'select') out = this.matches();
    else if (this.op === 'insert') {
      const rows = (Array.isArray(this.payload) ? this.payload : [this.payload!]).map(stamp);
      for (const r of rows) if (this.clash(r)) return { data: null, error: { message: 'duplicate key', code: '23505' } };
      this.db.rows(this.table).push(...rows);
      out = rows;
    } else if (this.op === 'upsert') {
      const rows = Array.isArray(this.payload) ? this.payload : [this.payload!];
      for (const r of rows) {
        const have = this.clash(r);
        if (have) {
          if (!this.upsertOpts.ignoreDuplicates) Object.assign(have, r), out.push(have);
        } else {
          const n = stamp(r);
          this.db.rows(this.table).push(n);
          out.push(n);
        }
      }
    } else if (this.op === 'update') {
      out = this.matches();
      for (const r of out) Object.assign(r, this.payload);
    } else if (this.op === 'delete') {
      out = this.matches();
      this.db.tables[this.table] = this.db.rows(this.table).filter((r) => !out.includes(r));
    }
    if (this.sort) {
      const { c, asc } = this.sort;
      out = [...out].sort((a, b) => (String(col(a, c)) < String(col(b, c)) ? -1 : 1) * (asc ? 1 : -1));
    }
    if (this.max != null) out = out.slice(0, this.max);
    if (this.op !== 'select' && !this.returning) return { data: null, error: null };
    const copy = out.map((r) => structuredClone(r));
    if (this.one === 'single') return copy.length === 1 ? { data: copy[0], error: null } : { data: null, error: { message: `expected one row, got ${copy.length}` } };
    if (this.one === 'maybe') return { data: copy[0] ?? null, error: null };
    return { data: copy, error: null };
  }

  then<A, B>(ok?: (v: { data: unknown; error: { message: string; code?: string } | null }) => A | PromiseLike<A>, bad?: (e: unknown) => B | PromiseLike<B>) {
    return Promise.resolve()
      .then(() => this.run())
      .then(ok, bad);
  }
}
