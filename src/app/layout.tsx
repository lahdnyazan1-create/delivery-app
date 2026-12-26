import type { Metadata, Viewport } from "next";
import "@fontsource-variable/cairo";
import "@fontsource/poppins/400.css";
import "@fontsource/poppins/500.css";
import "@fontsource/poppins/600.css";
import "@fontsource/poppins/700.css";
import "@fontsource/poppins/800.css";
import "./globals.css";
import { AppInitializer } from "@/components/layout/AppInitializer";
import { ServiceWorkerRegister } from "@/components/layout/ServiceWorkerRegister";
import { SWUpdatePrompt } from "@/components/layout/SWUpdatePrompt";
import { ToastHost } from "@/components/ui/Toast";
import { OfflineBanner } from "@/components/ui/OfflineBanner";
import { FloatingCartBar } from "@/components/checkout/FloatingCartBar";

/**
 * الغلاف الذي يُعاد تركيبه مع كل route group بمعزل عن الجذر — الاستماع
 * لجلسة Firebase يبقى حياً هنا مهما تنقّل المستخدم بين الصفحات.
 */
function App({ children }: { children: React.ReactNode }) {
  return (
    <>
      <ServiceWorkerRegister />
      <SWUpdatePrompt />
      <ToastHost />
      <OfflineBanner />
      {children}
      <FloatingCartBar />
    </>
  );
}


export const metadata: Metadata = {
  metadataBase: new URL("https://daghri.app"),
  title: { default: "دُغْري — Daghri | توصيل مباشر", template: "%s · دُغْري Daghri" },
  description: "دُغْري (Daghri): أسرع وأسهل توصيل مباشر — اطلب من أفضل المطاعم المحلية في فلسطين وتابع طلبك خطوة بخطوة.",
  applicationName: "Daghri",
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, statusBarStyle: "black-translucent", title: "دُغْري Daghri" },
  formatDetection: { telephone: false },
  keywords: ["توصيل", "مطاعم", "فلسطين", "دُغْري", "Daghri", "delivery Palestine"],
  robots: { index: true, follow: true },
  openGraph: {
    title: "دُغْري — Daghri | توصيل مباشر",
    description: "مطاعم محلية، تجربة دفع سلسة، وتتبع مباشر للطلب — دُغْري وأكثر.",
    type: "website",
    locale: "ar_AR",
    siteName: "دُغْري Daghri",
    url: "/",
    images: [{ url: "/icons/icon-512.png", width: 512, height: 512, alt: "دُغْري Daghri" }],
  },
  twitter: {
    card: "summary",
    title: "دُغْري — Daghri | توصيل مباشر",
    description: "اطلب من أفضل المطاعم المحلية في فلسطين وتابع طلبك خطوة بخطوة.",
    images: ["/icons/icon-512.png"],
  },
  icons: { icon: [{ url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }], apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180" }] },
};

export const viewport: Viewport = {
  themeColor: "#FF6B4E",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="ar" dir="rtl" className="h-full antialiased">
      <head>
        {/* ✅ استرجاع الثيم قبل الرسم — كي لا تومض الصفحة باللون الخاطئ */}
        <script
          dangerouslySetInnerHTML={{
            __html: `try{var t=localStorage.getItem('daghri-theme')||localStorage.getItem('zest-theme');document.documentElement.dataset.theme=(t==='light'?'light':'dark');}catch(e){}`,
          }}
        />
      </head>
      <body className="min-h-full font-sans text-foreground">
        {/* ✅ مستمع الجلسة والبيانات في جسم الصفحة نفسه (وليس داخل
            children التي يُعاد تركيبها مع كل route group) — سابقاً كان
            يستمع داخل /driver و/vendor وحدهما، فيُدمَّر unsubAuth مع
            مغادرة اللوحة ويعود المستخدم للرئيسية "زائراً" حتى يعيد
            التحميل اليدوي. هنا يبقى المستمع حياً طوال عمر الصفحة. */}        <AppInitializer />
        <App>{children}</App>
      </body>
    </html>
  );
}
