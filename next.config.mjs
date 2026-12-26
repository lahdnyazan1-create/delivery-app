/** @type {import('next').NextConfig} */
// ✅ Next dev يحتاج eval لخرائط المصدر/HMR؛ الإنتاج لا يحتاجه إطلاقاً
const devScriptSrc = process.env.NODE_ENV === "production" ? "" : " 'unsafe-eval'";

const nextConfig = {
  poweredByHeader: false,
  images: {
    formats: ["image/avif", "image/webp"],
    remotePatterns: [
      {
        protocol: "https",
        hostname: "firebasestorage.googleapis.com",
      },
      {
        protocol: "https",
        hostname: "*.googleusercontent.com",
      },
      // ✅ نطاقات محدودة فقط — كان hostname: "**" يسمح باستخدام
      //    /_next/image كبروكسي مفتوح لأي صورة على الإنترنت.
      {
        protocol: "https",
        hostname: "*.firebasestorage.app",
      },
    ],
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          {
            key: "X-Content-Type-Options",
            value: "nosniff",
          },
          {
            key: "X-Frame-Options",
            value: "DENY",
          },
          {
            key: "Referrer-Policy",
            value: "strict-origin-when-cross-origin",
          },
          {
            key: "Strict-Transport-Security",
            value: "max-age=31536000; includeSubDomains",
          },
          {
            key: "Content-Security-Policy",
            // ✅ connect-src يشمل *.cloudfunctions.net — بدونه يُحجب الاتصال
            //    بكل Cloud Functions (placeOrder/checkPromo/rateOrder…)
            //    في الإنتاج ويفشل إنشاء الطلب مع رسالة CSP في الكونسول.
            //    subdomain wildcard مطلوب لأنها جزء من النطاق:
            //    europe-west1-<project>.cloudfunctions.net
            //    الخطوط أصبحت محلية (Fontsource)، وأُضيفت object-src/base-uri/
            //    frame-ancestors/form-action/worker-src. unsafe-eval للتطوير فقط.
            value:
              `default-src 'self'; script-src 'self' 'unsafe-inline'${devScriptSrc} https://www.google.com https://www.gstatic.com https://*.firebaseio.com; style-src 'self' 'unsafe-inline'; img-src 'self' https: data: blob:; font-src 'self' data:; connect-src 'self' https://*.googleapis.com https://*.cloudfunctions.net https://*.firebaseio.com wss://*.firebaseio.com https://*.firebaseapp.com https://www.google.com https://www.gstatic.com; frame-src 'self' https://www.google.com https://www.gstatic.com https://*.firebaseapp.com; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; worker-src 'self' blob:;`,
          },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=(self), payment=()",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
