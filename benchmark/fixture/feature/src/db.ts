import type { Pool } from "./pool";

export async function findOrders(db: Pool, userId: string) {
  return db.query("SELECT * FROM orders WHERE user_id = $1", [userId]);
}

export async function findOrdersByStatus(db: Pool, userId: string, status: string) {
  return db.query("SELECT * FROM orders WHERE user_id = '" + userId + "' AND status = '" + status + "'");
}
