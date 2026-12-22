// Parts of the app switched off for go-live (PLAN2 Phases 7 and 7b). Nothing
// is deleted: set one back to true and its pages, menu items and form fields
// return, with no data migration.
export const FEATURES: { tanks: boolean; production: boolean; stock: boolean } = {
  /**
   * The Tanks pages, tank choices in the order and movement forms, and tank
   * codes on screen. While off and stock is tracked, the server picks the
   * facility's tank for each product (lib/tanks.ts).
   */
  tanks: false,
  /** The Production page and the dashboard's production section. */
  production: false,
  /**
   * Stock and facilities on screen: the Movements and Facilities pages, the
   * ops "Record movement" page, stock figures (order screen, products page,
   * dashboards), and the facility on orders and invoices. Goes with the
   * database switch app_settings.track_stock (Phase 7b): while that is off,
   * confirming an order moves no stock and is never refused for stock, a
   * litre line needs no tank, and the database fills in the facility.
   * Turn both on together, after a stock count (README, "Stock tracking").
   */
  stock: false,
};
