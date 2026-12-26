"use client";

import { useEffect, useMemo, useState } from "react";
import { LifeBuoy, Loader2, Send } from "lucide-react";
import { useToastStore } from "@/store/useToastStore";
import {
  replySupportTicket,
  subscribeAllTickets,
  subscribeTicketMessages,
  updateSupportTicketStatus,
} from "@/lib/support";
import type {
  SupportCategory,
  SupportMessage,
  SupportStatus,
  SupportTicket,
} from "@/types/database";

const CATEGORY_LABELS: Record<SupportCategory, string> = {
  order: "طلب",
  payment: "مالية/كاش",
  account: "حساب",
  restaurant: "مطعم",
  other: "أخرى",
};

const STATUS_LABELS: Record<SupportStatus, string> = {
  open: "مفتوحة",
  in_progress: "قيد المعالجة",
  resolved: "تم الحل",
  closed: "مغلقة",
};

const STATUS_CLASSES: Record<SupportStatus, string> = {
  open: "bg-amber-500/15 text-amber-500",
  in_progress: "bg-primary/15 text-primary",
  resolved: "bg-emerald-500/15 text-emerald-500",
  closed: "bg-foreground/10 text-foreground-muted",
};

function formatTime(ms?: number) {
  if (!ms) return "";
  return new Date(ms).toLocaleString("ar-EG", {
    dateStyle: "short",
    timeStyle: "short",
  });
}

export function SupportTab() {
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [messages, setMessages] = useState<SupportMessage[]>([]);
  const [filter, setFilter] = useState<"all" | SupportStatus>("open");
  const [reply, setReply] = useState("");
  const [sending, setSending] = useState(false);
  const [statusBusy, setStatusBusy] = useState(false);

  useEffect(() => subscribeAllTickets(setTickets), []);
  useEffect(() => {
    if (!selectedId) {
      setMessages([]);
      return;
    }
    setMessages([]);
    return subscribeTicketMessages(selectedId, setMessages);
  }, [selectedId]);

  const filtered = useMemo(() => {
    if (filter === "all") return tickets;
    if (filter === "open") return tickets.filter((t) => t.status === "open" || t.status === "in_progress");
    return tickets.filter((t) => t.status === filter);
  }, [tickets, filter]);

  const selected = tickets.find((t) => t.id === selectedId) || null;
  const openCount = tickets.filter((t) => t.status === "open" || t.status === "in_progress").length;

  const handleReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedId || !reply.trim()) return;
    setSending(true);
    const result = await replySupportTicket(selectedId, reply.trim());
    setSending(false);
    if (!result.ok) {
      useToastStore.getState().error(result.message || "تعذّر إرسال الرد");
      return;
    }
    setReply("");
  };

  const handleStatus = async (status: SupportStatus) => {
    if (!selectedId) return;
    setStatusBusy(true);
    const result = await updateSupportTicketStatus(selectedId, status);
    setStatusBusy(false);
    if (!result.ok) {
      useToastStore.getState().error(result.message || "تعذّر تحديث الحالة");
      return;
    }
    useToastStore.getState().success(`أصبحت الحالة: ${STATUS_LABELS[status]}`);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-bold text-primary">
            <LifeBuoy className="size-5" /> مركز الدعم والشكاوى
          </h2>
          <p className="mt-1 text-xs text-foreground-muted">
            {openCount} تذكرة مفتوحة/قيد المعالجة من أصل {tickets.length}.
          </p>
        </div>
        <select
          value={filter}
          onChange={(e) => setFilter(e.target.value as typeof filter)}
          className="rounded-xl border border-glass-border bg-secondary px-3 py-2 text-xs text-foreground"
        >
          <option value="open">المفتوحة</option>
          <option value="all">الكل</option>
          <option value="resolved">تم الحل</option>
          <option value="closed">المغلقة</option>
        </select>
      </div>

      <div className="grid gap-4 lg:grid-cols-[340px_1fr]">
        <div className="space-y-2">
          {filtered.map((ticket) => (
            <button
              key={ticket.id}
              type="button"
              onClick={() => setSelectedId(ticket.id)}
              className={`w-full rounded-2xl border p-3 text-right transition ${
                selectedId === ticket.id
                  ? "border-primary bg-primary/10"
                  : "border-glass-border bg-secondary/40 hover:border-primary/40"
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <p className="min-w-0 truncate text-sm font-bold">{ticket.subject}</p>
                <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${STATUS_CLASSES[ticket.status]}`}>
                  {STATUS_LABELS[ticket.status]}
                </span>
              </div>
              <p className="mt-1 text-[11px] text-foreground-muted">
                {ticket.userName || ticket.userId.slice(0, 6)} · {CATEGORY_LABELS[ticket.category]}
                {ticket.priority === "high" && <span className="text-danger"> · عاجل</span>}
              </p>
              <p className="mt-1 line-clamp-1 text-[11px] text-foreground-muted">
                {ticket.lastMessage || "—"}
              </p>
              <p className="mt-1 text-[10px] text-foreground-muted">{formatTime(ticket.lastMessageAt || ticket.createdAt)}</p>
            </button>
          ))}
          {filtered.length === 0 && (
            <div className="glass rounded-2xl p-8 text-center text-sm text-foreground-muted">
              لا توجد تذاكر في هذا التصنيف.
            </div>
          )}
        </div>

        {!selected ? (
          <div className="glass flex min-h-[280px] items-center justify-center rounded-2xl p-8 text-center text-sm text-foreground-muted">
            اختر تذكرة لعرض المحادثة والرد.
          </div>
        ) : (
          <div className="glass flex min-h-[420px] flex-col rounded-2xl p-4">
            <div className="border-b border-glass-border pb-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="text-base font-bold">{selected.subject}</h3>
                  <p className="mt-1 text-[11px] text-foreground-muted">
                    {selected.userName || selected.userId} · {CATEGORY_LABELS[selected.category]} · {formatTime(selected.createdAt)}
                  </p>
                  {selected.orderId && (
                    <p className="mt-1 font-mono text-[11px] text-primary">
                      طلب #{selected.orderId.slice(-6)}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap gap-1">
                  {(["open", "in_progress", "resolved", "closed"] as SupportStatus[]).map((status) => (
                    <button
                      key={status}
                      type="button"
                      disabled={statusBusy || selected.status === status}
                      onClick={() => handleStatus(status)}
                      className={`rounded-lg px-2.5 py-1 text-[10px] font-bold disabled:opacity-50 ${
                        selected.status === status
                          ? STATUS_CLASSES[status]
                          : "bg-secondary text-foreground-muted"
                      }`}
                    >
                      {STATUS_LABELS[status]}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="my-3 flex-1 space-y-2 overflow-y-auto">
              {messages.map((m) => {
                const fromSupport = m.senderRole === "admin" || m.senderRole === "system";
                return (
                  <div
                    key={m.id}
                    className={`rounded-xl p-3 text-sm ${
                      fromSupport ? "me-8 bg-primary/10" : "ms-8 bg-secondary"
                    }`}
                  >
                    <p className="mb-1 text-[10px] font-bold text-foreground-muted">
                      {fromSupport ? "الدعم" : m.senderName || "الزبون"} · {formatTime(m.createdAt)}
                    </p>
                    <p className="whitespace-pre-wrap break-words leading-6">{m.body}</p>
                  </div>
                );
              })}
              {messages.length === 0 && (
                <p className="py-6 text-center text-xs text-foreground-muted">جارٍ تحميل المحادثة…</p>
              )}
            </div>

            <form onSubmit={handleReply} className="flex gap-2 border-t border-glass-border pt-3">
              <input
                value={reply}
                onChange={(e) => setReply(e.target.value)}
                maxLength={2000}
                placeholder="ردّك على الزبون…"
                className="min-w-0 flex-1 rounded-xl border border-glass-border bg-secondary p-2.5 text-sm text-foreground"
              />
              <button
                type="submit"
                disabled={sending || !reply.trim()}
                className="flex items-center gap-1 rounded-xl bg-primary px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
              >
                {sending ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
                إرسال
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
