-- Indici additivi e idempotenti. Applicare solo dopo backup e approvazione esplicita.
-- Nessun ordine viene modificato/eliminato. Nessuna migrazione automatica al deploy.
CREATE INDEX IF NOT EXISTS ix_orders_status_public_id ON orders(status,public_id);
CREATE INDEX IF NOT EXISTS ix_orders_status_payment ON orders(status,payment_status);
CREATE INDEX IF NOT EXISTS ix_order_events_order_type_created ON order_events(order_id,event_type,created_at);
CREATE INDEX IF NOT EXISTS ix_orders_archive_sort ON orders(CASE WHEN status='pending' THEN 0 WHEN status IN ('accepted','preparing','ready') THEN 1 ELSE 2 END,pickup_date DESC,pickup_time ASC,created_at ASC,id ASC);
