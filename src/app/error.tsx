"use client";

import { AlertTriangle, RotateCcw } from "lucide-react";
import { Button, ButtonLink } from "@/components/ui";

export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="app-gradient flex min-h-dvh flex-col items-center justify-center px-6 text-center">
      <span className="mb-4 rounded-2xl bg-danger/15 p-3 text-danger">
        <AlertTriangle className="size-7" />
      </span>
      <h1 className="ds-title-xl">حدث خطأ غير متوقع</h1>
      <p className="ds-subtitle mt-2 max-w-sm">
        {error.message || "حدث خطأ غير متوقع أثناء تحميل هذه الصفحة. جرّب إعادة المحاولة."}
      </p>
      <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
        <Button onClick={reset} icon={<RotateCcw />}>إعادة المحاولة</Button>
        <ButtonLink href="/" variant="outline">العودة للرئيسية</ButtonLink>
      </div>
      {error.digest && (
        <p className="mt-5 rounded-lg bg-foreground/5 px-2 py-1 font-mono text-[10px] text-foreground-muted" dir="ltr">
          ref: {error.digest}
        </p>
      )}
    </div>
  );
}
