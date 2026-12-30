import Link from "next/link";
import { Compass, Home } from "lucide-react";
import { ButtonLink } from "@/components/ui";

export default function NotFound() {
  return (
    <div className="app-gradient flex min-h-dvh flex-col items-center justify-center px-6 text-center">
      <span className="mb-4 rounded-2xl bg-primary/15 p-3 text-primary">
        <Compass className="size-7" />
      </span>
      <h1 className="ds-title-xl">الصفحة غير موجودة</h1>
      <p className="ds-subtitle mt-2 max-w-sm">
        الرابط الذي فتحته غير صحيح أو أن الصفحة نُقلت. يمكنك العودة للرئيسية أو تصفّح المطاعم.
      </p>
      <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
        <ButtonLink href="/" icon={<Home />}>العودة للرئيسية</ButtonLink>
        <ButtonLink href="/search" variant="outline">تصفّح المطاعم</ButtonLink>
      </div>
      <p className="mt-6 text-[10px] text-foreground-muted">
        إذا وصلت لهذه الصفحة من رابط داخل التطبيق، أبلغ الدعم عبر{" "}
        <Link href="/support" className="font-bold text-primary underline">مركز الدعم</Link>.
      </p>
    </div>
  );
}
