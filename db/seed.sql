-- =====================================================================
-- AMO seed: catalogue data from the prototype screenshots.
--
-- Users and everything they "did" (opening stock, batches, orders,
-- payments) are created by `npm run seed` (logins through Neon Auth, the
-- history over the owner connection), because ledger rows need a real
-- user as author.
-- Run order: npm run db:seed (migrations + this file)  ->  npm run seed
-- =====================================================================

-- ----- Facilities ----------------------------------------------------
insert into public.facilities (code, name, type, location) values
  ('KD-STG',  'Kandal Storage Terminal',  'storage',  'Kandal'),
  ('SR-BLND', 'Siem Reap Blending Plant', 'blending', 'Siem Reap'),
  ('PP-REF',  'Phnom Penh Refinery',      'refinery', 'Phnom Penh');

-- ----- Products ------------------------------------------------------
-- Bulk fuels are priced by the litre in riel; lubricants are priced in USD.
-- Orders are single-currency; with an exchange rate set, any product can be
-- sold in either currency (its price is converted onto the order line).
insert into public.products (sku, name_en, name_km, category, unit, sell_price, currency, low_stock_at) values
  ('DSL',          'Diesel',                              'ប្រេងម៉ាស៊ូត',                              'Diesel',     'L',    4200.00, 'KHR', 50000),
  ('PET92',        'Petrol 92',                           'សាំង 92',                                  'Petrol',     'L',    4150.00, 'KHR', 20000),
  ('PET95',        'Petrol 95',                           'សាំង 95',                                  'Petrol',     'L',    4550.00, 'KHR', 20000),
  ('EO-5W30-BLK',  'Engine Oil 5W-30',                    'ប្រេងម៉ាស៊ីន 5W-30',                         'Engine',     'L',       4.20, 'USD', 10000),
  ('EO-10W40-BLK', 'Engine Oil 10W-40',                   'ប្រេងម៉ាស៊ីន 10W-40',                        'Engine',     'L',       3.40, 'USD', 10000),
  ('GO-75W90-BLK', 'Gear Oil 75W-90',                     'ប្រេងប្រអប់លេខ 75W-90',                     'Gear',       'L',       4.80, 'USD',  5000),
  ('MO-10W30-1L',  '10W-30 JASO MA2 Motorcycle Oil 1L',   'ប្រេងម៉ាស៊ីនម៉ូតូ 10W-30 JASO MA2',           'Motorcycle', 'unit',    4.50, 'USD',    20),
  ('EO-10W40-1L',  '10W-40 Semi-Synthetic Engine Oil 1L', 'ប្រេងម៉ាស៊ីនពាក់កណ្តាលសំយោគ 10W-40',          'Engine',     'unit',    4.00, 'USD',    20),
  ('DO-15W40-4L',  '15W-40 Heavy Duty Diesel Oil 4L',     'ប្រេងម៉ាស៊ីនរថយន្តធុនធ្ងន់ 15W-40 (4L)',        'Engine',     'unit',   14.00, 'USD',    20),
  ('EO-5W30-1L',   '5W-30 Full Synthetic Engine Oil 1L',  'ប្រេងម៉ាស៊ីនសំយោគសុទ្ធ 5W-30',                'Engine',     'unit',    7.50, 'USD',    12),
  ('GO-75W90-1L',  '75W-90 GL-5 Gear Oil 1L',             'ប្រេងប្រអប់លេខ និងប៉ុង 75W-90 GL-5',            'Gear',       'unit',    6.00, 'USD',    12),
  ('BF-DOT4-500',  'DOT4 Brake Fluid 500ml',              'ប្រេងហ្វ្រាំង DOT 4 (500ml)',                  'Brake',      'unit',    3.50, 'USD',    12);

-- ----- Cost prices (OWNER ONLY via RLS) -------------------------------
insert into public.product_costs (product_id, cost_price, currency, effective_from)
select p.id, c.cost, c.currency::public.currency_code, current_date - 60
from (values
  ('DSL',          3850.00, 'KHR'),
  ('PET92',        3800.00, 'KHR'),
  ('PET95',        4150.00, 'KHR'),
  ('EO-5W30-BLK',     2.90, 'USD'),
  ('EO-10W40-BLK',    2.30, 'USD'),
  ('GO-75W90-BLK',    3.40, 'USD'),
  ('MO-10W30-1L',     3.10, 'USD'),
  ('EO-10W40-1L',     2.70, 'USD'),
  ('DO-15W40-4L',     9.80, 'USD'),
  ('EO-5W30-1L',      5.20, 'USD'),
  ('GO-75W90-1L',     4.10, 'USD'),
  ('BF-DOT4-500',     2.20, 'USD')
) as c(sku, cost, currency)
join public.products p on p.sku = c.sku;

-- ----- Tanks (capacities from the prototype) --------------------------
-- Levels are NOT stored here: they come from stock movements (npm run seed).
insert into public.tanks (code, name, facility_id, product_id, capacity_l, low_level_l)
select t.code, t.name, f.id, p.id, t.capacity, t.low_level
from (values
  ('KD-FRZ',  'Frozen Fuel Reserve',          'KD-STG',  null,           100000, 15000),
  ('KD-D01',  'Bulk Diesel Storage',          'KD-STG',  'DSL',          150000, 20000),
  ('KD-L001', 'Lubricant Drum Tank',          'KD-STG',  'GO-75W90-BLK',  30000,  4000),
  ('SR-E01',  'Engine Oil Blending Batch 1',  'SR-BLND', 'EO-5W30-BLK',   50000,  6000),
  ('SR-E02',  'Engine Oil Blending Batch 2',  'SR-BLND', 'EO-10W40-BLK',  50000,  6000),
  ('PP-D01',  'Diesel Tank A',                'PP-REF',  'DSL',          100000, 15000),
  ('PP-P01',  'Petrol 92 Tank',               'PP-REF',  'PET92',         80000, 12000),
  ('PP-P95',  'Petrol 95 Tank',               'PP-REF',  'PET95',         80000, 12000)
) as t(code, name, facility_code, sku, capacity, low_level)
join public.facilities f on f.code = t.facility_code
left join public.products p on p.sku = t.sku;

-- ----- Customers -------------------------------------------------------
-- Who looks after them is set by npm run seed (it needs the logins); the
-- walk-in customer is for everyone.
insert into public.customers (name, phone, type, terms_days, notes, for_everyone) values
  ('Angkor Petro Station',        '012 345 678', 'station',  0,  'Pays by bank transfer on delivery', false),
  ('Mekong Logistics Co., Ltd.',  '023 998 120', 'company',  0,  null, false),
  ('Brasith Transport',           '012 423 040', 'company',  7,  'Weekly terms agreed by the owner', false),
  ('សុខា យានដ្ឋាន (Sokha Garage)', '012 345 679', 'reseller', 14, null, false),
  ('Lucky Auto Parts',            '016 777 205', 'reseller', 0,  null, false),
  ('Walk-in customer',            null,          'retail',   0,  'Counter sales', true);
