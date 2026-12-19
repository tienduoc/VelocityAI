"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronsUpDown, Building2, Loader2 } from "lucide-react";

import { authClient } from "@/lib/auth-client";
import { trpc } from "@/trpc/client";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

function renderOrgStatusIndicator(orgId: string, currentOrgId?: string, switchingOrgId?: string | null) {
  if (switchingOrgId === orgId) {
    return <Loader2 className="ml-auto size-3.5 shrink-0 animate-spin text-primary" />;
  }
  if (orgId === currentOrgId) {
    return <span className="ml-auto font-mono text-[10px] uppercase tracking-wider text-primary">active</span>;
  }
  return null;
}

export function OrgSwitcher() {
  const router = useRouter();
  const utils = trpc.useUtils();
  const { data: orgs = [] } = trpc.org.list.useQuery();
  const { data: current } = trpc.org.current.useQuery();
  const [switching, setSwitching] = useState<string | null>(null);

  async function switchOrg(organizationId: string) {
    if (organizationId === current?.id || switching) return;
    setSwitching(organizationId);
    try {
      // Persist the new active org onto the server session.
      await authClient.organization.setActive({ organizationId });
      // Every org-scoped tRPC query (org.current, projects, features, tasks,
      // reviews, …) is now stale — router.refresh() alone only
      // re-renders server components and leaves the React Query cache untouched.
      // Invalidate everything so the whole app refetches against the new org.
      await utils.invalidate();
      router.refresh();
    } finally {
      setSwitching(null);
    }
  }

  // Small-team setup: everyone gets one workspace on first sign-in and new
  // organizations can't be created from the UI. Show a plain label unless the
  // user belongs to more than one org (e.g. they accepted an invite).
  if (orgs.length <= 1) {
    return (
      <div className="flex w-full items-center gap-2 border border-border bg-foreground/2 px-3 py-2">
        <div className="grid size-6 shrink-0 place-items-center bg-primary/15 text-primary">
          <Building2 className="size-3.5" />
        </div>
        <span className="flex-1 truncate text-xs font-medium text-foreground">
          {current?.name ?? "Workspace"}
        </span>
      </div>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="flex w-full items-center gap-2 border border-border bg-foreground/2 px-3 py-2 text-left transition-colors hover:bg-foreground/6 focus:outline-none">
        <div className="grid size-6 shrink-0 place-items-center bg-primary/15 text-primary">
          <Building2 className="size-3.5" />
        </div>
        <span className="flex-1 truncate text-xs font-medium text-foreground">
          {current?.name ?? "Select org"}
        </span>
        <ChevronsUpDown className="size-3.5 shrink-0 text-muted-foreground" />
      </DropdownMenuTrigger>

      <DropdownMenuContent align="start" className="w-52 border-border bg-popover">
        {orgs.map((org) => (
          <DropdownMenuItem
            key={org.id}
            // Keep the menu open while the switch is in flight so the spinner is visible.
            onSelect={(event) => {
              event.preventDefault();
              void switchOrg(org.id);
            }}
            disabled={!!switching}
            className={`text-sm ${org.id === current?.id ? "text-primary" : "text-muted-foreground"} cursor-pointer`}
          >
            <Building2 className="mr-2 size-4 shrink-0" />
            <span className="truncate">{org.name}</span>
            {renderOrgStatusIndicator(org.id, current?.id, switching)}
          </DropdownMenuItem>
        ))}

      </DropdownMenuContent>
    </DropdownMenu>
  );
}
