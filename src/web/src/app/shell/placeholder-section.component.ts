import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { CpEmptyStateComponent, CpPageBodyComponent, CpPageHeadComponent } from '@creator-pantry/ui';

/** Generic stand-in for a shell section whose feature hasn't been built yet — parametrized entirely by route `data`. */
@Component({
  selector: 'cp-placeholder-section',
  standalone: true,
  imports: [CpEmptyStateComponent, CpPageBodyComponent, CpPageHeadComponent],
  template: `<cp-page-head [heading]="title" />
    <cp-page-body><cp-empty-state [title]="title" [description]="description" icon="✦" /> </cp-page-body>`,
  styles: [
    `
      :host {
        display: block;
      }
    `,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlaceholderSectionComponent {
  private readonly route = inject(ActivatedRoute);

  readonly title: string = this.route.snapshot.data['title'] ?? 'Coming soon';
  readonly description: string = this.route.snapshot.data['description'] ?? "This section hasn't been built yet.";
}
