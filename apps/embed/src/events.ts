/** Events a host page can follow with `Schedulr('on', name, handler)`. */
export type EmbedEvent = 'ready' | 'resize' | 'booking.completed' | 'close';
export type Handler = (detail: unknown) => void;

const handlers = new Map<string, Set<Handler>>();

export const on = (name: string, handler: Handler) => {
  const set = handlers.get(name) ?? new Set<Handler>();
  set.add(handler);
  handlers.set(name, set);
};

export const off = (name: string, handler?: Handler) => {
  if (handler) handlers.get(name)?.delete(handler);
  else handlers.delete(name);
};

/** A failing host handler never breaks the embed. */
export const emit = (name: EmbedEvent, detail?: unknown) => {
  handlers.get(name)?.forEach((handler) => {
    try {
      handler(detail);
    } catch {
      // The host page's own bug; keep going.
    }
  });
};

export const clearHandlers = () => {
  handlers.clear();
};
