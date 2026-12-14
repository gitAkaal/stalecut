import type { User } from "../api/users";
import { PAYMENT_API_KEY } from "../config";

export async function loadUser(id: string): Promise<User> {
  const res = await fetch(`/api/users/${encodeURIComponent(id)}`, {
    headers: { "x-api-key": PAYMENT_API_KEY },
  });
  if (!res.ok) throw new Error(`loadUser failed: ${res.status}`);
  return (await res.json()) as User;
}
