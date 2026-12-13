// Copies a Supabase project's data and password hashes into a D1 database.
//
//   node scripts/copy-supabase.mjs <d1-database-id> <file with the Postgres URL>
//
// The source is only read. Everything in the target is replaced, so never run
// this once people are using the target. The rows are first loaded into an
// in-memory copy of the schema, so a bad row stops the run before D1 is touched.
// Add --check to stop there.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

// Parents before children
export const TABLES = [
	"user",
	"account",
	"tags",
	"profiles",
	"reviews",
	"groups",
	"students",
	"criteria",
	"sub_criteria",
	"panel_assignments",
	"tag_reviews",
	"review_unlock_requests",
	"group_review_status",
	"grades",
	"feedback",
	"user_roles",
];
const APP_TABLES = TABLES.slice(2);

const iso = (v) => (v == null ? null : new Date(v).toISOString());

/** Keeps the most recently updated row for each key. */
function dedupe(rows, key, value, label, notes) {
	const byKey = new Map();
	let conflicting = 0;
	const sorted = [...rows].sort((a, b) => String(a.updated_at).localeCompare(String(b.updated_at)));
	for (const row of sorted) {
		const k = key.map((c) => row[c] ?? "").join("|");
		if (byKey.has(k) && byKey.get(k)[value] !== row[value]) conflicting++;
		byKey.set(k, row);
	}
	const removed = rows.length - byKey.size;
	if (removed) {
		notes.push(
			`${label}: dropped ${removed} older duplicate rows (${conflicting} had a different ${value}; the latest was kept)`,
		);
	}
	return [...byKey.values()];
}

/** Turns the source's JSON into rows for each target table. */
export function transform(source, columns) {
	const notes = [];
	const out = Object.fromEntries(TABLES.map((t) => [t, []]));

	const profileIds = new Set(source.profiles.map((p) => p.id));
	for (const u of source.users) {
		const email = String(u.email ?? "").toLowerCase();
		if (!email) {
			notes.push(`Skipped a sign-in account with no email (${u.id})`);
			continue;
		}
		const profile = source.profiles.find((p) => p.id === u.id);
		const name = profile?.name || u.name || email.split("@")[0];
		const at = iso(u.created_at);
		out.user.push({
			id: u.id,
			name,
			email,
			emailVerified: 1,
			createdAt: at,
			updatedAt: at,
			lastSignInAt: iso(u.last_sign_in_at),
		});
		if (u.encrypted_password) {
			out.account.push({
				id: `credential-${u.id}`,
				userId: u.id,
				accountId: u.id,
				providerId: "credential",
				password: u.encrypted_password,
				createdAt: at,
				updatedAt: at,
			});
		} else notes.push(`${email} has no password; set one from the Users screen`);
		if (!profileIds.has(u.id)) {
			out.profiles.push({ id: u.id, name, email, tag_id: null, created_at: at });
			notes.push(`${email} had no profile; one was created`);
		}
	}

	for (const table of APP_TABLES) {
		const rows = source[table] ?? [];
		const unknown = new Set(
			rows.flatMap((r) => Object.keys(r)).filter((k) => !columns[table].includes(k)),
		);
		if (unknown.size) notes.push(`${table}: columns not carried over: ${[...unknown].join(", ")}`);
		for (const row of rows) {
			out[table].push(
				Object.fromEntries(
					Object.entries(row)
						.filter(([k]) => columns[table].includes(k))
						.map(([k, v]) => [k, k.endsWith("_at") ? iso(v) : v]),
				),
			);
		}
	}

	out.grades = dedupe(
		out.grades,
		["review_id", "faculty_id", "student_id", "criteria_id", "sub_criteria_id"],
		"marks",
		"grades",
		notes,
	);
	out.feedback = dedupe(
		out.feedback,
		["review_id", "faculty_id", "group_id", "student_id"],
		"content",
		"feedback",
		notes,
	);

	// Postgres checked this only when the role was granted
	const tagOf = new Map(out.profiles.map((p) => [p.id, p.tag_id]));
	out.user_roles = out.user_roles.filter((r) => {
		const ok = r.role !== "tag_admin" || tagOf.get(r.user_id) === r.tag_id;
		if (!ok) notes.push(`Dropped a TAG-admin role for a TAG its holder is not in (${r.user_id})`);
		return ok;
	});

	return { rows: out, notes };
}

const literal = (v) => {
	if (v == null) return "NULL";
	if (typeof v === "number") return String(v);
	if (typeof v === "boolean") return v ? "1" : "0";
	return `'${String(v).replaceAll("'", "''")}'`;
};

export function insertStatements(rows) {
	return TABLES.flatMap((table) =>
		rows[table].map((row) => {
			const keys = Object.keys(row);
			return `INSERT INTO "${table}" (${keys.map((k) => `"${k}"`).join(", ")}) VALUES (${keys.map((k) => literal(row[k])).join(", ")});`;
		}),
	);
}

export function emptySchema() {
	const db = new DatabaseSync(":memory:");
	db.exec("PRAGMA foreign_keys = ON");
	db.exec(readFileSync(join(root, "migrations/0001_schema.sql"), "utf8"));
	const columns = Object.fromEntries(
		TABLES.map((t) => [
			t,
			db
				.prepare(`PRAGMA table_info("${t}")`)
				.all()
				.map((c) => c.name),
		]),
	);
	return { db, columns };
}

function readSource(urlFile) {
	const table = (t) => `'${t}', (SELECT coalesce(json_agg(x), '[]') FROM public.${t} x)`;
	// One statement, so every table comes from the same moment
	const sql = `SELECT json_build_object(
		'users', (SELECT coalesce(json_agg(u), '[]') FROM (
			SELECT id, email, encrypted_password, created_at, last_sign_in_at,
			       raw_user_meta_data->>'name' AS name
			FROM auth.users WHERE deleted_at IS NULL) u),
		${APP_TABLES.map(table).join(",\n")})`;
	const url = new URL(readFileSync(urlFile, "utf8").trim());
	// Passed in the environment so the password does not show in the process list
	const json = execFileSync("psql", ["-X", "-A", "-t", "-v", "ON_ERROR_STOP=1", "-c", sql], {
		env: {
			...process.env,
			PGHOST: url.hostname,
			PGPORT: url.port || "5432",
			PGUSER: decodeURIComponent(url.username),
			PGPASSWORD: decodeURIComponent(url.password),
			PGDATABASE: url.pathname.slice(1) || "postgres",
			PGSSLMODE: url.searchParams.get("sslmode") ?? "require",
		},
		maxBuffer: 1024 ** 3,
		encoding: "utf8",
	});
	return JSON.parse(json);
}

const cf = (...args) =>
	execFileSync("npx", ["cf", "d1", ...args], {
		cwd: root,
		encoding: "utf8",
		maxBuffer: 1024 ** 2 * 64,
	});

function main() {
	const [target, urlFile] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
	if (!target || !urlFile)
		throw new Error("Usage: copy-supabase.mjs <d1-database-id> <url-file> [--check]");

	const { db, columns } = emptySchema();
	const { rows, notes } = transform(readSource(urlFile), columns);
	const statements = insertStatements(rows);
	for (const s of statements) db.exec(s);

	console.log("Rows read and checked:");
	for (const t of TABLES) console.log(`  ${t.padEnd(24)} ${rows[t].length}`);
	for (const n of notes) console.log(`note: ${n}`);
	if (process.argv.includes("--check")) return;

	cf("migrations", "apply", target, "--dir", "migrations");

	// The files hold password hashes and student records: owner-only, and removed
	const dir = mkdtempSync(join(tmpdir(), "d1-copy-"));
	try {
		const all = [...[...TABLES].reverse().map((t) => `DELETE FROM "${t}";`), ...statements];
		const stamp = Date.now();
		for (let i = 0; i < all.length; i += 500) {
			const name = `data_${stamp}_${String(i / 500).padStart(4, "0")}.sql`;
			writeFileSync(join(dir, name), all.slice(i, i + 500).join("\n"), { mode: 0o600 });
		}
		cf("migrations", "apply", target, "--dir", dir);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}

	// Scalar subqueries: D1 rejects a UNION ALL this long
	const count = `SELECT ${TABLES.map((t) => `(SELECT count(*) FROM "${t}") AS "${t}"`).join(", ")}`;
	const result = cf("query", target, "--sql", count);
	const found = Object.fromEntries(
		[...result.matchAll(/"(\w+)":\s*(\d+)/g)].map((m) => [m[1], Number(m[2])]),
	);
	const wrong = TABLES.filter((t) => found[t] !== rows[t].length);
	if (wrong.length) throw new Error(`Row counts differ in D1 for: ${wrong.join(", ")}`);
	console.log("Copied. Every table's row count in D1 matches.");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
