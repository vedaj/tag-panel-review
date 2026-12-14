import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { getAuth } from "@/lib/auth/server";

/** Extends the session cookie while the user stays active. */
export async function middleware(request: NextRequest) {
	const response = NextResponse.next();
	if (!request.cookies.getAll().some((c) => c.name.endsWith("session_token"))) return response;

	const { headers } = await getAuth().api.getSession({
		headers: request.headers,
		returnHeaders: true,
	});
	for (const cookie of headers.getSetCookie()) response.headers.append("set-cookie", cookie);
	return response;
}

export const config = {
	matcher: [
		"/((?!api/auth|_next/static|_next/image|favicon\\.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
	],
};
