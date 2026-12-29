"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ChevronDown,
  ChevronUp,
  LifeBuoy,
  Loader2,
  MessageCircle,
  Phone,
  Send,
  Ticket,
} from "lucide-react";
import { AppShell } from "@/components/layout/AppShell";
import { fetchPlatformSettings } from "@/lib/platformSettings";
import { SUPPORT_WHATSAPP, whatsappUrl } from "@/lib/contact";
import type { PlatformSettings } from "@/types/database";
import { useAppStore } from "@/store/useAppStore";
import { useToastStore } from "@/store/useToastStore";
import {
  createSupportTicket,
  replySupportTicket,
  subscribeMyTickets,
  subscribeTicketMessages,
} from "@/lib/support";
import type {
  SupportCategory,
  SupportMessage,
  SupportStatus,
  SupportTicket,
} from "@/types/database";

const CATEGORY_LABELS: Record<SupportCategory, string> = {
  order: "مشكلة في طلب",
  payment: "مشكلة مالية/كاش",
  account: "حساب أو تسجيل",
  restaurant: "مطعم أو طبق",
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

export default function SupportPage() {
  const { user, isAuthenticated, orders } = useAppStore();
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [messages, setMessages] = useState<SupportMessage[]>([]);
  const [category, setCategory] = useState<SupportCategory>("order");
  const [orderId, setOrderId] = useState("");
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [reply, setReply] = useState("");
  const [creating, setCreating] = useState(false);
  const [sending, setSending] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [settings, setSettings] = useState<PlatformSettings | null>(null);

  const selectedTicket = useMemo(
    () => tickets.find((t) => t.id === selectedId) || null,
    [tickets, selectedId],
  );

  useEffect(() => {
    fetchPlatformSettings().then(setSettings);
  }, []);

  useEffect(() => {
    if (!user?.uid) return;
    return subscribeMyTickets(user.uid, (list) => {
      setTickets(list);
      setSelectedId((current) => current || list[0]?.id || null);
    });
  }, [user?.uid]);

  useEffect(() => {
    if (!selectedId || !isAuthenticated) return;
    setMessages([]);
    return subscribeTicketMessages(selectedId, setMessages);
  }, [selectedId, isAuthenticated]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subject.trim() || !message.trim()) {
      useToastStore.getState().error("اكتب عنوان المشكلة وتفاصيلها");
      return;
    }
    setCreating(true);
    const result = await createSupportTicket({
      category,
      subject: subject.trim(),
      message: message.trim(),
      orderId: orderId || null,
    });
    setCreating(false);
    if (!result.ok) {
      useToastStore.getState().error(result.message || "تعذّر إنشاء التذكرة");
      return;
    }
    useToastStore.getState().success("تم إنشاء التذكرة — سيرد عليك الدعم قريباً");
    setSubject("");
    setMessage("");
    setOrderId("");
    setShowForm(false);
    if (result.ticketId) setSelectedId(result.ticketId);
  };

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

  if (!isAuthenticated) {
    return (
      <AppShell>
        <div className="glass rounded-2xl p-8 text-center">
          <LifeBuoy className="mx-auto size-10 text-primary" />
          <p className="mt-3 text-sm font-bold">سجّل الدخول لفتح تذكرة دعم</p>
          <Link
            href="/login?next=/support"
            className="mt-4 inline-flex rounded-xl bg-primary px-4 py-2.5 text-xs font-bold text-white"
          >
            تسجيل الدخول
          </Link>
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell>
      <div className="mb-5 flex items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-extrabold">
            <LifeBuoy className="size-6 text-primary" /> الدعم والشكاوى
          </h1>
          <p className="mt-1 text-xs text-foreground-muted">
            تذكرة موثّقة ومتابعة كاملة — بدل رسائل تضيع في واتساب.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowForm((v) => !v)}
          className="shrink-0 rounded-xl bg-primary px-4 py-2.5 text-xs font-bold text-white"
        >
          {showForm ? "إغلاق" : "+ تذكرة جديدة"}
        </button>
      </div>

      {(() => {
        const whatsappNumber = settings?.supportWhatsapp || SUPPORT_WHATSAPP;
        const wa = whatsappUrl(
          whatsappNumber,
          "مرحباً، أحتاج مساعدة في تطبيق دُغْري",
        );
        return (
          <div className="mb-4 flex flex-wrap gap-2">
            {settings?.supportPhone && (
              <a
                href={`tel:${settings.supportPhone}`}
                className="flex flex-1 items-center justify-center gap-2 rounded-xl border border-glass-border bg-secondary py-2.5 text-xs font-bold text-foreground"
              >
                <Phone className="size-4" /> اتصال بالدعم
              </a>
            )}
            {wa && (
              <a
                href={wa}
                target="_blank"
                rel="noopener noreferrer"
                className="flex flex-1 items-center justify-center gap-2 rounded-xl border border-emerald-600/30 bg-emerald-500/10 py-2.5 text-xs font-bold text-emerald-500"
              >
                <MessageCircle className="size-4" /> واتساب الدعم
              </a>
            )}
          </div>
        );
      })()}

      {(showForm || tickets.length === 0) && (
        <form onSubmit={handleCreate} className="glass mb-5 space-y-3 rounded-2xl p-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-xs font-bold text-foreground-muted">
              التصنيف
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as SupportCategory)}
                className="mt-1 w-full rounded-xl border border-glass-border bg-secondary p-2.5 text-sm text-foreground"
              >
                {Object.entries(CATEGORY_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
            </label>
            <label className="block text-xs font-bold text-foreground-muted">
              ربط بطلب (اختياري)
              <select
                value={orderId}
                onChange={(e) => setOrderId(e.target.value)}
                className="mt-1 w-full rounded-xl border border-glass-border bg-secondary p-2.5 text-sm text-foreground"
              >
                <option value="">بدون طلب</option>
                {orders.slice(0, 20).map((o) => (
                  <option key={o.id} value={o.id}>
                    #{o.id.slice(-6)} · {o.restaurantName}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="block text-xs font-bold text-foreground-muted">
            العنوان
            <input
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              maxLength={120}
              placeholder="مثال: طلب متأخر عن الموعد"
              className="mt-1 w-full rounded-xl border border-glass-border bg-secondary p-2.5 text-sm text-foreground"
            />
          </label>
          <label className="block text-xs font-bold text-foreground-muted">
            التفاصيل
            <textarea
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              maxLength={2000}
              rows={4}
              placeholder="اشرح المشكلة وما تتوقعه من الحل…"
              className="mt-1 w-full resize-y rounded-xl border border-glass-border bg-secondary p-2.5 text-sm text-foreground"
            />
          </label>
          <button
            type="submit"
            disabled={creating}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-primary py-3 text-sm font-bold text-white disabled:opacity-60"
          >
            {creating ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
            {creating ? "جارٍ الإرسال…" : "إرسال التذكرة"}
          </button>
        </form>
      )}

      <div className="space-y-3">
        {tickets.map((ticket) => {
          const expanded = selectedId === ticket.id;
          return (
            <div key={ticket.id} className="glass overflow-hidden rounded-2xl">
              <button
                type="button"
                onClick={() => setSelectedId(expanded ? null : ticket.id)}
                className="flex w-full items-start justify-between gap-3 p-4 text-right"
              >
                <div className="min-w-0">
                  <p className="flex items-center gap-2 text-sm font-bold">
                    <Ticket className="size-4 shrink-0 text-primary" />
                    <span className="truncate">{ticket.subject}</span>
                  </p>
                  <p className="mt-1 text-[11px] text-foreground-muted">
                    {CATEGORY_LABELS[ticket.category]} · {formatTime(ticket.createdAt)}
                  </p>
                  {ticket.lastMessage && (
                    <p className="mt-1 line-clamp-1 text-xs text-foreground-muted">
                      {ticket.lastMessage}
                    </p>
                  )}
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <span className={`rounded-full px-2 py-1 text-[10px] font-bold ${STATUS_CLASSES[ticket.status]}`}>
                    {STATUS_LABELS[ticket.status]}
                  </span>
                  {expanded ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
                </div>
              </button>

              {expanded && (
                <div className="border-t border-glass-border p-4">
                  <div className="mb-3 max-h-80 space-y-2 overflow-y-auto">
                    {messages.map((m) => {
                      const admin = m.senderRole === "admin" || m.senderRole === "system";
                      return (
                        <div
                          key={m.id}
                          className={`rounded-xl p-3 text-sm ${
                            admin
                              ? "me-6 bg-primary/10 text-foreground"
                              : "ms-6 bg-secondary text-foreground"
                          }`}
                        >
                          <p className="mb-1 text-[10px] font-bold text-foreground-muted">
                            {admin ? "الدعم" : "أنت"} · {formatTime(m.createdAt)}
                          </p>
                          <p className="whitespace-pre-wrap break-words leading-6">{m.body}</p>
                        </div>
                      );
                    })}
                    {messages.length === 0 && (
                      <p className="py-3 text-center text-xs text-foreground-muted">جارٍ تحميل المحادثة…</p>
                    )}
                  </div>

                  {ticket.status !== "closed" && (
                    <form onSubmit={handleReply} className="flex gap-2">
                      <input
                        value={reply}
                        onChange={(e) => setReply(e.target.value)}
                        maxLength={2000}
                        placeholder="اكتب ردك…"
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
                  )}
                  {ticket.status === "closed" && (
                    <p className="rounded-xl bg-foreground/5 p-3 text-center text-xs text-foreground-muted">
                      التذكرة مغلقة — افتح تذكرة جديدة إن استمرت المشكلة.
                    </p>
                  )}
                </div>
              )}
            </div>
          );
        })}
        {tickets.length === 0 && !showForm && (
          <div className="glass rounded-2xl p-8 text-center">
            <LifeBuoy className="mx-auto size-9 text-foreground-muted opacity-50" />
            <p className="mt-2 text-sm font-bold">لا توجد تذاكر بعد</p>
            <p className="mt-1 text-xs text-foreground-muted">افتح تذكرة وسيصلك رد موثّق هنا.</p>
          </div>
        )}
      </div>
    </AppShell>
  );
}
