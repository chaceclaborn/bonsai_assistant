"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowUp } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, type PlantSummary } from "@/lib/api-client";
import { getAccessToken, isNativePlatform } from "@/lib/supabase/client";
import { useAuth } from "@/lib/useAuth";
import { cn } from "@/lib/utils";

type Msg = { role: "user" | "assistant"; content: string };

const SUGGESTIONS = [
  "Why are the tips of my juniper going brown?",
  "When should I repot?",
  "Is my watering schedule right for this substrate?",
];

export default function ChatPage() {
  const router = useRouter();
  const { user, loading } = useAuth();
  const [plants, setPlants] = useState<PlantSummary[]>([]);
  const [plantId, setPlantId] = useState<string | undefined>();
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (loading) return;
    if (!user) {
      router.replace("/login");
      return;
    }
    api
      .listPlants()
      .then((r) => {
        setPlants(r.plants);
        setPlantId((cur) => cur ?? r.plants[0]?.id);
      })
      .catch(() => {});
  }, [user, loading, router]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  async function send(text: string) {
    if (!text.trim() || busy) return;
    const history = messages;
    setMessages([...history, { role: "user", content: text }, { role: "assistant", content: "" }]);
    setInput("");
    setBusy(true);

    try {
      const headers: Record<string, string> = { "content-type": "application/json" };
      let url = "/api/chat";
      if (isNativePlatform()) {
        url = `${process.env.NEXT_PUBLIC_API_ORIGIN}/api/chat`;
        const token = await getAccessToken();
        if (token) headers.authorization = `Bearer ${token}`;
      }

      const res = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify({ message: text, plantId, history }),
      });

      if (!res.ok || !res.body) {
        const detail = res.status === 429 ? "You've hit today's chat limit." : `Request failed (${res.status}).`;
        setMessages((m) => [...m.slice(0, -1), { role: "assistant", content: detail }]);
        return;
      }

      // Stream tokens into the last message as they arrive.
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let acc = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        acc += decoder.decode(value, { stream: true });
        setMessages((m) => [...m.slice(0, -1), { role: "assistant", content: acc }]);
      }
    } catch (e) {
      setMessages((m) => [
        ...m.slice(0, -1),
        { role: "assistant", content: e instanceof Error ? e.message : "Something went wrong." },
      ]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppShell>
      <div className="mb-4 flex items-baseline justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">Ask</h1>
        {plants.length > 0 && (
          <select
            value={plantId}
            onChange={(e) => setPlantId(e.target.value)}
            className="border-input bg-card h-8 max-w-[45%] truncate rounded-md border px-2 text-sm outline-none focus-visible:border-ring"
          >
            {plants.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        )}
      </div>

      {messages.length === 0 && (
        <div className="rise-in mb-6">
          <p className="text-muted-foreground mb-3 text-sm">
            Answers use this tree&apos;s live readings and the last two weeks of history.
          </p>
          <div className="flex flex-col gap-2">
            {SUGGESTIONS.map((s) => (
              <button
                key={s}
                onClick={() => send(s)}
                className="border-border bg-card hover:border-primary/40 hover:bg-accent rounded-lg border px-3 py-2.5 text-left text-sm transition-colors"
              >
                {s}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="space-y-3">
        {messages.map((m, i) => (
          <div key={i} className={cn("flex", m.role === "user" ? "justify-end" : "justify-start")}>
            <div
              className={cn(
                "max-w-[85%] rounded-2xl px-3.5 py-2.5 text-sm whitespace-pre-wrap",
                m.role === "user"
                  ? "bg-primary text-primary-foreground rounded-br-sm"
                  : "bg-card border rounded-bl-sm shadow-card",
              )}
            >
              {m.content || <span className="text-muted-foreground">thinking…</span>}
            </div>
          </div>
        ))}
        <div ref={endRef} />
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          send(input);
        }}
        className="glass safe-area-bottom fixed inset-x-0 bottom-[3.75rem] z-30 border-t px-4 py-2.5"
      >
        <div className="mx-auto flex w-full max-w-2xl items-center gap-2">
          <Input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask about this tree…"
            disabled={busy}
          />
          <Button type="submit" size="icon" disabled={busy || !input.trim()} aria-label="Send">
            <ArrowUp />
          </Button>
        </div>
      </form>
    </AppShell>
  );
}
