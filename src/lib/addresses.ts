// src/lib/addresses.ts
// ============================================================================
// دفتر عناوين الزبون: CRUD على users/{uid}/addresses + العنوان الافتراضي.
// كل العمليات تمر بقواعد Firestore التي تمنع الوصول لعناوين مستخدم آخر.
// ============================================================================

import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from "firebase/firestore";
import { db } from "./firebase";
import type { SavedAddress } from "@/types/database";

export function formatSavedAddress(a: SavedAddress): string {
  return [
    a.governorate,
    a.town,
    a.neighborhood,
    a.street,
    a.landmark ? `قرب ${a.landmark}` : "",
    a.details,
  ]
    .filter(Boolean)
    .join("، ");
}

export async function fetchAddresses(uid: string): Promise<SavedAddress[]> {
  const snap = await getDocs(
    query(
      collection(db, "users", uid, "addresses"),
      orderBy("createdAt", "desc"),
      limit(50),
    ),
  );
  return snap.docs.map((d) => {
    const data = d.data();
    return {
      id: d.id,
      ...data,
      createdAt: data.createdAt?.toMillis?.() || data.createdAt,
      updatedAt: data.updatedAt?.toMillis?.() || data.updatedAt,
    } as SavedAddress;
  });
}

export async function createAddress(
  uid: string,
  address: Omit<SavedAddress, "id" | "createdAt" | "updatedAt">,
): Promise<string> {
  const ref = doc(collection(db, "users", uid, "addresses"));
  await setDoc(ref, {
    ...address,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  if (address.isDefault) {
    await updateDoc(doc(db, "users", uid), { defaultAddressId: ref.id });
  }
  return ref.id;
}

export async function updateAddress(
  uid: string,
  addressId: string,
  patch: Partial<Omit<SavedAddress, "id" | "createdAt">>,
): Promise<void> {
  await updateDoc(doc(db, "users", uid, "addresses", addressId), {
    ...patch,
    updatedAt: serverTimestamp(),
  });
  if (patch.isDefault === true) {
    await updateDoc(doc(db, "users", uid), { defaultAddressId: addressId });
  } else if (patch.isDefault === false) {
    const userSnap = await getDoc(doc(db, "users", uid));
    if (userSnap.data()?.defaultAddressId === addressId) {
      await updateDoc(doc(db, "users", uid), { defaultAddressId: null });
    }
  }
}

export async function deleteAddress(uid: string, addressId: string): Promise<void> {
  const userSnap = await getDoc(doc(db, "users", uid));
  await deleteDoc(doc(db, "users", uid, "addresses", addressId));
  if (userSnap.data()?.defaultAddressId === addressId) {
    await updateDoc(doc(db, "users", uid), { defaultAddressId: null });
  }
}
