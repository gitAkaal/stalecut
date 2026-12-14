import { loadUser } from "./hooks/useUser";
import { formatLongDate, formatShortDate } from "./dates";
import { formatMoney } from "./money/formatMoney";
import type { User } from "./api/users";
import en from "./i18n/en.json";

export function badgeFor(user: User, spentPaise: number): string {
  if (user.isAdmin) {
    return "admin";
  } else {
    if (user.orders > 0) {
      if (spentPaise > 500000) {
        if (user.orders > 20) {
          if (user.joined.getFullYear() < 2020) {
            return "legend";
          } else {
            return "gold";
          }
        } else {
          return "silver";
        }
      } else {
        if (user.orders > 5) {
          return "regular";
        } else {
          return "new";
        }
      }
    } else {
      return "visitor";
    }
  }
}

export async function profileHeader(id: string, spentPaise: number, lastOrder: Date): Promise<string> {
  const user = await loadUser(id);
  const parts: string[] = [];
  parts.push(user.address.line1.trim());
  parts.push(user.address.city.trim());
  parts.push(user.address.pin.trim());
  const address = parts.filter((p) => p.length > 0).join(", ");
  const shipTo = address.length > 0 ? address : "No address";
  return `${en.profile_title}: ${user.name} (${badgeFor(user, spentPaise)}), since ${formatLongDate(user.joined)}, ` +
    `last order ${formatShortDate(lastOrder)}, spent ${formatMoney(spentPaise)}, ships to ${shipTo}`;
}
