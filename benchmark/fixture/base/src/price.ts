export function formatPrice(paise: number): string {
  const rupees = paise / 100;
  return "₹" + rupees.toFixed(2);
}
