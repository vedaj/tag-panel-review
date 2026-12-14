import { redirect } from "next/navigation";
import { createServerDb } from "@/lib/db/server";

export default async function RootPage() {
	const db = await createServerDb();
	const {
		data: { user },
	} = await db.auth.getUser();

	if (user) {
		redirect("/dashboard");
	} else {
		redirect("/login");
	}
}
