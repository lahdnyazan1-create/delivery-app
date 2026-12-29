import { initializeApp, getApps, getApp } from "firebase/app";
import { getFirestore } from "firebase/firestore";
import { getAuth } from "firebase/auth";
import { getFunctions } from "firebase/functions";
import { getStorage } from "firebase/storage";
import {
  initializeAppCheck,
  ReCaptchaV3Provider,
} from "firebase/app-check";

const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
};

// تهيئة تطبيق Firebase ومنع التكرار
const app = getApps().length ? getApp() : initializeApp(firebaseConfig);

// ✅ App Check اختياري: يُفعّل تلقائياً عند ضبط مفتاح reCAPTCHA Enterprise.
const recaptchaSiteKey =
  process.env.NEXT_PUBLIC_RECAPTCHA_SITE_KEY ||
  process.env.NEXT_PUBLIC_RECAPTCHA_ENTERPRISE_SITE_KEY;
if (recaptchaSiteKey && typeof window !== "undefined") {
  try {
    // ✅ للتطوير المحلي فقط: رمز تصحيح App Check يُسجَّل في Firebase Console.
    //    لا يُستخدم في الإنتاج (وجود المفتاح نفسه هو ما يحكم).
    const debugToken = process.env.NEXT_PUBLIC_APPCHECK_DEBUG_TOKEN;
    if (debugToken) {
      (self as unknown as { FIREBASE_APPCHECK_DEBUG_TOKEN?: string }).FIREBASE_APPCHECK_DEBUG_TOKEN =
        debugToken;
    }
    initializeAppCheck(app, {
      // ✅ reCAPTCHA v3 مجاني — لا نستخدم Enterprise المدفوع بعد الحد المجاني
      provider: new ReCaptchaV3Provider(recaptchaSiteKey),
      isTokenAutoRefreshEnabled: true,
    });
  } catch (error) {
    console.warn("[app-check] تعذّرت التهيئة:", error);
  }
}

export const db = getFirestore(app);
export const auth = getAuth(app);
export const functions = getFunctions(app, "europe-west1");
export const storage = getStorage(app);

export default app;
