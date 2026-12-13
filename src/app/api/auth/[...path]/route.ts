import { getAuth } from "@/lib/auth/server";
import { isNeonConfigured } from "@/lib/env";

// Proxies /api/auth/* to Neon Auth and keeps its session cookies on our
// domain. Built on the first request, so `next build` works without env vars;
// without Neon settings it answers 503 instead of throwing.
type Handlers = ReturnType<ReturnType<typeof getAuth>["handler"]>;
let handlers: Handlers | undefined;
const route = () => (handlers ??= getAuth().handler());
const notConfigured = () => Response.json({ error: "Neon is not configured on this server" }, { status: 503 });

export const GET: Handlers["GET"] = async (request, context) => (isNeonConfigured() ? route().GET(request, context) : notConfigured());
export const POST: Handlers["POST"] = async (request, context) => (isNeonConfigured() ? route().POST(request, context) : notConfigured());
export const PUT: Handlers["PUT"] = async (request, context) => (isNeonConfigured() ? route().PUT(request, context) : notConfigured());
export const PATCH: Handlers["PATCH"] = async (request, context) => (isNeonConfigured() ? route().PATCH(request, context) : notConfigured());
export const DELETE: Handlers["DELETE"] = async (request, context) => (isNeonConfigured() ? route().DELETE(request, context) : notConfigured());
