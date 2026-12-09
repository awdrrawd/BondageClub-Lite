import { loadTypeScript } from './load-typescript.mjs';
/** Shared error helpers, injected into modules the same way production imports them. */
export const errors = new Function(loadTypeScript('src/shared/errors.ts') + ';return {UserError,userMessage,isDataError,storageFailure,domErrorName,readStoredJson};')();
export const errorNames = Object.keys(errors);
export const errorValues = Object.values(errors);
