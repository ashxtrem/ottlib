import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { Movie } from '@ottlib/shared';
import { DuplicateCompareDialog } from './DuplicateCompareDialog';

const status = vi.hoisted(() => ({ data: undefined as { canMaintain: boolean } | undefined }));
vi.mock('../hooks/useMaintenanceStatus', () => ({ useMaintenanceStatus: () => status }));
vi.mock('../hooks/useMovies', () => ({ useDeleteMovieFile: () => ({}) }));
vi.mock('./RevealInFolderButton', () => ({ RevealInFolderButton: () => null }));

function render() {
  const primary = { id: 7, rawFilename: 'a.mp4', fileSizeBytes: 1024, addedAt: '2026-01-01' } as Movie;
  const other = { ...primary, id: 8, rawFilename: 'b.mp4' };
  return renderToStaticMarkup(<DuplicateCompareDialog open onClose={vi.fn()} primary={primary} duplicates={[other]} deletableIds={[7]} />);
}

it('keeps keyboard access in read-only mode and requires permission plus explicit eligibility for deletion', () => {
  status.data = undefined;
  expect(render()).toContain('tabindex="0"');
  expect(render()).not.toContain('Delete this copy');
  status.data = { canMaintain: false };
  expect(render()).not.toContain('Delete this copy');
  status.data = { canMaintain: true };
  const markup = render();
  expect(markup).toContain('Delete copy a.mp4');
  expect(markup).not.toContain('Delete copy b.mp4');
  expect(markup.indexOf('aria-label="Close"')).toBeLessThan(markup.indexOf('Delete copy a.mp4'));
});
