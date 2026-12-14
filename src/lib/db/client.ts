"use client";
import { authClient } from "@/lib/auth/client";
import { Query, type QuerySpec, type Result } from "./builder";

/** Queries from the browser are posted to /api/db and run as the signed-in user. */
async function run(spec: QuerySpec): Promise<Result> {
	try {
		const res = await fetch("/api/db", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(spec),
		});
		return (await res.json()) as Result;
	} catch {
		return { data: null, error: { message: "Could not reach the server" } };
	}
}

const client = {
	from: (table: string) => new Query(table, run),
	auth: {
		async getUser() {
			const { data } = await authClient.getSession();
			return { data: { user: data ? { id: data.user.id, email: data.user.email } : null } };
		},
		signOut: () => authClient.signOut(),
	},
};

export const createClient = () => client;
