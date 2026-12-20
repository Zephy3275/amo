// Parts of the app switched off for go-live (PLAN2 Phase 7). Nothing is
// deleted: set one back to true and its pages, menu items and form fields
// return, with no data migration.
export const FEATURES: { tanks: boolean; production: boolean } = {
  /**
   * The Tanks pages, tank choices in the order and movement forms, and tank
   * codes on screen. While off, the server picks the facility's tank for each
   * product (lib/tanks.ts), so stock levels keep working behind the scenes.
   */
  tanks: false,
  /** The Production page and the dashboard's production section. */
  production: false,
};
