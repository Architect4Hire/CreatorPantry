import { ChangeDetectionStrategy, Component, input } from '@angular/core';

let cpFormSectionUid = 0;

/**
 * One named part of a form: a heading, an optional sentence under it, an optional problem the server reported
 * about the whole part, and the fields a consumer projects into it.
 *
 * **Why this is a component and not a page's own CSS.** The recipe editor grew this shape first — heading,
 * intro, server sentence, stacked fields, one reading measure — and every form written after it either copied
 * the rules or drifted from them. Here they are declared once, so "the recipe form" is the design system's
 * form rather than one feature's.
 *
 * **What it owns for accessibility.** The section names itself from its own heading, and when a `problem` is
 * showing the section is described by it — so a form that moves focus here on a refusal reads the heading and
 * then the reason. `tabindex="-1"` makes that focus possible; it is never in the tab order. A consumer that
 * wants to reach the section by id (to scroll or focus it) supplies {@link sectionId}.
 *
 * **Actions beside the heading.** A few small controls that act on the whole part — move it up or down, open its
 * menu — are projected with `cpFormSectionActions` and sit at the end of the heading's line. They are the
 * consumer's own buttons, named by their own `aria-label` ("Move “Tips” up"), and take no room when there are none.
 *
 * **What it does not own.** Which control goes in which section, and when a section is showing at all. It also
 * caps only the fields projected directly into it: a nested component's own fields are that component's
 * business, which is why the measure rule below stops at a direct child.
 */
@Component({
  selector: 'cp-form-section',
  standalone: true,
  template: `<section
    [attr.id]="sectionId() || null"
    [attr.aria-labelledby]="headingId"
    [attr.aria-describedby]="problem() ? problemId : null"
    tabindex="-1"
  >
    <div class="head">
      <h2 [id]="headingId" class="heading">{{ heading() }}</h2>
      <div class="actions"><ng-content select="[cpFormSectionActions]" /></div>
    </div>
    @if (problem()) {
      <p class="problem" [id]="problemId" role="alert">{{ problem() }}</p>
    }
    @if (intro()) {
      <p class="intro">{{ intro() }}</p>
    }
    <div class="fields"><ng-content /></div>
  </section>`,
  styles: [
    `
      :host {
        display: block;
      }

      section {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        gap: var(--cp-space-5);
        min-width: 0;
        /* Overridable, for a page with a fixed bar across its top that a section scrolled to would otherwise land under. */
        scroll-margin-top: var(--cp-form-section-scroll-margin, var(--cp-space-6));
      }

      /* The section is a scroll and focus target of last resort; the ring belongs to the field a form reveals,
         never to a section that merely scrolled. */
      section:focus {
        outline: none;
      }

      /* A section after another is set off by a hairline, the way a magazine rules between two parts of one
         piece: the form still reads as one thing under one Save, in named parts. :first-of-type counts
         cp-form-section siblings only, so a legend before the first one does not earn it a rule. */
      :host(:not(:first-of-type)) section {
        padding-top: var(--cp-space-6);
        border-top: 1px solid var(--cp-border);
      }

      /* The heading, and beside it the few small controls that act on this part (move it, open its menu). Nothing is
         drawn for them when there are none, so a section without any is the heading alone. */
      .head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: var(--cp-space-3);
        min-width: 0;
      }

      .actions {
        display: flex;
        flex: none;
        align-items: center;
        gap: var(--cp-space-2);
      }

      .actions:empty {
        display: none;
      }

      .heading {
        margin: 0;
        font: 500 var(--cp-font-size-xl) / var(--cp-leading-tight) var(--cp-font-display);
        letter-spacing: var(--cp-tracking-display);
        color: var(--cp-text);
      }

      .intro {
        margin: 0;
        max-width: var(--cp-measure-prose);
        color: var(--cp-text-muted);
        font-size: var(--cp-font-size-md);
      }

      /* Tightened only when it actually follows the heading — with a problem between them it is a paragraph
         after a bordered box, and pulling it upwards would crowd them. */
      .head + .intro {
        margin-top: calc(var(--cp-space-1) * -1);
      }

      /* The server's one sentence about a whole part, under the heading of the part it is about. Toned and
         glyphed both, so it does not depend on telling two hues apart. */
      .problem {
        display: flex;
        align-items: baseline;
        gap: var(--cp-space-2);
        margin: 0;
        max-width: var(--cp-measure-prose);
        padding: var(--cp-space-2) var(--cp-space-3);
        border: 1px solid var(--cp-danger);
        border-radius: var(--cp-radius-md);
        background: var(--cp-danger-soft);
        color: var(--cp-text);
        font-size: var(--cp-font-size-sm);
      }

      .problem::before {
        content: '!';
        flex: none;
        font-weight: 700;
        color: var(--cp-danger);
      }

      .fields {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        gap: var(--cp-space-4);
        min-width: 0;
      }

      /*
       * The reading measure, on the field wrapper rather than the control inside it: cp-field is itself a
       * single-column grid whose track floor is the control's max-content contribution, and a max-width on the
       * control *is* that contribution — so capping the control widens the field and overflows a narrow page.
       *
       * A direct child, not a descendant: a field inside a component a consumer projected here belongs to that
       * component, and reaching into it would be this section deciding how another component lays itself out.
       */
      :host ::ng-deep .fields > cp-field {
        max-width: var(--cp-form-section-measure, var(--cp-measure-field));
      }
    `,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CpFormSectionComponent {
  readonly heading = input.required<string>();

  /** One sentence under the heading. Omitted when the heading already says everything. */
  readonly intro = input('');

  /** What the server said about this whole part when it refused. Shown as an alert and described to the section. */
  readonly problem = input('');

  /** An id for the `<section>` itself, for a form that scrolls or focuses this part by id. */
  readonly sectionId = input('');

  private readonly uid = cpFormSectionUid++;
  protected readonly headingId = `cp-form-section-heading-${this.uid}`;
  protected readonly problemId = `cp-form-section-problem-${this.uid}`;
}
