export interface User {
  id: string;
  name: string;
  isAdmin: boolean;
  orders: number;
  joined: Date;
  address: { line1: string; city: string; pin: string };
}

export async function getUser(id: string): Promise<User> {
  const res = await fetch(`/api/users/${encodeURIComponent(id)}`);
  if (!res.ok) throw new Error(`getUser failed: ${res.status}`);
  return (await res.json()) as User;
}
