/**
 * Did the database refuse the VALUE it was given (an id that is not an id, an impossible date, a choice that is not on
 * the list)? Then the request was wrong, not the server: answer 400 with a sentence instead of a 500 with raw database
 * text. Returns null for every other error.
 */
export function badValueMessage(error: { code?: string | null } | null | undefined): string | null {
  switch (error?.code) {
    case '22P02': // not an id, a number…
    case '22007': case '22008': // not a date, an impossible date
    case '22003': // a number that is too large
      return 'One of the values is not valid.';
    case '23514': // not one of the allowed choices
      return 'One of the values is not one of the allowed choices.';
    case '23502': // a required value is missing
      return 'A required value is missing.';
    case '22001':
      return 'One of the texts is too long.';
    case '22P05': case '22021': // characters the database cannot store
      return 'One of the texts contains characters that cannot be saved.';
    default:
      return null;
  }
}
