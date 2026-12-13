/** The tables and relations the query layer may touch. Auth tables are deliberately absent. */
export interface TableDef {
	columns: readonly string[];
	/** Column name -> target table, for many-to-one embeds */
	refs?: Record<string, string>;
	/** Child table -> its foreign key, for one-to-many embeds */
	children?: Record<string, string>;
}

const cols = (s: string) => s.split(" ");

export const TABLES = {
	tags: { columns: cols("id name short_name created_at") },
	profiles: { columns: cols("id name email tag_id created_at"), refs: { tag_id: "tags" } },
	reviews: { columns: cols("id name order_index program created_by created_at") },
	groups: {
		columns: cols(
			"id name project_title guide1 guide2 guide1_id guide2_id guide_approval_status guide_approved_at guide_approved_by project_type program tag_id created_at",
		),
		refs: { tag_id: "tags", guide1_id: "profiles", guide2_id: "profiles" },
		children: { students: "group_id" },
	},
	students: {
		columns: cols("id name roll_number group_id created_at"),
		refs: { group_id: "groups" },
	},
	criteria: {
		columns: cols(
			"id title description max_marks order_index project_type allowed_marks review_type review_id tag_id created_at",
		),
		refs: { review_id: "reviews" },
		children: { sub_criteria: "criteria_id" },
	},
	sub_criteria: {
		columns: cols(
			"id criteria_id title description max_marks order_index allowed_marks created_at",
		),
		refs: { criteria_id: "criteria" },
	},
	panel_assignments: {
		columns: cols("id faculty_id group_id created_at"),
		refs: { faculty_id: "profiles", group_id: "groups" },
	},
	grades: {
		columns: cols(
			"id faculty_id student_id criteria_id sub_criteria_id review_id marks created_at updated_at",
		),
	},
	feedback: {
		columns: cols("id faculty_id group_id student_id review_id content created_at updated_at"),
	},
	tag_reviews: {
		columns: cols(
			"id tag_id review_id status expires_at activated_by activated_at locked_by locked_at created_at",
		),
		refs: { review_id: "reviews", tag_id: "tags" },
	},
	review_unlock_requests: {
		columns: cols(
			"id tag_id review_id requested_by reason status reviewed_by reviewed_at created_at",
		),
		refs: { review_id: "reviews", tag_id: "tags", requested_by: "profiles" },
	},
	group_review_status: {
		columns: cols(
			"id group_id review_id guide_approval_status guide_approved_at guide_approved_by",
		),
	},
	user_roles: { columns: cols("id user_id role program tag_id granted_by granted_at") },
} satisfies Record<string, TableDef>;

export type TableName = keyof typeof TABLES;

export function tableDef(name: string): TableDef {
	if (!Object.hasOwn(TABLES, name)) throw new Error(`Unknown table: ${name}`);
	return TABLES[name as TableName];
}
