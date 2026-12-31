import { isNameless } from "@/lib/phone";

/**
 * A customer in a list of orders: the name with the phone numbers under it. A
 * customer without a name is listed by the first number, which then isn't
 * shown twice.
 */
export function CustomerName({ name, phone, phone2 }: { name: string | null; phone: string | null; phone2?: string }) {
  const under = [isNameless({ name, phone }) ? null : phone, phone2].filter((p): p is string => Boolean(p));
  return (
    <>
      <p className="font-medium">{name}</p>
      {under.map((p) => (
        <p key={p} className="font-mono text-xs text-muted-foreground">
          {p}
        </p>
      ))}
    </>
  );
}
