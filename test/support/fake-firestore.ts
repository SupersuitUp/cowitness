import type { Firestore } from 'firebase-admin/firestore'

// An in-memory stand-in for the slice of the Firestore Admin API the stores use: collections of
// documents, one equality or inequality where(), whole-collection reads, transactions and batches. Every write
// stores a deep copy and every read hands one back, so a store that edits what it read and forgets
// to write it is caught rather than hidden.
type Data = Record<string, unknown>
let auto = 0

export function fakeFirestore() {
  const collections = new Map<string, Map<string, Data>>()
  const coll = (name: string) => {
    let c = collections.get(name)
    if (!c) { c = new Map(); collections.set(name, c) }
    return c
  }
  const snapshot = (name: string, id: string) => {
    const d = coll(name).get(id)
    return { id, exists: d !== undefined, data: () => (d === undefined ? undefined : structuredClone(d)), ref: ref(name, id) }
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ref = (name: string, id: string): any => ({
    id, path: `${name}/${id}`, collectionName: name,
    get: async () => snapshot(name, id),
    // `merge` keeps the fields not named, as Firestore's set with { merge: true } does.
    set: async (data: Data, opts?: { merge?: boolean }) => { coll(name).set(id, structuredClone(opts?.merge ? { ...(coll(name).get(id) ?? {}), ...data } : data)) },
    delete: async () => { coll(name).delete(id) },
    // Firestore's create-once: refused when the document exists. No await before the check, so two
    // overlapping callers can never both create.
    create: async (data: Data) => {
      if (coll(name).has(id)) throw Object.assign(new Error('ALREADY_EXISTS'), { code: 6 })
      coll(name).set(id, structuredClone(data))
    },
  })
  const query = (name: string, keep: (d: Data) => boolean) => ({
    get: async () => ({ docs: [...coll(name).entries()].filter(([, d]) => keep(d)).map(([id]) => snapshot(name, id)) }),
  })
  let txChain: Promise<void> = Promise.resolve()
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const runOne = async <T>(fn: (tx: any) => Promise<T>): Promise<T> => {
    const writes: (() => void)[] = []
    const checks: (() => void)[] = []
    const tx = {
      get: (r: { get(): Promise<unknown> }) => r.get(),
      set: (r: { collectionName: string; id: string }, data: Data) => { writes.push(() => coll(r.collectionName).set(r.id, structuredClone(data))) },
      // Create-only, checked when the transaction commits, before any of its writes land.
      create: (r: { collectionName: string; id: string }, data: Data) => {
        checks.push(() => { if (coll(r.collectionName).has(r.id)) throw Object.assign(new Error('ALREADY_EXISTS'), { code: 6 }) })
        writes.push(() => coll(r.collectionName).set(r.id, structuredClone(data)))
      },
      delete: (r: { collectionName: string; id: string }) => { writes.push(() => coll(r.collectionName).delete(r.id)) },
    }
    const out = await fn(tx)
    for (const c of checks) c()
    for (const w of writes) w()
    return out
  }
  const db = {
    collection: (name: string) => ({
      doc: (id?: string) => ref(name, id ?? `auto${++auto}`),
      // != leaves out a record without the field, as Firestore's does.
      where: (field: string, op: string, value: unknown) => {
        if (op === '!=') return query(name, (d) => d[field] !== undefined && d[field] !== value)
        if (op !== '==') throw new Error(`the fake supports == and != only, not ${op}`)
        return query(name, (d) => d[field] === value)
      },
      get: async () => query(name, () => true).get(),
    }),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    getAll: async (...refs: any[]) => refs.map((r) => snapshot(r.collectionName, r.id)),
    // Writes apply only when the callback returns, as a committed transaction's do. Transactions run one at a time
    // (a promise chain), so two overlapping ones behave as Firestore's serializable transactions do: the second reads
    // what the first committed. A transaction must not start another inside its callback (it would wait forever).
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    runTransaction: <T>(fn: (tx: any) => Promise<T>): Promise<T> => {
      const run = txChain.then(() => runOne(fn))
      txChain = run.then(() => undefined, () => undefined)
      return run
    },
    batch: () => {
      const ops: (() => void)[] = []
      return {
        set: (r: { collectionName: string; id: string }, data: Data) => { ops.push(() => coll(r.collectionName).set(r.id, structuredClone(data))) },
        delete: (r: { collectionName: string; id: string }) => { ops.push(() => coll(r.collectionName).delete(r.id)) },
        commit: async () => { for (const op of ops) op() },
      }
    },
  }
  return {
    db: db as unknown as Firestore,
    seed(name: string, records: Record<string, object>) {
      for (const [id, d] of Object.entries(records)) coll(name).set(id, structuredClone(d as Data))
    },
    raw(name: string, id: string): Data | undefined {
      const d = coll(name).get(id)
      return d === undefined ? undefined : structuredClone(d)
    },
    all(name: string): Record<string, Data> {
      return Object.fromEntries([...coll(name).entries()].map(([id, d]) => [id, structuredClone(d)]))
    },
  }
}
