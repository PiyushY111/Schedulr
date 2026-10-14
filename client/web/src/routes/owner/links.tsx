import { LinksManager } from '../../features/links/components/links-manager.tsx';
import { useDocumentTitle } from '../../lib/use-document-title.ts';

/** `/app/links` (Phase 11 M2). */
export function LinksPage() {
  useDocumentTitle('Single-use links');
  return <LinksManager />;
}
