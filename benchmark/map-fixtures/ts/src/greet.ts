// oldGreet was replaced by greet in 2.0.
export function oldGreet(name: string) {
  return "Hi " + name;
}

export function greet(name: string) {
  return `Hello ${name}`;
}
