const UNUSED_LIMIT = 80;

function unusedHelper(text: string) {
  return text.trim();
}

export function render(text: string) {
  return `<p>${text}</p>`;
}
