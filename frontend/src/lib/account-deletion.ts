import type { DELETION_RESULTS } from "@/const/erasure-notice";

// What became of the request to delete the account. The login page shows it and removes it
// when it is left. Kept in the tab's storage because a page that still loads data may be sent
// to /login by a reload. It says nothing about who the account belonged to.
export type DeletionResult = keyof typeof DELETION_RESULTS;

const KEY = "account-deletion";

export const noteDeletion = (result: DeletionResult) => sessionStorage.setItem(KEY, result);
export const readDeletion = () => sessionStorage.getItem(KEY) as DeletionResult | null;
export const forgetDeletion = () => sessionStorage.removeItem(KEY);
