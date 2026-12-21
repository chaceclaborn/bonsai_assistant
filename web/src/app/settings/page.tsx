"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { LogOut, ShieldCheck } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { apiFetch } from "@/lib/api-client";
import { useAuth } from "@/lib/useAuth";

type Me = { id: string; email: string | null; displayName: string | null; role: string };

export default function SettingsPage() {
  const router = useRouter();
  const { user, loading, signOut } = useAuth();
  const [me, setMe] = useState<Me | null>(null);

  useEffect(() => {
    if (loading) return;
    if (!user) {
      router.replace("/login");
      return;
    }
    apiFetch<{ profile: Me }>("/api/me")
      .then((r) => setMe(r.profile))
      .catch(() => setMe(null));
  }, [user, loading, router]);

  return (
    <AppShell>
      <h1 className="mb-6 text-2xl font-semibold tracking-tight">Settings</h1>

      <Card className="rise-in py-5">
        <CardContent className="space-y-4">
          <div>
            <p className="text-muted-foreground text-xs">Signed in as</p>
            {loading ? (
              <Skeleton className="mt-1 h-5 w-48" />
            ) : (
              <p className="font-medium break-all">{user?.email ?? "—"}</p>
            )}
          </div>

          {me?.role === "admin" && (
            <Badge variant="live">
              <ShieldCheck />
              Admin
            </Badge>
          )}

          <Button variant="outline" className="w-full" onClick={signOut}>
            <LogOut />
            Sign out
          </Button>
        </CardContent>
      </Card>

      <p className="text-muted-foreground mt-6 text-center text-xs">
        Readings are only shown as live when a node has reported within 20 minutes.
      </p>
    </AppShell>
  );
}
