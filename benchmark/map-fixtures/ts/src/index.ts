import Store from "./store";
import { render } from "./render";
import { greet as hello } from "./greet";
import * as fmt from "./fmt";
import * as pages from "./pages";
import { routes } from "./routes";

const handlers = await import("./handlers");
const store = new Store();
store.save("first");

export async function dispatch(event: string, arg: string, plugin: string) {
  (handlers as Record<string, (a: string) => void>)["on" + event]?.(arg);
  const mod = await import(`./plugins/${plugin}.js`);
  mod.default(arg);
}

export function show(path: string) {
  const page = (pages as Record<string, () => string>)[routes[path]];
  console.log(render(hello(page())), fmt.money(5));
}
