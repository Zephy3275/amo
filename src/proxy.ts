import { NextResponse, type NextRequest } from "next/server";
import { getAuth } from "@/lib/auth/server";
import { isNeonConfigured } from "@/lib/env";

// Neon Auth's middleware: refreshes the session cookies and sends
// signed-out visitors to /login. Only a convenience: every layout calls
// requireRole() and the database enforces RLS, so this is not the security.
// Public: /login (and below), /api/auth (Neon's default) and the routes here.
const PUBLIC_ROUTES = ["/spike"]; // B0 spike (throwaway)

let middleware: ((request: NextRequest) => Promise<NextResponse>) | undefined;

export async function proxy(request: NextRequest) {
  if (!isNeonConfigured()) return NextResponse.next(); // /login shows the setup steps
  middleware ??= getAuth().middleware({ loginUrl: "/login", publicRoutes: PUBLIC_ROUTES });
  const response = await middleware(request);

  // Neon's redirect drops the page the visitor asked for; remember it as
  // ?next= so the login lands there (lib/actions/auth.ts checks it).
  const location = response.headers.get("location");
  if (location) {
    const target = new URL(location, request.url);
    const { pathname, search } = request.nextUrl;
    if (target.origin === request.nextUrl.origin && target.pathname === "/login" && pathname !== "/") {
      const login = new URL("/login", request.url);
      login.searchParams.set("next", pathname + search);
      response.headers.set("location", login.toString());
    }
  }
  return response;
}

export const config = {
  matcher: [
    // Everything except static files and images.
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
