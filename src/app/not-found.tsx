import Link from "next/link";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <div className="flex min-h-[60vh] items-center justify-center px-4">
      <div className="max-w-md rounded-2xl border bg-card p-8 text-center">
        <h2 className="text-lg font-bold">Not found</h2>
        <p className="mt-2 text-sm text-muted-foreground">This page does not exist, or you do not have access to it.</p>
        <Button asChild className="mt-5">
          <Link href="/">Go to my home page</Link>
        </Button>
      </div>
    </div>
  );
}
