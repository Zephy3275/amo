import { ExchangeRateDialog, ProductDialog } from "@/components/forms/catalog-dialogs";
import { FilterSelect, SearchInput } from "@/components/list-controls";
import { PageHeader } from "@/components/page-header";
import { FilterBar, TableCard } from "@/components/table-card";
import { requireRole } from "@/lib/auth";
import { fetchProductStock, param } from "@/lib/data";
import { FEATURES } from "@/lib/features";
import { createClient } from "@/lib/db/server";
import { formatDate, formatRate } from "@/lib/format";
import { ProductsTable, type ProductTableRow } from "./products-table";

export const metadata = { title: "Products" };

export default async function ProductsPage(props: PageProps<"/admin/products">) {
  const user = await requireRole("owner", "manager");
  const isOwner = user.profile.role === "owner";
  const sp = await props.searchParams;
  const q = param(sp.q).toLowerCase();
  const category = param(sp.category);

  const db = await createClient();
  const [productsRes, boxesRes, stock, facilitiesRes, costs, rateRes] = await Promise.all([
    db.from("products").select("*").order("name_en"),
    db.from("product_boxes").select("product_id, bottles, box_price").eq("active", true).order("bottles"),
    FEATURES.stock ? fetchProductStock(db) : Promise.resolve({ total: new Map<string, number>(), byFacility: new Map<string, { facilityId: string; qty: number }[]>() }),
    db.from("facilities").select("id, code, name"),
    // Owner only. For anyone else RLS returns no rows, and we do not even ask.
    isOwner
      ? db
          .from("product_costs")
          .select("product_id, cost_price, currency, effective_from")
          .order("effective_from", { ascending: false })
          .then((r) => r.data ?? [])
      : Promise.resolve([] as { product_id: string; cost_price: number; currency: string; effective_from: string }[]),
    db
      .from("exchange_rates")
      .select("khr_per_usd, note, created_at, author:profiles(full_name)")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  const rate = rateRes.data;
  if (productsRes.error) throw new Error(productsRes.error.message);

  const facilityById = new Map((facilitiesRes.data ?? []).map((f) => [f.id, f]));
  const latestCost = new Map<string, { cost: number; currency: string }>();
  for (const c of costs) if (!latestCost.has(c.product_id)) latestCost.set(c.product_id, { cost: Number(c.cost_price), currency: c.currency });

  const all = productsRes.data ?? [];
  const categories = [...new Set(all.map((p) => p.category))].sort();
  const filtered = all.filter(
    (p) =>
      (!category || p.category === category) &&
      (!q || [p.name_en, p.name_km ?? "", p.sku, p.category].some((s) => s.toLowerCase().includes(q))),
  );

  const rows: ProductTableRow[] = filtered.map((p) => ({
    product: {
      id: p.id,
      sku: p.sku,
      nameEn: p.name_en,
      nameKm: p.name_km,
      category: p.category,
      unit: p.unit,
      price: Number(p.sell_price),
      currency: p.currency,
      lowStockAt: Number(p.low_stock_at),
      active: p.active,
      packLitres: p.pack_litres == null ? null : Number(p.pack_litres),
      priceVaries: p.price_varies,
      boxes: (boxesRes.data ?? [])
        .filter((b) => b.product_id === p.id)
        .map((b) => ({ bottles: b.bottles, price: b.box_price == null ? null : Number(b.box_price) })),
    },
    updatedAt: p.updated_at,
    stock: stock.total.get(p.id) ?? 0,
    byFacility: (stock.byFacility.get(p.id) ?? [])
      .filter((f) => f.qty !== 0)
      .map((f) => ({ code: facilityById.get(f.facilityId)?.code ?? "?", name: facilityById.get(f.facilityId)?.name ?? "", qty: f.qty })),
    cost: latestCost.get(p.id)?.cost ?? null,
    costCurrency: latestCost.get(p.id)?.currency ?? null,
  }));

  const bulk = all.filter((p) => p.unit === "L").length;
  return (
    <>
      <PageHeader
        title="Products"
        subtitle={`${all.length} products · ${all.length - bulk} by the piece · ${bulk} by the litre`}
        actions={<ProductDialog categories={categories} isOwner={isOwner} />}
      />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3 text-sm">
        <div>
          <span className="font-medium">Exchange rate </span>
          {rate ? (
            <>
              <span className="num font-semibold">{formatRate(Number(rate.khr_per_usd))}</span>
              <span className="text-muted-foreground">
                {" "}
                · since {formatDate(rate.created_at)}
                {rate.author?.full_name ? ` by ${rate.author.full_name}` : ""}
                {rate.note ? ` · ${rate.note}` : ""}
              </span>
            </>
          ) : (
            <span className="text-amber-700">not set: each product can only be sold in its own currency</span>
          )}
          <p className="text-xs text-muted-foreground">
            Prices stay in each product&apos;s own currency; orders in the other currency convert them at this rate.
          </p>
        </div>
        <ExchangeRateDialog current={rate ? Number(rate.khr_per_usd) : null} />
      </div>
      <FilterBar>
        <SearchInput placeholder="Search by name, Khmer name, SKU or category…" className="flex-1" />
        <FilterSelect param="category" allLabel="All Categories" options={categories.map((c) => ({ value: c, label: c }))} />
        <span className="shrink-0 text-sm text-muted-foreground">{rows.length} results</span>
      </FilterBar>
      {isOwner ? (
        <p className="mb-3 text-xs text-muted-foreground">Cost and margin are visible to you because you are the owner. Managers never receive these numbers.</p>
      ) : null}
      <TableCard>
        <ProductsTable rows={rows} categories={categories} isOwner={isOwner} showStock={FEATURES.stock} />
      </TableCard>
    </>
  );
}
