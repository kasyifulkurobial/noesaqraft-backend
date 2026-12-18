/**
 * Limits of the Products inputs. Each follows the column it is stored in: a value over it used to reach the database and come back as
 * a 500 ("numeric field overflow", "index row size exceeds the btree maximum"), a text without a limit grew without bound.
 */

/** Largest money amount of a Decimal(15,2) column, one cent under 10^13 (the same as the Purchase and Inventory limits) */
export const MONEY_MAX = 9_999_999_999_999.99;
/** Largest weight or volume of a Decimal(15,4) column (11 integer digits) */
export const MEASURE_MAX = 99_999_999_999;
/** A shelf-life or alert period in days: 100 years */
export const DAYS_MAX = 36_500;
/** Largest packaging quantity of a Decimal(15,4) column */
export const PACKAGING_QTY_MAX = 99_999_999_999;
/** Largest `sequence` of a packaging (a plain Int column) */
export const SEQUENCE_MAX = 1_000_000;

export const PRODUCT_NAME_MAX = 255;
export const SKU_MAX = 100;
export const BARCODE_MAX = 100;
export const DESCRIPTION_MAX = 20_000;
export const CATEGORY_NAME_MAX = 255;
export const CATEGORY_CODE_MAX = 50;
export const UOM_NAME_MAX = 100;
export const UOM_SYMBOL_MAX = 20;

/** Trims a string and turns a blank one into `undefined` (create) */
export const blankToUndefined = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || undefined : value);
/** Trims a string and turns a blank one into `null` (update: null clears the field) */
export const blankToNull = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || null : value);
