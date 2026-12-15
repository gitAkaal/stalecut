export function money(amount: number) {
  return `Rs ${amount.toFixed(2)}`;
}

export function legacyFormat(amount: number) {
  return `INR ${amount}`;
}
