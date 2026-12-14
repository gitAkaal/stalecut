import { formatPrice } from "./price";
import type { User } from "./api/users";

export function cartSummary(user: User, totalPaise: number): string {
  const parts: string[] = [];
  parts.push(user.address.line1.trim());
  parts.push(user.address.city.trim());
  parts.push(user.address.pin.trim());
  const address = parts.filter((p) => p.length > 0).join(", ");
  const shipTo = address.length > 0 ? address : "No address";
  return `${user.name}: ${formatPrice(totalPaise)} to ${shipTo}`;
}
