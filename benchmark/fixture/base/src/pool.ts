export interface Pool {
  query(sql: string, params?: unknown[]): Promise<unknown[]>;
}
