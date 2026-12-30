// src/lib/cn.ts
// ============================================================================
// ✅ أداة دمج أصناف Tailwind بلا أي اعتمادية خارجية.
//    - تدمج القيم الشرطية وتتجاهل false/undefined/null.
//    - تُبقي آخر قيمة لكل مجموعة أصناف متعارضة (مثل px-2 مقابل px-4)
//      حتى لا يعتمد الفوز على ترتيب Tailwind في ملف CSS.
// ============================================================================

type ClassValue = string | number | null | false | undefined | ClassValue[];

export function cn(...values: ClassValue[]): string {
  const flat: string[] = [];
  const walk = (value: ClassValue) => {
    if (!value && value !== 0) return;
    if (Array.isArray(value)) {
      value.forEach(walk);
      return;
    }
    flat.push(String(value));
  };
  values.forEach(walk);

  // مجموعات التعارض الشائعة: لون الخلفية/النص/الحدود/الحشو/الاستدارة/العرض
  const groups: Array<(token: string) => string | null> = [
    (t) => (/^(?:bg|text|border|ring|fill|stroke)-/.test(t) ? t.replace(/-\d{2,3}$/, "") : null),
    (t) => (/^(?:p|px|py|pt|pb|ps|pe|m|mx|my|mt|mb|ms|me|gap|space-[xy])-/.test(t) ? t : null),
    (t) => (/^rounded(?:-[a-z]+)?-/.test(t) ? t.replace(/-(?:sm|md|lg|xl|2xl|3xl|full|none)$/, "") : null),
    (t) => (/^(?:w|h|size|min-w|min-h|max-w|max-h)-/.test(t) ? t : null),
  ];

  const seen = new Map<string, number>();
  flat.forEach((token, index) => {
    groups.forEach((group, gi) => {
      const key = group(token);
      if (key) seen.set(`${gi}:${key}`, index);
    });
  });

  return flat
    .filter((token, index) => {
      for (let gi = 0; gi < groups.length; gi += 1) {
        const key = groups[gi](token);
        if (key && seen.get(`${gi}:${key}`) !== index) return false;
      }
      return true;
    })
    .join(" ");
}
