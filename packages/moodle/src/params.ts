/**
 * Moodle's REST protocol expects PHP-style bracket notation for nested params:
 *   { courseids: [2, 3] }                  -> courseids[0]=2&courseids[1]=3
 *   { userlist: [{ userid: 5, courseid: 2 }] } -> userlist[0][userid]=5&userlist[0][courseid]=2
 * Booleans are sent as 1/0. null/undefined are omitted.
 */
export function flattenParams(params: Record<string, unknown>, prefix = ''): [string, string][] {
  const out: [string, string][] = [];
  for (const [key, value] of Object.entries(params)) {
    const name = prefix ? `${prefix}[${key}]` : key;
    if (value === null || value === undefined) continue;
    if (Array.isArray(value)) {
      value.forEach((item, i) => {
        if (item !== null && typeof item === 'object') {
          out.push(...flattenParams(item as Record<string, unknown>, `${name}[${i}]`));
        } else if (item !== null && item !== undefined) {
          out.push([`${name}[${i}]`, scalar(item)]);
        }
      });
    } else if (typeof value === 'object') {
      out.push(...flattenParams(value as Record<string, unknown>, name));
    } else {
      out.push([name, scalar(value)]);
    }
  }
  return out;
}

function scalar(v: unknown): string {
  if (typeof v === 'boolean') return v ? '1' : '0';
  return String(v);
}
