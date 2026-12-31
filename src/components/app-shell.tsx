"use client";

import { MenuIcon } from "lucide-react";
import { useState } from "react";
import { Brand } from "@/components/brand";
import { type NavItem, NavLinks } from "@/components/nav-links";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";

// Sidebar layout from the prototype: white sidebar, black active item,
// signed-in user + log out at the bottom. Collapses to a sheet on mobile.
export function AppShell({
  label,
  items,
  footer,
  topRight,
  children,
}: {
  label: string;
  items: NavItem[];
  footer: React.ReactNode;
  topRight?: React.ReactNode;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex min-h-screen">
      <aside className="sticky top-0 hidden h-screen w-72 shrink-0 flex-col border-r bg-sidebar print:hidden lg:flex">
        <div className="border-b px-7 py-6">
          <Brand label={label} />
        </div>
        <div className="flex-1 overflow-y-auto px-4 py-5">
          <NavLinks items={items} />
        </div>
        <div className="border-t px-4 py-4">{footer}</div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex items-center justify-between border-b bg-sidebar px-4 py-3 print:hidden lg:hidden">
          <Sheet open={open} onOpenChange={setOpen}>
            <SheetTrigger asChild>
              <Button variant="ghost" size="icon" aria-label="Open menu">
                <MenuIcon />
              </Button>
            </SheetTrigger>
            <SheetContent side="left" className="w-72 p-0">
              <SheetHeader className="border-b px-6 py-5">
                <SheetTitle asChild>
                  <div>
                    <Brand label={label} />
                  </div>
                </SheetTitle>
              </SheetHeader>
              <div className="px-4 py-4">
                <NavLinks items={items} onNavigate={() => setOpen(false)} />
              </div>
              <div className="mt-auto border-t px-4 py-4">{footer}</div>
            </SheetContent>
          </Sheet>
          <Brand label={label} />
          <div className="flex min-w-9 justify-end">{topRight}</div>
        </header>
        {topRight ? <div className="hidden justify-end px-10 pt-6 print:hidden lg:flex">{topRight}</div> : null}
        <main className="w-full flex-1 px-4 py-6 sm:px-6 lg:px-10 lg:py-9">{children}</main>
      </div>
    </div>
  );
}
