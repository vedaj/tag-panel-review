/** Runs a QuerySpec against D1, enforcing the policies when an actor is given. */
import type { Filter, QuerySpec, Result, Value } from "./builder";
import { POLICIES, type Actor, type Lookup, type Row } from "./policy";
import { TABLES, tableDef, type TableDef, type TableName } from "./tables";

/** The parts of D1Database used here. */
export interface SqlStatement {
	bind(...values: unknown[]): SqlStatement;
	all<T = Row>(): Promise<{ results: T[] }>;
}
export interface SqlDb {
	prepare(sql: string): SqlStatement;
	batch(statements: SqlStatement[]): Promise<unknown>;
}

/** null means trusted server code, like Supabase's service role. */
export type Caller = Actor | null;

class PolicyError extends Error {}

const q = (identifier: string) => `"${identifier}"`;

function column(def: TableDef, name: string) {
	if (!def.columns.includes(name)) throw new Error(`Unknown column: ${name}`);
	return q(name);
}

function bindable(v: unknown): Value {
	if (v === undefined || v === null) return null;
	if (typeof v === "boolean") return v ? 1 : 0;
	if (typeof v === "string" || typeof v === "number") return v;
	throw new Error("Unsupported value");
}

async function all(db: SqlDb, sql: string, params: unknown[] = []): Promise<Row[]> {
	return (
		await db
			.prepare(sql)
			.bind(...params)
			.all<Row>()
	).results;
}

// json_each keeps long lists to one bound parameter (D1 allows 100)
const inList = (col: string) => `${col} IN (SELECT value FROM json_each(?))`;

// ── select list ────────────────────────────────────────────────────────────

interface Embed {
	alias: string;
	table: string;
	/** Set for many-to-one; otherwise the embed is a list of children */
	fk?: string;
	childKey?: string;
	inner: boolean;
	node: Node;
}
interface Node {
	/** null means every column */
	columns: string[] | null;
	embeds: Embed[];
}

function splitTopLevel(s: string) {
	const out: string[] = [];
	let depth = 0;
	let start = 0;
	for (let i = 0; i < s.length; i++) {
		if (s[i] === "(") depth++;
		else if (s[i] === ")") depth--;
		else if (s[i] === "," && depth === 0) {
			out.push(s.slice(start, i));
			start = i + 1;
		}
	}
	out.push(s.slice(start));
	return out.map((p) => p.trim()).filter(Boolean);
}

function parseSelect(table: string, list: string): Node {
	const def = tableDef(table);
	const node: Node = { columns: [], embeds: [] };
	for (const part of splitTopLevel(list)) {
		const m = /^(?:(\w+):)?(\w+)(!inner)?\s*\(([\s\S]*)\)$/.exec(part);
		if (!m) {
			if (part === "*") node.columns = null;
			else {
				column(def, part);
				node.columns?.push(part);
			}
			continue;
		}
		const [, alias, name, inner, body] = m;
		let embed: Pick<Embed, "table" | "fk" | "childKey">;
		if (def.refs?.[name]) embed = { table: def.refs[name], fk: name };
		else if (def.children?.[name]) embed = { table: name, childKey: def.children[name] };
		else {
			const fk = Object.entries(def.refs ?? {}).find(([, target]) => target === name)?.[0];
			if (!fk) throw new Error(`Unknown relation: ${table}.${name}`);
			embed = { table: name, fk };
		}
		node.embeds.push({
			...embed,
			alias: alias ?? name,
			inner: !!inner,
			node: parseSelect(embed.table, body),
		});
	}
	return node;
}

// ── filters ────────────────────────────────────────────────────────────────

function condition(def: TableDef, f: Filter, root: Node, params: unknown[]): string {
	if (f.op === "or") {
		// "a.eq.x,b.is.null", the only forms the app uses
		const parts = f.expression.split(",").map((term) => {
			const [col, op, ...rest] = term.split(".");
			const value = rest.join(".");
			if (op === "is" && value === "null") return `${column(def, col)} IS NULL`;
			if (op !== "eq") throw new Error(`Unsupported or() term: ${term}`);
			params.push(value);
			return `${column(def, col)} = ?`;
		});
		return `(${parts.join(" OR ")})`;
	}

	const test = (col: string) => {
		if (f.op === "in") {
			params.push(JSON.stringify(f.values.map(bindable)));
			return inList(col);
		}
		if (f.op === "eq" && f.value === null) return `${col} IS NULL`;
		params.push(bindable(f.value));
		return `${col} ${f.op === "gt" ? ">" : "="} ?`;
	};

	const [head, nested] = f.column.split(".");
	if (nested === undefined) return test(column(def, head));

	// Filter on an embedded row, e.g. review.program
	const embed = root.embeds.find((e) => e.alias === head);
	if (!embed?.fk || !embed.inner) throw new Error(`Filter needs an !inner relation: ${f.column}`);
	const inner = test(`r.${column(tableDef(embed.table), nested)}`);
	return `EXISTS (SELECT 1 FROM ${q(embed.table)} r WHERE r.id = t.${q(embed.fk)} AND ${inner})`;
}

function whereClause(spec: QuerySpec, root: Node, params: unknown[]) {
	const def = tableDef(spec.table);
	const parts = spec.filters.map((f) => condition(def, f, root, params));
	for (const e of root.embeds) if (e.inner && e.fk) parts.push(`t.${q(e.fk)} IS NOT NULL`);
	return parts.length ? ` WHERE ${parts.join(" AND ")}` : "";
}

// ── policies ───────────────────────────────────────────────────────────────

function makeLookup(db: SqlDb): Lookup {
	const cache = new Map<string, Promise<Row | null>>();
	const get = (table: string, id: unknown) => {
		const key = `${table}:${id}`;
		let hit = cache.get(key);
		if (!hit) {
			hit = all(db, `SELECT * FROM ${q(table)} WHERE id = ?`, [bindable(id)]).then(
				(r) => r[0] ?? null,
			);
			cache.set(key, hit);
		}
		return hit;
	};
	return {
		group: (id) => get("groups", id),
		review: (id) => get("reviews", id),
		criterion: (id) => get("criteria", id),
		onPanel: async (userId, groupId) =>
			(
				await all(db, `SELECT 1 FROM panel_assignments WHERE faculty_id = ? AND group_id = ?`, [
					userId,
					bindable(groupId),
				])
			).length > 0,
	};
}

async function readable(db: SqlDb, caller: Caller, table: TableName, rows: Row[]) {
	const read = POLICIES[table].read;
	if (!caller || !read) return rows;
	const ctx = { actor: caller, lookup: makeLookup(db) };
	const keep = await Promise.all(rows.map((r) => read(r, ctx)));
	return rows.filter((_, i) => keep[i]);
}

// ── reads ──────────────────────────────────────────────────────────────────

/** Attaches embedded rows and trims each row to the requested columns. */
async function shape(db: SqlDb, caller: Caller, node: Node, rows: Row[]): Promise<Row[]> {
	const out = rows.map((r) =>
		node.columns ? Object.fromEntries(node.columns.map((c) => [c, r[c]])) : { ...r },
	);
	for (const e of node.embeds) {
		const key = e.fk ?? "id";
		const match = e.fk ? "id" : e.childKey!;
		const ids = [...new Set(rows.map((r) => r[key]).filter((v) => v != null))];
		const found = ids.length
			? await all(db, `SELECT * FROM ${q(e.table)} WHERE ${inList(q(match))}`, [
					JSON.stringify(ids),
				])
			: [];
		const visible = await readable(db, caller, e.table as TableName, found);
		const shaped = await shape(db, caller, e.node, visible);
		const byKey = new Map<unknown, Row[]>();
		visible.forEach((r, i) => {
			const list = byKey.get(r[match]) ?? [];
			list.push(shaped[i]);
			byKey.set(r[match], list);
		});
		out.forEach((o, i) => {
			const list = byKey.get(rows[i][key]) ?? [];
			o[e.alias] = e.fk ? (list[0] ?? null) : list;
		});
	}
	return out;
}

async function select(db: SqlDb, caller: Caller, spec: QuerySpec) {
	const def = tableDef(spec.table);
	const node = parseSelect(spec.table, spec.columns ?? "*");
	const params: unknown[] = [];
	let sql = `SELECT * FROM ${q(spec.table)} t${whereClause(spec, node, params)}`;
	if (spec.order.length) {
		const by = spec.order.map((o) => `${column(def, o.column)} ${o.ascending ? "ASC" : "DESC"}`);
		sql += ` ORDER BY ${by.join(", ")}`;
	}
	if (spec.limit !== undefined) sql += ` LIMIT ${Math.max(0, Math.trunc(Number(spec.limit)))}`;
	const rows = await readable(db, caller, spec.table as TableName, await all(db, sql, params));
	return shape(db, caller, node, rows);
}

// ── writes ─────────────────────────────────────────────────────────────────

const now = () => new Date().toISOString();

async function write(db: SqlDb, caller: Caller, spec: QuerySpec): Promise<Row[]> {
	const table = spec.table as TableName;
	const def = tableDef(table);
	const policy = POLICIES[table];
	const ctx = caller ? { actor: caller, lookup: makeLookup(db) } : null;
	const statements: SqlStatement[] = [];
	const written: Row[] = [];
	const touches = def.columns.includes("updated_at");

	const statement = (sql: string, params: unknown[]) => db.prepare(sql).bind(...params);
	const deny = () => {
		throw new PolicyError(`You don't have permission to ${spec.action} ${table}`);
	};
	const insert = async (row: Row) => {
		const full: Row = { id: crypto.randomUUID(), ...row };
		if (ctx && !(await policy.insert?.(full, ctx))) deny();
		const keys = Object.keys(full);
		keys.forEach((k) => column(def, k));
		statements.push(
			statement(
				`INSERT INTO ${q(table)} (${keys.map(q).join(", ")}) VALUES (${keys.map(() => "?").join(", ")})`,
				keys.map((k) => bindable(full[k])),
			),
		);
		written.push(full);
	};
	const update = (before: Row, patch: Row) => {
		const changes = touches ? { ...patch, updated_at: now() } : patch;
		const keys = Object.keys(changes);
		if (!keys.length) return;
		statements.push(
			statement(
				`UPDATE ${q(table)} SET ${keys.map((k) => `${column(def, k)} = ?`).join(", ")} WHERE id = ?`,
				[...keys.map((k) => bindable(changes[k])), before.id],
			),
		);
		written.push({ ...before, ...changes });
	};

	if (spec.action === "insert" || spec.action === "upsert") {
		const conflict =
			spec.action === "upsert" ? (spec.onConflict ?? "id").split(",").map((c) => c.trim()) : null;
		// Rows of one request can repeat a key; the last one wins
		const rows = new Map<string, Row>();
		(spec.rows ?? []).forEach((row, i) => {
			const clean = Object.fromEntries(Object.entries(row).filter(([, v]) => v !== undefined));
			const complete = conflict?.every((c) => clean[c] !== undefined);
			rows.set(complete ? JSON.stringify(conflict!.map((c) => clean[c])) : `#${i}`, clean);
		});
		for (const row of rows.values()) {
			let existing: Row | undefined;
			if (conflict?.every((c) => row[c] !== undefined)) {
				const where = conflict.map((c) => `${column(def, c)} IS ?`).join(" AND ");
				existing = (
					await all(
						db,
						`SELECT * FROM ${q(table)} WHERE ${where}`,
						conflict.map((c) => bindable(row[c])),
					)
				)[0];
			}
			if (!existing) {
				await insert(row);
				continue;
			}
			const patch = { ...row };
			delete patch.id;
			if (ctx && !(await policy.update?.(existing, { ...existing, ...patch }, ctx))) deny();
			update(existing, patch);
		}
	} else {
		// update / delete: rows the caller may not touch are skipped, as under RLS
		if (!spec.filters.length) throw new Error(`${spec.action} needs a filter`);
		const node: Node = { columns: null, embeds: [] };
		const params: unknown[] = [];
		const targets = await all(
			db,
			`SELECT * FROM ${q(table)} t${whereClause(spec, node, params)}`,
			params,
		);
		const allowed: Row[] = [];
		for (const before of targets) {
			if (spec.action === "delete") {
				if (!ctx || (await policy.delete?.(before, ctx))) allowed.push(before);
			} else {
				const patch = spec.patch ?? {};
				if (!ctx || (await policy.update?.(before, { ...before, ...patch }, ctx)))
					update(before, patch);
			}
		}
		if (allowed.length) {
			statements.push(
				statement(`DELETE FROM ${q(table)} WHERE ${inList("id")}`, [
					JSON.stringify(allowed.map((r) => r.id)),
				]),
			);
			written.push(...allowed);
		}
	}

	// One batch is one transaction
	if (statements.length) await db.batch(statements);
	return written;
}

export async function execute(db: SqlDb, caller: Caller, spec: QuerySpec): Promise<Result> {
	try {
		if (!Object.hasOwn(TABLES, spec.table)) throw new Error(`Unknown table: ${spec.table}`);
		let rows: Row[];
		if (spec.action === "select") rows = await select(db, caller, spec);
		else {
			const written = await write(db, caller, spec);
			if (spec.columns === undefined) return { data: null, error: null };
			// Read back so database defaults are included
			const ids = written.map((r) => r.id);
			rows = await select(db, caller, {
				table: spec.table,
				action: "select",
				columns: spec.columns,
				filters: [{ op: "in", column: "id", values: ids as Value[] }],
				order: [],
			});
		}
		if (spec.single) {
			if (rows.length > 1 || (rows.length === 0 && spec.single === "one")) {
				return { data: null, error: { message: `Expected one row, got ${rows.length}` } };
			}
			return { data: rows[0] ?? null, error: null };
		}
		return { data: rows, error: null };
	} catch (e) {
		const message = e instanceof Error ? e.message : String(e);
		return { data: null, error: { message } };
	}
}
