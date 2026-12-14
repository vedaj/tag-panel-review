import { env } from "cloudflare:workers";
import { cache } from "react";
import { authAdmin } from "@/lib/auth/admin";
import { getSessionUser } from "@/lib/auth/server";
import type { RoleRow } from "@/lib/roles";
import { Query } from "./builder";
import { execute, type SqlDb } from "./engine";
import type { Actor } from "./policy";
import { changeRole, type RoleArgs } from "./roles-rpc";

const d1 = () => env.DB as unknown as SqlDb;

/** The signed-in user with their roles, or null. Looked up once per request. */
export const getActor = cache(async (): Promise<Actor | null> => {
	const user = await getSessionUser();
	if (!user) return null;
	const { results } = await env.DB.prepare(
		"SELECT role, program, tag_id FROM user_roles WHERE user_id = ?",
	)
		.bind(user.id)
		.all<RoleRow>();
	return { userId: user.id, roles: results };
});

/** Database access as the signed-in user: every query is checked against the policies. */
export async function createServerDb() {
	return {
		from: (table: string) =>
			new Query(table, async (spec) => {
				const actor = await getActor();
				if (!actor) return { data: null, error: { message: "Not signed in" } };
				return execute(d1(), actor, spec);
			}),
		async rpc(name: "grant_role" | "revoke_role", args: RoleArgs) {
			const actor = await getActor();
			if (!actor) return { data: null, error: { message: "Not signed in" } };
			return changeRole(d1(), actor, name === "grant_role", args);
		},
		auth: {
			getUser: async () => ({ data: { user: await getSessionUser() } }),
		},
	};
}

/** Unrestricted access. Only use after checking who is asking. */
export function createAdminDb() {
	return {
		from: (table: string) => new Query(table, (spec) => execute(d1(), null, spec)),
		auth: { admin: authAdmin },
	};
}

export type Db = Awaited<ReturnType<typeof createServerDb>>;
