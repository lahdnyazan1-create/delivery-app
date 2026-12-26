"use client";

import { useEffect, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { fetchPlatformSettings } from "@/lib/platformSettings";

export function MaintenanceBanner() {
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetchPlatformSettings().then((settings) => {
      if (!active) return;
      if (settings.maintenanceMode) {
        setMessage(settings.maintenanceMessage || "التطبيق في صيانة مؤقتة — نعود قريباً.");
      } else if (settings.allowNewOrders === false) {
        setMessage(settings.maintenanceMessage || "استقبال الطلبات متوقف مؤقتاً — جرّب بعد قليل.");
      }
    });
    return () => {
      active = false;
    };
  }, []);

  if (!message) return null;
  return (
    <div className="mx-4 mt-2 flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs font-bold text-amber-500" dir="rtl">
      <AlertTriangle className="mt-0.5 size-4 shrink-0" />
      <span>{message}</span>
    </div>
  );
}
