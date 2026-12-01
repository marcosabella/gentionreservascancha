// Keep the already recorded migration source unchanged. Existing bookings and
// sales queue deferred validation triggers during the location backfill; drain
// them before PostgreSQL changes those tables, then restore deferred behavior.
export function prepareStockLocationMigration(source) {
  const marker = 'ALTER TABLE public.bookings ALTER COLUMN stock_location_id SET NOT NULL;';
  if (!source.includes(marker)) throw new Error('Stock location backfill marker missing');
  return source.replace(marker, `SET CONSTRAINTS ALL IMMEDIATE;\nSET CONSTRAINTS ALL DEFERRED;\n${marker}`);
}
