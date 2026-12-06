import { resourceCreateExternalId, resourceCreateUrl } from '@warehaus/portal-sync';

/** A resource the form just created. Same shape as a milestone ResourceChoice. */
export type CreatedResource = { id: string; title: string };

export type NewResourceFieldErrors = { title?: string; url?: string };

/** Field checks, with the copy from Figma Organism/NewResourceForm State=validation-error. */
export function newResourceFieldErrors(title: string, url: string): NewResourceFieldErrors {
  const errors: NewResourceFieldErrors = {};
  if (!title.trim()) errors.title = 'Add a title';
  if (!resourceCreateUrl(url)) errors.url = 'Add a valid URL';
  return errors;
}

/** One External ID per open form, so a retry of the same form never makes a second Notion page. */
export function newResourceExternalId(): string {
  return resourceCreateExternalId(`${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`);
}

/**
 * The Attach resources list: the live choices, then any resource created in
 * this form that the live query has not returned yet. A created row drops out
 * of `created` once the live query has the same id.
 */
export function mergeCreatedChoices<T extends CreatedResource>(choices: readonly T[], created: readonly CreatedResource[]): CreatedResource[] {
  const live = new Set(choices.map((choice) => choice.id));
  return [...choices, ...created.filter((row) => !live.has(row.id))];
}

/** Created rows still waiting on the live query. */
export function pendingCreated(choices: readonly CreatedResource[], created: readonly CreatedResource[]): CreatedResource[] {
  const live = new Set(choices.map((choice) => choice.id));
  return created.filter((row) => !live.has(row.id));
}

/** After a create: remember the row and select it. It is attached when the milestone is saved. */
export function afterResourceCreated(
  state: { created: readonly CreatedResource[]; resourceIds: readonly string[] },
  resource: CreatedResource,
): { created: CreatedResource[]; resourceIds: string[] } {
  return {
    created: state.created.some((row) => row.id === resource.id) ? [...state.created] : [...state.created, resource],
    resourceIds: state.resourceIds.includes(resource.id) ? [...state.resourceIds] : [...state.resourceIds, resource.id],
  };
}
