import { NextRequest, NextResponse } from "next/server";
import { createAdminDb, getActor } from "@/lib/db/server";
import { canAdmin } from "@/lib/roles";
import type { Program } from "@/types/database";

export async function POST(req: NextRequest) {
	const actor = await getActor();
	if (!actor) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

	const { groupId, projectTitle } = (await req.json()) as {
		groupId?: string;
		projectTitle?: string;
	};
	if (!groupId || typeof projectTitle !== "string") {
		return NextResponse.json({ error: "Missing groupId or projectTitle" }, { status: 400 });
	}

	const admin = createAdminDb();
	const { data: group } = await admin
		.from("groups")
		.select("program, tag_id, guide1_id, guide2_id")
		.eq("id", groupId)
		.maybeSingle();
	if (!group) return NextResponse.json({ error: "Not found" }, { status: 404 });

	// Only the group's guides, its panel, or an admin of its program + TAG
	let allowed =
		group.guide1_id === actor.userId ||
		group.guide2_id === actor.userId ||
		canAdmin(actor.roles, group.program as Program, group.tag_id);
	if (!allowed) {
		const { data: panel } = await admin
			.from("panel_assignments")
			.select("id")
			.eq("group_id", groupId)
			.eq("faculty_id", actor.userId)
			.maybeSingle();
		allowed = !!panel;
	}
	if (!allowed) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

	const { error } = await admin
		.from("groups")
		.update({ project_title: projectTitle })
		.eq("id", groupId);
	if (error) return NextResponse.json({ error: error.message }, { status: 500 });

	return NextResponse.json({ success: true });
}
