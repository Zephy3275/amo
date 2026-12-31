import type { NextRequest } from "next/server";
import { authorize } from "@/lib/auth";
import { createClient } from "@/lib/db/server";
import { readPhoto } from "@/lib/photos";

// The picture of a customer's shop, for the people who may see that customer:
// the row is read as the signed-in user, so the database's rules decide. A new
// picture gets a new address, so the browser may keep this one.
export async function GET(_request: NextRequest, ctx: RouteContext<"/api/photos/[customer]/[file]">) {
  const auth = await authorize("owner", "manager", "staff_sales");
  if (!auth.ok) return new Response(auth.error, { status: 403 });
  const { customer, file } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/.test(customer) || !/^[a-z0-9]+\.(jpg|png|webp)$/.test(file)) return new Response("Not found", { status: 404 });

  const db = await createClient();
  const { data } = await db.from("customers").select("photo").eq("id", customer).maybeSingle();
  const place = `customers/${customer}/${file}`;
  if (data?.photo !== place) return new Response("Not found", { status: 404 });

  let photo: Awaited<ReturnType<typeof readPhoto>>;
  try {
    photo = await readPhoto(place);
  } catch (error) {
    console.error("[photos]", error instanceof Error ? error.message : error);
    return new Response("The photo could not be read", { status: 502 });
  }
  if (!photo) return new Response("Not found", { status: 404 });
  return new Response(photo.body, {
    headers: {
      "Content-Type": photo.type,
      "Cache-Control": "private, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
