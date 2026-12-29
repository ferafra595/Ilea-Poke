import sqlite3, pathlib
ROOT=pathlib.Path(__file__).resolve().parents[1]
D=sqlite3.connect(':memory:')
for f in ['schema.sql','update-v2.sql','update-v4.sql','update-v7.sql','update-v10.sql','update-v11.sql','update-v14-codice-cliente.sql']:
 D.executescript((ROOT/f).read_text())
D.execute('CREATE TABLE order_communications(order_id TEXT PRIMARY KEY,last_confirmed_at TEXT NOT NULL)')
for i in range(1,2001):
 id=f'TEST-{i:04d}'; st='pending' if i<=12 else 'accepted' if i<=22 else 'completed'; day='2026-12-29' if i%2 else '2026-12-28'; time='19:00' if i%3 else '12:00'; d=f'2026-12-27T10:{i%60:02d}:{(i//60)%60:02d}.000Z'
 D.execute('INSERT INTO orders(public_id,public_token,customer_name,phone,pickup_date,pickup_time,status,items_json,total_cents,created_at,payment_status) VALUES(?,?,?,?,?,?,?,?,?,?,?)',(id,'token-'+id,'Demo '+str(i),'0000000000',day,time,st,'[]',1200,d,'paid' if i%7 else 'unpaid'))
 for et,stamp in [('created','2026-12-27T10:00:00.000Z'),('order_edited','2026-12-28T11:00:00.000Z'),('rescheduled','2026-12-28T12:00:00.000Z')]:
  D.execute('INSERT INTO order_events(order_id,event_type,created_at) VALUES(?,?,?)',(id,et,stamp))
 if i%3==0: D.execute('INSERT INTO order_communications VALUES(?,?)',(id,'2026-12-28T11:30:00.000Z'))
oldsort="CASE WHEN status='pending' THEN 0 WHEN status IN ('accepted','preparing','ready') THEN 1 ELSE 2 END,pickup_date DESC,pickup_time ASC,created_at ASC,id ASC"
def oldpage(where): return f"SELECT orders.*, (SELECT cm.last_confirmed_at FROM order_communications cm WHERE cm.order_id=orders.public_id) AS customer_notified_at, EXISTS(SELECT 1 FROM order_events e WHERE e.order_id=orders.public_id AND e.event_type IN ('order_edited','rescheduled','delivery_route_set') AND ((SELECT cm.last_confirmed_at FROM order_communications cm WHERE cm.order_id=orders.public_id) IS NULL OR e.created_at > (SELECT cm.last_confirmed_at FROM order_communications cm WHERE cm.order_id=orders.public_id))) AS needs_customer_notice FROM orders WHERE {where} ORDER BY {oldsort} LIMIT 50 OFFSET 0"
def newpage(where):return f"WITH page AS (SELECT * FROM orders WHERE {where} ORDER BY {oldsort} LIMIT 50 OFFSET 0) SELECT page.*,cm.last_confirmed_at AS customer_notified_at,EXISTS(SELECT 1 FROM order_events e WHERE e.order_id=page.public_id AND e.event_type IN ('order_edited','rescheduled','delivery_route_set') AND (cm.last_confirmed_at IS NULL OR e.created_at>cm.last_confirmed_at)) AS needs_customer_notice FROM page LEFT JOIN order_communications cm ON cm.order_id=page.public_id ORDER BY {oldsort}"
oldalert="SELECT DISTINCT o.public_id,o.customer_name FROM order_events e JOIN orders o ON o.public_id=e.order_id LEFT JOIN order_communications cm ON cm.order_id=o.public_id WHERE e.event_type IN ('order_edited','rescheduled','delivery_route_set') AND o.status IN ('pending','accepted','preparing','ready') AND (cm.last_confirmed_at IS NULL OR e.created_at>cm.last_confirmed_at) ORDER BY o.public_id LIMIT 100"
newalert="SELECT o.public_id,o.customer_name FROM orders o LEFT JOIN order_communications cm ON cm.order_id=o.public_id WHERE o.status IN ('pending','accepted','preparing','ready') AND EXISTS(SELECT 1 FROM order_events e WHERE e.order_id=o.public_id AND e.event_type IN ('order_edited','rescheduled','delivery_route_set') AND (cm.last_confirmed_at IS NULL OR e.created_at>cm.last_confirmed_at)) ORDER BY o.public_id LIMIT 100"
def measure(sqls):
 n=0
 def tick():
  nonlocal n;n+=1;return 0
 D.set_progress_handler(tick,1)
 try:
  rows=[D.execute(s).fetchall() for s in sqls]
 finally:D.set_progress_handler(None,0)
 return n,rows
before={'pending check':measure(["SELECT COUNT(*) AS n FROM orders WHERE status='pending'",oldpage("status='pending'")]),'alert':measure([oldalert]),'archive':measure([oldpage('1=1')])}
D.executescript((ROOT/'update-d1-read-optimization.sql').read_text())
after={'pending check':measure(["SELECT public_id AS id FROM orders WHERE status='pending' ORDER BY public_id"]),'alert':measure([newalert]),'archive':measure([newpage('1=1')])}
for k in before:
 b,br=before[k];a,ar=after[k]
 assert (sorted(x[1] for x in br[1])==sorted(x[0] for x in ar[0]) and br[0][0][0]==len(ar[0])) if k=='pending check' else br==ar
 print(k,b,a,round((1-a/b)*100,1))
