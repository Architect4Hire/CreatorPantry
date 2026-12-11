import { InjectionToken } from '@angular/core';

/**
 * Which guide a `BrandGuideEditorComponent` is editing when a host puts it in a drawer instead of routing to it.
 *
 * On its own page the editor reads the workspace and the guide from its route. A drawer has no route of its own,
 * so the host that opened it provides this, and the editor — which finds it optionally — then knows it is
 * embedded: it takes its ids from here, draws no page head or links to other pages, and leaves the way back to
 * the drawer.
 */
export interface BrandGuideEmbed {
  readonly workspaceSlug: string;
  readonly guideId: string;
}

export const BRAND_GUIDE_EMBED = new InjectionToken<BrandGuideEmbed>('BRAND_GUIDE_EMBED');
