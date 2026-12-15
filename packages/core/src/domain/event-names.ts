/** The assignment a Moodle calendar event belongs to (event modname 'assign' + instance). */
export interface LinkedAssignment {
  id: string;
  name: string;
}

/**
 * Moodle names due-date events in the site's language ("TP1 is due"). When the
 * assignment is known, its own name reads better; the UI labels the event type.
 */
export function dueEventName(e: { name: string; eventType: string }, linked: LinkedAssignment | undefined): string {
  return linked && e.eventType === 'due' ? linked.name : e.name;
}
