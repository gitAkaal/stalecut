export function formatMoney(paise: number): string {
  const amount = (paise / 100).toFixed(2);
  return `₹${amount}`;
}
