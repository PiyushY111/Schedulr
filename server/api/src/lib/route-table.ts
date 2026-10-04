import type { RequestHandler, Router } from 'express';

/** Express 5 keeps no mount-path strings on router layers, so mounts are recorded here. */
const mountPaths = new WeakMap<object, string>();

/** `parent.use(path, ...before, child)`, remembering `path` for the route audit. */
export function mount(
  parent: Router,
  path: string,
  child: Router,
  ...before: RequestHandler[]
): void {
  mountPaths.set(child, path);
  parent.use(path, ...before, child);
}

const join = (prefix: string, path: string) => `${prefix.replace(/\/$/, '')}${path}`;

export interface RouteEntry {
  method: string;
  path: string;
}

/** A route plus the handlers on the route itself (not the routers it is mounted under). */
export interface RouteWithHandlers extends RouteEntry {
  handlers: readonly unknown[];
}

interface Layer {
  route?: { path: string; methods: Record<string, boolean>; stack?: { handle: unknown }[] };
  handle?: { stack?: Layer[] };
}

function walk(router: Router, prefix: string): RouteWithHandlers[] {
  return (router.stack as unknown as Layer[]).flatMap((layer): RouteWithHandlers[] => {
    if (layer.route !== undefined) {
      const { path, methods, stack = [] } = layer.route;
      const handlers = stack.map((routeLayer) => routeLayer.handle);
      return Object.keys(methods).map((method) => ({
        method: method.toUpperCase(),
        path: join(prefix, path),
        handlers,
      }));
    }
    const child = layer.handle;
    if (child?.stack === undefined) return [];
    const childPath = mountPaths.get(child);
    if (childPath === undefined) {
      throw new Error('Nested router mounted without mount(); the route audit cannot see it');
    }
    return walk(child as unknown as Router, join(prefix, childPath));
  });
}

/**
 * Every route reachable through `router`, with full paths. Throws on a nested router that was
 * not attached with {@link mount}: an unknown prefix would hide routes from the auth audit.
 */
export function listRoutes(router: Router, prefix = ''): RouteEntry[] {
  return walk(router, prefix).map(({ method, path }) => ({ method, path }));
}

/** {@link listRoutes} with each route's own handlers, for the rate-limit audit. */
export function listRouteHandlers(router: Router, prefix = ''): RouteWithHandlers[] {
  return walk(router, prefix);
}
