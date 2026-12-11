import { InjectionToken } from '@angular/core';

/**
 * What the Brand library is shown inside, when it is shown inside something else: the drawer a workflow step
 * opens so the creator can look through their examples without leaving the workflow.
 *
 * Provided by that host and read by `BrandLibraryComponent`, which then draws only its toolbar and list — no page
 * head, no upload (the step has its own "Add an example"), no query string — and hands a chosen example back here
 * instead of navigating to it. Absent on the library's own page, which behaves as it always has.
 */
export interface BrandExamplesPicker {
  /** The workspace the host was given. Never taken from the route, which is the workflow's. */
  workspaceSlug(): string;
  /** An example's title was chosen. */
  choose(documentId: string): void;
}

export const BRAND_EXAMPLES_PICKER = new InjectionToken<BrandExamplesPicker>('BRAND_EXAMPLES_PICKER');
