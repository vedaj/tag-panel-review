/**
 * The subset of the supabase-js query builder this app uses. A query is plain
 * data, so it can run directly on the server or be posted from the browser.
 */
export type Value = string | number | boolean | null;

export type Filter =
	| { op: "eq" | "gt"; column: string; value: Value }
	| { op: "in"; column: string; values: Value[] }
	| { op: "or"; expression: string };

export interface QuerySpec {
	table: string;
	action: "select" | "insert" | "update" | "upsert" | "delete";
	/** select() list; on a write, asks for the written rows back */
	columns?: string;
	rows?: Record<string, Value>[];
	patch?: Record<string, Value>;
	onConflict?: string;
	filters: Filter[];
	order: { column: string; ascending: boolean }[];
	limit?: number;
	/** "one" errors unless exactly one row; "maybe" allows none */
	single?: "one" | "maybe";
}

export interface DbError {
	message: string;
}

// Rows are untyped here, as they were with the untyped Supabase client
export type Result<T = any> = { data: T; error: DbError | null };

export type Runner = (spec: QuerySpec) => Promise<Result>;

/** D is the type of data: rows for a list query, one row after single(). */
export class Query<D = any[]> implements PromiseLike<Result<D>> {
	private spec: QuerySpec;
	constructor(
		table: string,
		private run: Runner,
	) {
		this.spec = { table, action: "select", filters: [], order: [] };
	}

	select(columns = "*") {
		this.spec.columns = columns;
		return this;
	}
	insert(rows: object | object[]) {
		return this.write("insert", rows);
	}
	upsert(rows: object | object[], options?: { onConflict?: string }) {
		this.spec.onConflict = options?.onConflict;
		return this.write("upsert", rows);
	}
	private write(action: "insert" | "upsert", rows: object | object[]) {
		this.spec.action = action;
		this.spec.rows = (Array.isArray(rows) ? rows : [rows]) as Record<string, Value>[];
		return this;
	}
	update(patch: object) {
		this.spec.action = "update";
		this.spec.patch = patch as Record<string, Value>;
		return this;
	}
	delete() {
		this.spec.action = "delete";
		return this;
	}
	eq(column: string, value: Value | undefined) {
		this.spec.filters.push({ op: "eq", column, value: value ?? null });
		return this;
	}
	gt(column: string, value: Value) {
		this.spec.filters.push({ op: "gt", column, value });
		return this;
	}
	in(column: string, values: Value[]) {
		this.spec.filters.push({ op: "in", column, values });
		return this;
	}
	or(expression: string) {
		this.spec.filters.push({ op: "or", expression });
		return this;
	}
	order(column: string, options?: { ascending?: boolean }) {
		this.spec.order.push({ column, ascending: options?.ascending ?? true });
		return this;
	}
	limit(count: number) {
		this.spec.limit = count;
		return this;
	}
	single(): Query<any> {
		this.spec.single = "one";
		return this as unknown as Query<never>;
	}
	maybeSingle(): Query<any> {
		this.spec.single = "maybe";
		return this as unknown as Query<never>;
	}
	then<A = Result<D>, B = never>(
		onFulfilled?: ((value: Result<D>) => A | PromiseLike<A>) | null,
		onRejected?: ((reason: unknown) => B | PromiseLike<B>) | null,
	): PromiseLike<A | B> {
		return (this.run(this.spec) as Promise<Result<D>>).then(onFulfilled, onRejected);
	}
}
