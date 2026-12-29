// src/lib/support.ts
// كل الكتابة عبر Cloud Functions؛ هذه الطبقة للقراءة والاشتراك والاستدعاء فقط.

import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  where,
  type Unsubscribe,
} from "firebase/firestore";
import { getFunctions, httpsCallable } from "firebase/functions";
import app, { db } from "./firebase";
import type {
  SupportCategory,
  SupportMessage,
  SupportStatus,
  SupportTicket,
} from "@/types/database";

const functionsRegional = getFunctions(app, "europe-west1");

const createTicketFn = httpsCallable<
  { category: SupportCategory; subject: string; message: string; orderId?: string | null },
  { ok: boolean; ticketId: string }
>(functionsRegional, "createSupportTicket");

const replyTicketFn = httpsCallable<
  { ticketId: string; message: string },
  { ok: boolean; messageId: string }
>(functionsRegional, "replySupportTicket");

const updateStatusFn = httpsCallable<
  { ticketId: string; status: SupportStatus },
  { ok: boolean }
>(functionsRegional, "updateSupportTicketStatus");

function errMsg(error: any, fallback: string) {
  return error?.message || fallback;
}

export async function createSupportTicket(params: {
  category: SupportCategory;
  subject: string;
  message: string;
  orderId?: string | null;
}): Promise<{ ok: boolean; ticketId?: string; message?: string }> {
  try {
    const res = await createTicketFn(params);
    return { ok: true, ticketId: res.data.ticketId };
  } catch (e: any) {
    return { ok: false, message: errMsg(e, "تعذّر إنشاء التذكرة") };
  }
}

export async function replySupportTicket(
  ticketId: string,
  message: string,
): Promise<{ ok: boolean; message?: string }> {
  try {
    await replyTicketFn({ ticketId, message });
    return { ok: true };
  } catch (e: any) {
    return { ok: false, message: errMsg(e, "تعذّر إرسال الرد") };
  }
}

export async function updateSupportTicketStatus(
  ticketId: string,
  status: SupportStatus,
): Promise<{ ok: boolean; message?: string }> {
  try {
    await updateStatusFn({ ticketId, status });
    return { ok: true };
  } catch (e: any) {
    return { ok: false, message: errMsg(e, "تعذّر تحديث الحالة") };
  }
}

function mapTicket(docSnap: any): SupportTicket {
  const data = docSnap.data();
  return {
    id: docSnap.id,
    ...data,
    createdAt: data.createdAt?.toMillis?.() || data.createdAt || 0,
    updatedAt: data.updatedAt?.toMillis?.() || data.updatedAt || 0,
    lastMessageAt: data.lastMessageAt?.toMillis?.() || data.lastMessageAt || 0,
  } as SupportTicket;
}

function mapMessage(docSnap: any): SupportMessage {
  const data = docSnap.data();
  return {
    id: docSnap.id,
    ...data,
    createdAt: data.createdAt?.toMillis?.() || data.createdAt || 0,
  } as SupportMessage;
}

export function subscribeMyTickets(
  userId: string,
  callback: (tickets: SupportTicket[]) => void,
): Unsubscribe {
  return onSnapshot(
    query(
      collection(db, "supportTickets"),
      where("userId", "==", userId),
      orderBy("createdAt", "desc"),
      limit(30),
    ),
    (snap) => callback(snap.docs.map(mapTicket)),
    (error) => {
      console.error("Support tickets subscription error:", error);
      callback([]);
    },
  );
}

export function subscribeAllTickets(
  callback: (tickets: SupportTicket[]) => void,
): Unsubscribe {
  return onSnapshot(
    query(
      collection(db, "supportTickets"),
      orderBy("createdAt", "desc"),
      limit(100),
    ),
    (snap) => callback(snap.docs.map(mapTicket)),
    (error) => {
      console.error("Admin support tickets subscription error:", error);
      callback([]);
    },
  );
}

export function subscribeTicketMessages(
  ticketId: string,
  callback: (messages: SupportMessage[]) => void,
): Unsubscribe {
  return onSnapshot(
    query(
      collection(db, "supportTickets", ticketId, "messages"),
      orderBy("createdAt", "asc"),
      limit(200),
    ),
    (snap) => callback(snap.docs.map(mapMessage)),
    (error) => {
      console.error("Support messages subscription error:", error);
      callback([]);
    },
  );
}
