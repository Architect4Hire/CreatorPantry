import { Injectable } from '@angular/core';

/**
 * Puts {@link BrandGuideEditorComponent} on a page that is not its own — a drawer beside the piece of work the guide
 * is for — without a second editor. Provided by the host, read once by the editor as it is made.
 *
 * <p>Hosted, the editor is the same form with the same autosave, the same save of a new version and the same checks.
 * It draws none of the page around it (no page head, card, way back or links to other pages), and it never takes its
 * guide from the route, because the page it is on is not the guide's.</p>
 *
 * <p>Plain fields rather than signals, on purpose: the editor takes them as it is constructed, so the host sets them
 * before it renders the editor, and renders a new one to change them.</p>
 */
@Injectable()
export class BrandGuideEditorHost {
  workspaceSlug = '';
  guideId = '';
}
