/** grant_role / revoke_role, formerly Postgres functions. */
import { hasRole } from "@/lib/roles";
import type { AdminRole, Program } from "@/types/database";
import type { DbError } from "./builder";
import type { SqlDb } from "./engine";
import type { Actor, Row } from "./policy";

export interface RoleArgs {
	target: string;
	r: AdminRole;
	p?: Program | null;
}

/** institution admin: anything; program / TAG admin: tag_admin within their reach. */
function mayAssign(actor: Actor, r: AdminRole, p: Program | null, tagId: string | null) {
	if (hasRole(actor.roles, "institution_admin")) return true;
	return (
		r === "tag_admin" &&
		!!p &&
		(hasRole(actor.roles, "program_admin", p) ||
			(!!tagId && hasRole(actor.roles, "tag_admin", p, tagId)))
	);
}

const one = async (db: SqlDb, sql: string, ...params: unknown[]) =>
	(
		await db
			.prepare(sql)
			.bind(...params)
			.all<Row>()
	).results[0];

const run = (db: SqlDb, sql: string, ...params: unknown[]) =>
	db.batch([db.prepare(sql).bind(...params)]);

export async function changeRole(
	db: SqlDb,
	actor: Actor,
	grant: boolean,
	{ target, r, p = null }: RoleArgs,
): Promise<{ data: null; error: DbError | null }> {
	const fail = (message: string) => ({ data: null, error: { message } });
	try {
		let tagId: string | null = null;
		if (r === "tag_admin") {
			const profile = await one(db, "SELECT tag_id FROM profiles WHERE id = ?", target);
			tagId = (profile?.tag_id as string | null) ?? null;
			if (grant && !tagId) return fail("User is not a member of any TAG");
		}
		if (!mayAssign(actor, r, p, tagId)) {
			return fail(`Not allowed to ${grant ? "grant" : "remove"} this role`);
		}
		const program = r === "institution_admin" ? null : p;

		if (grant) {
			await run(
				db,
				`INSERT OR IGNORE INTO user_roles (id, user_id, role, program, tag_id, granted_by)
				 VALUES (?, ?, ?, ?, ?, ?)`,
				crypto.randomUUID(),
				target,
				r,
				program,
				tagId,
				actor.userId,
			);
			return { data: null, error: null };
		}

		if (r === "institution_admin") {
			const others = await one(
				db,
				"SELECT count(*) AS n FROM user_roles WHERE role = 'institution_admin' AND user_id <> ?",
				target,
			);
			if (!others?.n) return fail("Cannot remove the last institution admin");
		}
		// Someone acting only as TAG admin cannot remove the last TAG admin
		if (
			r === "tag_admin" &&
			!hasRole(actor.roles, "institution_admin") &&
			!hasRole(actor.roles, "program_admin", p)
		) {
			const others = await one(
				db,
				"SELECT count(*) AS n FROM user_roles WHERE role = 'tag_admin' AND program = ? AND tag_id = ? AND user_id <> ?",
				p,
				tagId,
				target,
			);
			if (!others?.n) return fail("Cannot remove the last TAG admin");
		}
		await run(
			db,
			"DELETE FROM user_roles WHERE user_id = ? AND role = ? AND program IS ? AND tag_id IS ?",
			target,
			r,
			program,
			tagId,
		);
		return { data: null, error: null };
	} catch (e) {
		return fail(e instanceof Error ? e.message : String(e));
	}
}
