import { InjectionToken } from '@angular/core';

/**
 * Which guide, and which of its versions, a `BrandStyleTestDriveComponent` is trying when a host puts it in a drawer
 * instead of routing to it.
 *
 * On its own page it reads the workspace and the guide from its route and the version from `?version=`. A drawer has
 * no route of its own, so the host provides this, and the page — which finds it optionally — then knows it is
 * embedded: it takes its ids from here, draws no page head, and links to no other page.
 */
export interface BrandTestDriveEmbed {
  readonly workspaceSlug: string;
  readonly guideId: string;
  readonly versionNumber: number;
}

export const BRAND_TEST_DRIVE_EMBED = new InjectionToken<BrandTestDriveEmbed>('BRAND_TEST_DRIVE_EMBED');
