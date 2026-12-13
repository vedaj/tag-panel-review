import { env } from "cloudflare:workers";
import { NextResponse } from "next/server";
import type { QuerySpec } from "@/lib/db/builder";
import { execute, type SqlDb } from "@/lib/db/engine";
import { getActor } from "@/lib/db/server";

const ACTIONS = ["select", "insert", "update", "upsert", "delete"];
const deny = (status: number, message: string) =>
	NextResponse.json({ data: null, error: { message } }, { status });

/** Runs a query posted by lib/db/client.ts, always as the signed-in user. */
export async function POST(req: Request) {
	// A JSON body from our own origin: other sites cannot send one with our cookies
	const origin = req.headers.get("origin");
	const host = req.headers.get("host");
	if (origin && new URL(origin).host !== host && origin !== env.APP_URL) {
		return deny(403, "Cross-origin request");
	}
	if (!req.headers.get("content-type")?.startsWith("application/json")) {
		return deny(415, "Expected JSON");
	}

	const actor = await getActor();
	if (!actor) return deny(401, "Not signed in");

	const spec = (await req.json().catch(() => null)) as QuerySpec | null;
	if (!spec || !ACTIONS.includes(spec.action) || !Array.isArray(spec.filters)) {
		return deny(400, "Bad query");
	}
	return NextResponse.json(
		await execute(env.DB as unknown as SqlDb, actor, { ...spec, order: spec.order ?? [] }),
	);
}
