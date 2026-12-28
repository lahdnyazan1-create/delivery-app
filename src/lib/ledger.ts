import { getFunctions, httpsCallable } from "firebase/functions";
import app from "./firebase";
import { extractErrorMessage } from "./orders";

const FUNCTIONS_REGION = "europe-west1";
const functionsRegional = getFunctions(app, FUNCTIONS_REGION);

export type LedgerPartyKind = "restaurant" | "courier" | "platform";

export interface PartyStatementEntry {
  entryId: string;
  type: string;
  amount: number;
  credit: number;
  debit: number;
  orderId: string | null;
  restaurantId: string | null;
  courierId: string | null;
  corrects: string | null;
  reason: string | null;
  createdAt: number | null;
  actorId: string | null;
}

export interface PartyStatement {
  partyKind: LedgerPartyKind;
  partyId: string;
  from: number;
  to: number;
  entries: PartyStatementEntry[];
  disputes: Record<string, { status: string; reason: string | null }>;
  summary: {
    credit: number;
    debit: number;
    corrections: number;
    net: number;
    pageCount: number;
  };
  balance: Record<string, number>;
  hasMore: boolean;
  nextCursor: string | null;
}

const statementFn = httpsCallable<
  {
    partyKind: LedgerPartyKind;
    partyId: string;
    from?: number;
    to?: number;
    limit?: number;
    cursor?: string;
  },
  PartyStatement & { ok: boolean }
>(functionsRegional, "getPartyStatement");

const correctionFn = httpsCallable<
  {
    originalEntryId: string;
    amount: number;
    reason: string;
    operationKey?: string;
    applyToBalance?: boolean;
  },
  {
    ok: boolean;
    duplicate: boolean;
    correctionId: string;
    amount: number;
    balanceAfter: number | null;
  }
>(functionsRegional, "postLedgerCorrection");

const disputeFn = httpsCallable<
  {
    entryId: string;
    action: "open" | "resolve";
    reason?: string;
    resolution?: "accepted" | "rejected";
  },
  { ok: boolean; status: string; duplicate: boolean }
>(functionsRegional, "setPayableDispute");

export async function getPartyStatement(params: {
  partyKind: LedgerPartyKind;
  partyId: string;
  from?: number;
  to?: number;
  limit?: number;
  cursor?: string;
}): Promise<{ ok: true; statement: PartyStatement } | { ok: false; message: string }> {
  try {
    const res = await statementFn(params);
    return { ok: true, statement: res.data as PartyStatement };
  } catch (error: unknown) {
    return { ok: false, message: extractErrorMessage(error, "تعذّر تحميل كشف الحساب") };
  }
}

export async function postLedgerCorrection(params: {
  originalEntryId: string;
  amount: number;
  reason: string;
  operationKey?: string;
  applyToBalance?: boolean;
}): Promise<
  { ok: true; correctionId: string; duplicate: boolean; balanceAfter: number | null } | { ok: false; message: string }
> {
  try {
    const res = await correctionFn(params);
    return {
      ok: true,
      correctionId: res.data.correctionId,
      duplicate: Boolean(res.data.duplicate),
      balanceAfter: res.data.balanceAfter ?? null,
    };
  } catch (error: unknown) {
    return { ok: false, message: extractErrorMessage(error, "تعذّر تسجيل القيد التصحيحي") };
  }
}

export async function setPayableDispute(params: {
  entryId: string;
  action: "open" | "resolve";
  reason?: string;
  resolution?: "accepted" | "rejected";
}): Promise<{ ok: true; status: string } | { ok: false; message: string }> {
  try {
    const res = await disputeFn(params);
    return { ok: true, status: res.data.status };
  } catch (error: unknown) {
    return { ok: false, message: extractErrorMessage(error, "تعذّر تحديث النزاع") };
  }
}
