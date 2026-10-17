/** The first paint before any route has data: the page colour and a screen-reader message. */
export function AppLoading() {
  return (
    <div className="min-h-screen bg-background" aria-busy="true">
      <span className="sr-only">Loading Schedulr…</span>
    </div>
  );
}
