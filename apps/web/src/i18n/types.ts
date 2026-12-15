/**
 * Same shape as the French catalogue, every leaf a string. English files are
 * typed with this, so a missing or extra key is a compile error (and the
 * i18n parity test checks it again at runtime).
 */
export type Messages<T> = {
  [K in keyof T]: T[K] extends string ? string : Messages<T[K]>;
};
