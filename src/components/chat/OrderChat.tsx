// src/components/chat/OrderChat.tsx
// ============================================================================
// ✅ محادثة محصورة بالطلب (order-scoped chat) — Firestore فقط، بلا أي خدمة مدفوعة.
//    • القراءة: فقط مشاركو الطلب (العميل/المندوب المسند/المطعم/الإدارة) حسب القواعد.
//    • الكتابة: عبر sendOrderMessage فقط (حدّ معدّل + تحقق من الصلاحية والطول).
//    • تختفي كلياً إذا كانت الميزة معطّلة أو الطلب مغلقاً.
// ============================================================================
"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { collection, limit, onSnapshot, orderBy, query } from "firebase/firestore";
import { getFunctions, httpsCallable } from "firebase/functions";
import app, { db } from "@/lib/firebase";
import { useAppStore } from "@/store/useAppStore";
import { MessageCircle, Send, Loader2, X, Info } from "lucide-react";

interface ChatMessage {
  id: string;
  senderId: string;
  senderRole: "customer" | "courier" | "vendor" | "admin";
  text: string;
  createdAt: number;
}

const ROLE_LABELS: Record<ChatMessage["senderRole"], string> = {
  customer: "العميل",
  courier: "المندوب",
  vendor: "المطعم",
  admin: "الإدارة",
};

const sendMessageFn = httpsCallable<{ orderId: string; text: string }, { ok: boolean }>(
  getFunctions(app, "europe-west1"),
  "sendOrderMessage",
);

export function OrderChat({
  orderId,
  enabled,
  closed,
  title = "محادثة الطلب",
  maxLength = 500,
}: {
  orderId: string;
  enabled: boolean;
  closed: boolean;
  title?: string;
  /** أقصى طول رسالة كما هو مضبوط في إعدادات الإدارة (الخادم يفرضه أيضاً). */
  maxLength?: number;
}) {
  const { user } = useAppStore();
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open || !enabled) return;
    const q = query(
      collection(db, "orders", orderId, "messages"),
      orderBy("createdAt", "asc"),
      limit(60),
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        setMessages(
          snap.docs.map((d) => {
            const v = d.data();
            return {
              id: d.id,
              senderId: String(v.senderId || ""),
              senderRole: (v.senderRole || "customer") as ChatMessage["senderRole"],
              text: String(v.text || ""),
              createdAt: v.createdAt?.toMillis?.() || 0,
            };
          }),
        );
      },
      () => setError("تعذّر تحميل الرسائل"),
    );
    return () => unsub();
  }, [open, enabled, orderId]);

  useEffect(() => {
    if (open) listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [messages, open]);

  const canSend = useMemo(
    () => Boolean(user) && !closed && draft.trim().length > 0 && !sending,
    [user, closed, draft, sending],
  );

  if (!enabled) return null;

  const submit = async () => {
    if (!canSend) return;
    setSending(true);
    setError("");
    try {
      await sendMessageFn({ orderId, text: draft.trim() });
      setDraft("");
    } catch (e) {
      const message = (e as { message?: string })?.message || "تعذّر إرسال الرسالة";
      setError(message.replace(/^FirebaseError:\s*/i, ""));
    } finally {
      setSending(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="no-select touch-target flex w-full items-center justify-center gap-2 rounded-2xl bg-secondary py-2.5 text-xs font-bold text-foreground-muted"
      >
        <MessageCircle className="size-4" /> {title}
      </button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-end bg-black/60 sm:items-center sm:justify-center" dir="rtl">
          <div className="glass flex h-[75vh] w-full max-w-md flex-col rounded-t-3xl sm:h-[70vh] sm:rounded-3xl">
            <div className="flex items-center justify-between border-b border-glass-border p-3">
              <p className="flex items-center gap-1.5 text-sm font-bold">
                <MessageCircle className="size-4 text-primary" /> {title}
              </p>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="no-select flex size-9 items-center justify-center rounded-xl text-foreground-muted"
                aria-label="إغلاق المحادثة"
              >
                <X className="size-4" />
              </button>
            </div>

            <div ref={listRef} className="flex-1 space-y-2 overflow-y-auto p-3">
              {messages.length === 0 ? (
                <p className="mt-8 text-center text-xs text-foreground-muted">
                  لا رسائل بعد — اكتب أول رسالة بخصوص هذا الطلب.
                </p>
              ) : (
                messages.map((message) => {
                  const mine = message.senderId === user?.uid;
                  return (
                    <div key={message.id} className={`flex ${mine ? "justify-start" : "justify-end"}`}>
                      <div
                        className={`max-w-[80%] rounded-2xl px-3 py-2 text-xs leading-relaxed ${
                          mine ? "bg-primary text-white" : "bg-secondary text-foreground"
                        }`}
                      >
                        {!mine && (
                          <p className="mb-0.5 text-[10px] font-bold opacity-70">{ROLE_LABELS[message.senderRole]}</p>
                        )}
                        <p className="whitespace-pre-wrap break-words">{message.text}</p>
                        <p className={`mt-1 text-[9px] ${mine ? "text-white/70" : "text-foreground-muted"}`}>
                          {message.createdAt
                            ? new Date(message.createdAt).toLocaleTimeString("ar", { hour: "2-digit", minute: "2-digit" })
                            : ""}
                        </p>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div className="border-t border-glass-border p-3">
              {error && <p className="mb-2 text-[10px] font-bold text-danger">{error}</p>}
              {closed ? (
                <p className="rounded-xl bg-secondary px-3 py-2 text-center text-[11px] text-foreground-muted">
                  أُغلقت المحادثة لأن الطلب انتهى.
                </p>
              ) : (
                <>
                  <div className="flex items-end gap-2">
                    <textarea
                      value={draft}
                      onChange={(e) => setDraft(e.target.value.slice(0, maxLength))}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.shiftKey) {
                          e.preventDefault();
                          submit();
                        }
                      }}
                      rows={1}
                      placeholder="اكتب رسالة…"
                      className="max-h-24 min-h-10 flex-1 resize-none rounded-xl border border-glass-border bg-secondary px-3 py-2.5 text-xs outline-none"
                      aria-label="نص الرسالة"
                    />
                    <button
                      type="button"
                      onClick={submit}
                      disabled={!canSend}
                      className="no-select flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary text-white disabled:opacity-50"
                      aria-label="إرسال"
                    >
                      {sending ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
                    </button>
                  </div>
                  <p className="mt-1.5 flex items-start gap-1 text-[9px] text-foreground-muted">
                    <Info className="mt-0.5 size-2.5 shrink-0" />
                    للاستفسارات المتعلقة بالطلب فقط — لا تشارك بياناتك البنكية أو كلمات المرور.
                    (الحد: {maxLength} حرف، وتُغلق المحادثة عند انتهاء الطلب)
                  </p>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
