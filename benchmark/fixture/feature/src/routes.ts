// Pages are loaded by name, so they have no static importers.
const routes: Record<string, string> = {
  "/orders": "./pages/orders",
  "/profile": "./pages/profile",
};

export async function loadPage(path: string) {
  const target = routes[path];
  if (!target) throw new Error(`No route for ${path}`);
  return import(target);
}
