import { CartItem, Dish } from "@/types/database";

/**
 * ✅ حساب مجاميع السلة. نسبة الخصم تصل مُتحقَّقاً من الخادم عبر checkPromo
 *    (كانت القائمة كاملة تُقرأ من العميل ليبحث عن الكود محلياً).
 */
export interface AppliedPromoRule {
  discountType: "percent" | "fixed";
  percentOff?: number;
  amountOff?: number;
  maxDiscount?: number | null;
}

export function calcTotals(
  cart: CartItem[],
  dishes: Dish[],
  promoPercentOff: number | null,
  deliveryFee: number,
  promoRule?: AppliedPromoRule | null,
) {
  const subtotal = cart.reduce((sum, item) => {
    const dish = dishes.find((d) => d.id === item.dishId);
    if (!dish) return sum;
    const addonsPrice = (item.selectedAddons || []).reduce((s, a) => s + a.price, 0);
    return sum + (dish.price + addonsPrice) * item.quantity;
  }, 0);

  let discount = 0;
  if (promoRule?.discountType === "fixed") {
    discount = Math.min(subtotal, Math.max(0, Number(promoRule.amountOff) || 0));
  } else {
    const percent =
      promoRule?.discountType === "percent"
        ? Math.max(0, Number(promoRule.percentOff) || 0)
        : promoPercentOff || 0;
    discount = (subtotal * percent) / 100;
    if (promoRule?.maxDiscount && promoRule.maxDiscount > 0) {
      discount = Math.min(discount, promoRule.maxDiscount);
    }
  }
  discount = Math.min(subtotal, Math.max(0, discount));
  const totalAfterDiscount = Math.max(0, subtotal - discount);
  const finalDeliveryFee = cart.length > 0 ? deliveryFee : 0;

  return {
    subtotal,
    discount,
    deliveryFee: finalDeliveryFee,
    total: totalAfterDiscount + finalDeliveryFee,
  };
}
