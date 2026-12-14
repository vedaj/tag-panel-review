/**
 * Who may read and write which rows. This replaces the Postgres row-level
 * security policies and column guard. It uses the user's real roles; the
 * "acting as" switch only changes what the app shows.
 */
import type { RoleRow } from "@/lib/roles";
import { canAdmin, hasRole } from "@/lib/roles";
import type { Program } from "@/types/database";
import type { TableName } from "./tables";

export type Row = Record<string, unknown>;

/** Lookups a policy may need about related rows. */
export interface Lookup {
	group(id: unknown): Promise<Row | null>;
	review(id: unknown): Promise<Row | null>;
	criterion(id: unknown): Promise<Row | null>;
	onPanel(userId: string, groupId: unknown): Promise<boolean>;
}

export interface Actor {
	userId: string;
	roles: RoleRow[];
}

interface Ctx {
	actor: Actor;
	lookup: Lookup;
}

interface Policy {
	/** Defaults to every signed-in user */
	read?: (row: Row, ctx: Ctx) => boolean | Promise<boolean>;
	insert?: (row: Row, ctx: Ctx) => boolean | Promise<boolean>;
	/** before is the stored row, after is what it would become */
	update?: (before: Row, after: Row, ctx: Ctx) => boolean | Promise<boolean>;
	delete?: (row: Row, ctx: Ctx) => boolean | Promise<boolean>;
}

const isAdmin = (a: Actor) => a.roles.length > 0;
const isInstitutionAdmin = (a: Actor) => hasRole(a.roles, "institution_admin");
const isProgramAdmin = (a: Actor, program: unknown) =>
	hasRole(a.roles, "program_admin", program as Program);

function adminOf(actor: Actor, program: unknown, tagId: unknown) {
	return canAdmin(actor.roles, program as Program, tagId as string | null);
}

async function adminOfGroup(groupId: unknown, { actor, lookup }: Ctx) {
	const g = await lookup.group(groupId);
	return !!g && adminOf(actor, g.program, g.tag_id);
}

async function adminOfReview(reviewId: unknown, tagId: unknown, { actor, lookup }: Ctx) {
	const r = await lookup.review(reviewId);
	return !!r && adminOf(actor, r.program, tagId);
}

/** Insert, update and delete all follow one rule, applied to old and new rows. */
function writeIf(rule: (row: Row, ctx: Ctx) => boolean | Promise<boolean>): Policy {
	return {
		insert: rule,
		delete: rule,
		update: async (before, after, ctx) => (await rule(before, ctx)) && (await rule(after, ctx)),
	};
}

const ownRows = writeIf((row, { actor }) => row.faculty_id === actor.userId);
const ownOrAdmin: Policy["read"] = (row, { actor }) =>
	row.faculty_id === actor.userId || isAdmin(actor);

const APPROVAL_COLUMNS = ["guide_approval_status", "guide_approved_at", "guide_approved_by"];

export const POLICIES: Record<TableName, Policy> = {
	// Written only by server code (and grant_role / revoke_role)
	profiles: {},
	user_roles: {},
	tags: writeIf((_row, { actor }) => isInstitutionAdmin(actor)),

	groups: {
		insert: (row, { actor }) => adminOf(actor, row.program, row.tag_id),
		delete: (row, { actor }) => adminOf(actor, row.program, row.tag_id),
		async update(before, after, { actor, lookup }) {
			if (
				adminOf(actor, before.program, before.tag_id) &&
				adminOf(actor, after.program, after.tag_id)
			) {
				return true;
			}
			// Guides may change the approval fields, panel members the project type
			const allowed = new Set<string>();
			if (before.guide1_id === actor.userId || before.guide2_id === actor.userId) {
				APPROVAL_COLUMNS.forEach((c) => allowed.add(c));
			}
			if (await lookup.onPanel(actor.userId, before.id)) allowed.add("project_type");
			return (
				allowed.size > 0 &&
				Object.keys(after).every((k) => allowed.has(k) || after[k] === before[k])
			);
		},
	},
	students: writeIf((row, ctx) => adminOfGroup(row.group_id, ctx)),
	panel_assignments: writeIf((row, ctx) => adminOfGroup(row.group_id, ctx)),
	criteria: writeIf((row, ctx) => adminOfReview(row.review_id, row.tag_id, ctx)),
	sub_criteria: writeIf(async (row, ctx) => {
		const c = await ctx.lookup.criterion(row.criteria_id);
		return !!c && adminOfReview(c.review_id, c.tag_id, ctx);
	}),
	reviews: writeIf(
		(row, { actor }) => isInstitutionAdmin(actor) || isProgramAdmin(actor, row.program),
	),
	tag_reviews: writeIf((row, ctx) => adminOfReview(row.review_id, row.tag_id, ctx)),
	review_unlock_requests: {
		read: (row, ctx) => adminOfReview(row.review_id, row.tag_id, ctx),
		// A TAG admin asks; an institution or program admin decides
		async insert(row, { actor, lookup }) {
			const r = await lookup.review(row.review_id);
			return (
				!!r &&
				hasRole(actor.roles, "tag_admin", r.program as Program, row.tag_id as string) &&
				row.requested_by === actor.userId
			);
		},
		async update(before, after, { actor, lookup }) {
			const r = await lookup.review(before.review_id);
			return (
				!!r &&
				after.review_id === before.review_id &&
				(isInstitutionAdmin(actor) || isProgramAdmin(actor, r.program))
			);
		},
	},
	group_review_status: writeIf(async (row, ctx) => {
		const g = await ctx.lookup.group(row.group_id);
		return (
			!!g &&
			(g.guide1_id === ctx.actor.userId ||
				g.guide2_id === ctx.actor.userId ||
				adminOf(ctx.actor, g.program, g.tag_id))
		);
	}),
	grades: { ...ownRows, read: ownOrAdmin },
	feedback: { ...ownRows, read: ownOrAdmin },
};
