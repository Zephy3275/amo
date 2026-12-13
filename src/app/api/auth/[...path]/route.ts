import { getAuth } from "@/lib/auth/server";

// Proxies /api/auth/* to Neon Auth and keeps its session cookies on our
// domain. Built on the first request, so `next build` works without env vars.
type Handlers = ReturnType<ReturnType<typeof getAuth>["handler"]>;
let handlers: Handlers | undefined;
const route = () => (handlers ??= getAuth().handler());

export const GET: Handlers["GET"] = (request, context) => route().GET(request, context);
export const POST: Handlers["POST"] = (request, context) => route().POST(request, context);
export const PUT: Handlers["PUT"] = (request, context) => route().PUT(request, context);
export const PATCH: Handlers["PATCH"] = (request, context) => route().PATCH(request, context);
export const DELETE: Handlers["DELETE"] = (request, context) => route().DELETE(request, context);
