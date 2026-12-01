-- ============================================================
--  Bella Vista: UPGRADE an existing database (keeps all your data)
--  Run this ONCE in phpMyAdmin (Import) if you already imported the OLD bellavista.sql.
--  Safe to run again. New installs do not need this: bellavista.sql already contains everything.
--  Needs MariaDB (XAMPP) or MySQL 8.
-- ============================================================
USE bellavista;

-- Staff: new accounts choose their own password at the first login
ALTER TABLE staff ADD COLUMN IF NOT EXISTS must_change_pw TINYINT(1) NOT NULL DEFAULT 0 AFTER role;

-- Guests: email confirmation and PayMongo QR were removed
ALTER TABLE customers DROP COLUMN IF EXISTS email_verified;

-- Guests: Google / Apple sign-in was removed
ALTER TABLE customers DROP COLUMN IF EXISTS google_id;
ALTER TABLE customers DROP COLUMN IF EXISTS apple_id;

-- Reservations: booking group, No-show status, and one source of truth for "paid"
ALTER TABLE reservations ADD COLUMN IF NOT EXISTS booking_id VARCHAR(16) NULL AFTER id;
ALTER TABLE reservations MODIFY status ENUM('Pending','Approved','Checked-in','Completed','Cancelled','No-show') NOT NULL DEFAULT 'Pending';
ALTER TABLE reservations ADD INDEX IF NOT EXISTS idx_booking (booking_id);
ALTER TABLE reservations ADD INDEX IF NOT EXISTS idx_customer (customer_id);
ALTER TABLE reservations DROP COLUMN IF EXISTS paid;      -- from now on: paid = SUM(payments.amount)

-- Payments can never disappear together with a reservation
ALTER TABLE payments DROP FOREIGN KEY IF EXISTS payments_ibfk_1;
ALTER TABLE payments DROP FOREIGN KEY IF EXISTS fk_pay_res;
ALTER TABLE payments ADD CONSTRAINT fk_pay_res FOREIGN KEY (reservation_id) REFERENCES reservations(id) ON DELETE RESTRICT;

-- Payment claims and QR payments: proper tables instead of comma-separated id lists
ALTER TABLE payment_claims ADD COLUMN IF NOT EXISTS ref_key VARCHAR(60) NOT NULL DEFAULT '';
ALTER TABLE payment_claims ADD INDEX IF NOT EXISTS idx_refkey (ref_key);
UPDATE payment_claims SET ref_key = LEFT(UPPER(REGEXP_REPLACE(reference, '[^A-Za-z0-9]', '')), 60) WHERE ref_key = '';

CREATE TABLE IF NOT EXISTS payment_claim_items(
  claim_id INT NOT NULL,
  reservation_id VARCHAR(16) NOT NULL,
  PRIMARY KEY(claim_id, reservation_id),
  FOREIGN KEY(claim_id) REFERENCES payment_claims(id) ON DELETE CASCADE,
  FOREIGN KEY(reservation_id) REFERENCES reservations(id) ON DELETE CASCADE
);

-- Sign-in protection
CREATE TABLE IF NOT EXISTS login_attempts(
  id INT AUTO_INCREMENT PRIMARY KEY,
  scope VARCHAR(10) NOT NULL,
  ident VARCHAR(100) NOT NULL,
  ip VARCHAR(45) NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX(scope, ident, created_at), INDEX(scope, ip, created_at)
);
DROP TABLE IF EXISTS qr_intent_items;   -- PayMongo automatic QR was removed
DROP TABLE IF EXISTS qr_intents;
DROP TABLE IF EXISTS email_tokens;
DROP TABLE IF EXISTS email_verifications;   -- old tables, no longer used
DROP TABLE IF EXISTS password_resets;
INSERT IGNORE INTO settings(k,v) VALUES ('maint_at','0');

-- Move the old comma-separated lists into the new tables, then remove them
DELIMITER //
DROP PROCEDURE IF EXISTS bv_upgrade//
CREATE PROCEDURE bv_upgrade()
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='payment_claims' AND column_name='reservation_ids') THEN
    INSERT IGNORE INTO payment_claim_items(claim_id, reservation_id)
      SELECT c.id, TRIM(SUBSTRING_INDEX(SUBSTRING_INDEX(c.reservation_ids, ',', n.n), ',', -1))
        FROM payment_claims c
        JOIN (SELECT 1 n UNION SELECT 2 UNION SELECT 3 UNION SELECT 4 UNION SELECT 5 UNION SELECT 6 UNION SELECT 7 UNION SELECT 8 UNION SELECT 9 UNION SELECT 10) n
          ON n.n <= 1 + LENGTH(c.reservation_ids) - LENGTH(REPLACE(c.reservation_ids, ',', ''))
       WHERE EXISTS (SELECT 1 FROM reservations r WHERE r.id = TRIM(SUBSTRING_INDEX(SUBSTRING_INDEX(c.reservation_ids, ',', n.n), ',', -1)));
    ALTER TABLE payment_claims DROP COLUMN reservation_ids;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.referential_constraints WHERE constraint_schema=DATABASE() AND table_name='payment_claims') THEN
    ALTER TABLE payment_claims ADD CONSTRAINT fk_claim_customer FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE;
  END IF;
END//
DELIMITER ;
CALL bv_upgrade();
DROP PROCEDURE bv_upgrade;

-- Project specification limits. Safe to run more than once.
-- Event Hall: up to 40 guests (30 included, +P500 per extra guest), flat P15,000 per event day (no hourly charge).
UPDATE units SET max_capacity = 40 WHERE code = 'Event Hall';
-- Family Rooms: the P6,000 rate covers up to 5 guests, which is also the maximum (no extra-person fee).
UPDATE units SET max_capacity = 5, extra_fee = 0 WHERE type = 'fam';
REPLACE INTO settings(k,v) VALUES('hall_ext_rate','0');
-- v24.12: guest limits follow the rate table. Standard 2 included / max 3, Family 5 / 5, Event Hall 30 / 40.
UPDATE units SET base_capacity = 2, max_capacity = 3 WHERE type = 'std';
UPDATE units SET base_capacity = 5, max_capacity = 5, extra_fee = 0 WHERE type = 'fam';
UPDATE units SET base_capacity = 30, max_capacity = 40 WHERE type = 'hall';

-- Customer service chat (website visitors <-> bot / front desk). Safe to run more than once.
CREATE TABLE IF NOT EXISTS chat_threads(            -- customer service chat: one conversation per visitor (bot answers first, staff can take over)
  id INT AUTO_INCREMENT PRIMARY KEY,
  token CHAR(32) NOT NULL UNIQUE,     -- secret kept in the visitor's browser
  customer_id INT NULL,
  guest_name VARCHAR(100) NOT NULL DEFAULT 'Website visitor',
  guest_email VARCHAR(150) NULL,
  mode ENUM('bot','staff') NOT NULL DEFAULT 'bot',   -- 'staff' = a person is handling it, the bot stays quiet
  status ENUM('open','closed') NOT NULL DEFAULT 'open',
  unread_staff INT NOT NULL DEFAULT 0,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  last_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX(customer_id), INDEX(status, last_at)
);
CREATE TABLE IF NOT EXISTS chat_messages(
  id INT AUTO_INCREMENT PRIMARY KEY,
  thread_id INT NOT NULL,
  sender ENUM('guest','bot','staff') NOT NULL,
  staff_name VARCHAR(60) NULL,
  body VARCHAR(1500) NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX(thread_id, id),
  FOREIGN KEY(thread_id) REFERENCES chat_threads(id) ON DELETE CASCADE
);

-- Rooms now have gemstone names: Room A/B/C -> Amethyst/Emerald/Sapphire, FR1/FR2/FR3 -> Diamond/Ruby/Opal.
-- Keeps every booking and room number. Safe to run more than once (it only changes rows that still have the old names).
SET FOREIGN_KEY_CHECKS = 0;
UPDATE units        SET code = 'Amethyst' WHERE code = 'Room A';
UPDATE units        SET code = 'Emerald'  WHERE code = 'Room B';
UPDATE units        SET code = 'Sapphire' WHERE code = 'Room C';
UPDATE units        SET code = 'Diamond'  WHERE code = 'FR1';
UPDATE units        SET code = 'Ruby'     WHERE code = 'FR2';
UPDATE units        SET code = 'Opal'     WHERE code = 'FR3';
UPDATE rooms        SET unit = 'Amethyst' WHERE unit = 'Room A';
UPDATE rooms        SET unit = 'Emerald'  WHERE unit = 'Room B';
UPDATE rooms        SET unit = 'Sapphire' WHERE unit = 'Room C';
UPDATE rooms        SET unit = 'Diamond'  WHERE unit = 'FR1';
UPDATE rooms        SET unit = 'Ruby'     WHERE unit = 'FR2';
UPDATE rooms        SET unit = 'Opal'     WHERE unit = 'FR3';
UPDATE reservations SET unit = 'Amethyst' WHERE unit = 'Room A';
UPDATE reservations SET unit = 'Emerald'  WHERE unit = 'Room B';
UPDATE reservations SET unit = 'Sapphire' WHERE unit = 'Room C';
UPDATE reservations SET unit = 'Diamond'  WHERE unit = 'FR1';
UPDATE reservations SET unit = 'Ruby'     WHERE unit = 'FR2';
UPDATE reservations SET unit = 'Opal'     WHERE unit = 'FR3';
SET FOREIGN_KEY_CHECKS = 1;

-- v21.8: guests send a date-change REQUEST; staff approve or reject it
CREATE TABLE IF NOT EXISTS date_change_requests(   -- a guest asks to move a booking; staff approve or reject it
  id INT AUTO_INCREMENT PRIMARY KEY,
  reservation_id VARCHAR(16) NOT NULL,
  customer_id INT NOT NULL,
  new_in DATE NOT NULL,
  new_out DATE NULL,
  new_pax INT NOT NULL,
  event_start VARCHAR(8) NULL,
  ext_hours INT NOT NULL DEFAULT 0,
  status ENUM('pending','approved','rejected') NOT NULL DEFAULT 'pending',
  note VARCHAR(255) NULL,
  decided_by VARCHAR(60) NULL,
  decided_at DATETIME NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX(reservation_id, status),
  FOREIGN KEY(reservation_id) REFERENCES reservations(id) ON DELETE CASCADE
);


-- v22: first / middle / last name for guests, and the refundable security deposit
ALTER TABLE customers ADD COLUMN IF NOT EXISTS first_name VARCHAR(60) NULL;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS middle_name VARCHAR(60) NULL;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS last_name VARCHAR(60) NULL;
ALTER TABLE reservations ADD COLUMN IF NOT EXISTS deposit_amount DECIMAL(10,2) NOT NULL DEFAULT 0;
ALTER TABLE reservations ADD COLUMN IF NOT EXISTS deposit_status ENUM('None','Held','Refunded','Partly refunded','Forfeited') NOT NULL DEFAULT 'None';
ALTER TABLE reservations ADD COLUMN IF NOT EXISTS deposit_deducted DECIMAL(10,2) NOT NULL DEFAULT 0;
ALTER TABLE reservations ADD COLUMN IF NOT EXISTS deposit_note VARCHAR(255) NULL;
INSERT IGNORE INTO settings(k,v) VALUES ('deposit_room','1000'),('deposit_hall','5000'),('schema_v22','1');


-- v23: housekeeping staff accounts (they only see the Housekeeping portal)
ALTER TABLE staff MODIFY role ENUM('super_admin','receptionist','housekeeping') NOT NULL DEFAULT 'receptionist';
-- v23: housekeeping can describe the problem when reporting a room
ALTER TABLE housekeeping ADD COLUMN IF NOT EXISTS note VARCHAR(255) NULL AFTER updated_by;

INSERT IGNORE INTO staff(username,full_name,password_hash,role,must_change_pw) VALUES
 ('housekeeping','Housekeeping','$2y$10$iluF5MbtYvRAdmEQD.EQ9.LykbuaNPS9DLz4JIz0DLkjnZg8fTk02','housekeeping',1);

-- v23: security deposit record (the website also creates this by itself on the first request)
CREATE TABLE IF NOT EXISTS deposit_log(   -- every security-deposit event: collected at the desk, returned to the guest, kept for damage
  id INT AUTO_INCREMENT PRIMARY KEY,
  reservation_id VARCHAR(30) NOT NULL,
  kind ENUM('collected','returned','kept') NOT NULL,
  amount DECIMAL(10,2) NOT NULL,
  method VARCHAR(30) NULL,
  note VARCHAR(255) NULL,
  staff VARCHAR(50) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX(reservation_id),
  INDEX(created_at)
);

-- ===== v24: online security deposit + refund account =====
ALTER TABLE reservations ADD COLUMN IF NOT EXISTS refund_method VARCHAR(60) NULL;
ALTER TABLE reservations ADD COLUMN IF NOT EXISTS refund_acct_name VARCHAR(100) NULL;
ALTER TABLE reservations ADD COLUMN IF NOT EXISTS refund_acct_no VARCHAR(60) NULL;
ALTER TABLE reservations ADD COLUMN IF NOT EXISTS refund_acct_at DATETIME NULL;

-- v24: the guest pays the refundable security deposit online and sends the reference no.; staff verify it (like payment_claims)
CREATE TABLE IF NOT EXISTS deposit_claims(
  id INT AUTO_INCREMENT PRIMARY KEY,
  reservation_id VARCHAR(30) NOT NULL,
  customer_id INT NOT NULL,
  amount DECIMAL(10,2) NOT NULL,
  method VARCHAR(30) NOT NULL,
  reference VARCHAR(60) NOT NULL,
  ref_key VARCHAR(60) NOT NULL,
  status VARCHAR(12) NOT NULL DEFAULT 'pending',   -- pending / confirmed / rejected
  note VARCHAR(255) NULL,
  decided_by VARCHAR(50) NULL,
  decided_at DATETIME NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX(status), INDEX(reservation_id), INDEX(ref_key)
);

-- v25: one security-deposit payment can cover every room of a booking (rows of one payment share a batch code)
ALTER TABLE deposit_claims ADD COLUMN IF NOT EXISTS batch VARCHAR(40) NULL;

-- v26: a default refund account saved on the guest's profile (bookings without their own refund account use it)
ALTER TABLE customers ADD COLUMN IF NOT EXISTS refund_method VARCHAR(60) NULL;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS refund_acct_name VARCHAR(100) NULL;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS refund_acct_no VARCHAR(60) NULL;

-- v27: mobile numbers are now 11 digits, numbers only (09XXXXXXXXX): convert old +63 numbers
UPDATE customers SET phone = CONCAT('0', SUBSTRING(phone, 4)) WHERE phone LIKE '+639%';
UPDATE reservations SET phone = CONCAT('0', SUBSTRING(phone, 4)) WHERE phone LIKE '+639%';

-- v27: refunds go back to where the guest paid, so nobody types a refund account any more
ALTER TABLE reservations DROP COLUMN IF EXISTS refund_method;
ALTER TABLE reservations DROP COLUMN IF EXISTS refund_acct_name;
ALTER TABLE reservations DROP COLUMN IF EXISTS refund_acct_no;
ALTER TABLE reservations DROP COLUMN IF EXISTS refund_acct_at;
ALTER TABLE customers DROP COLUMN IF EXISTS refund_method;
ALTER TABLE customers DROP COLUMN IF EXISTS refund_acct_name;
ALTER TABLE customers DROP COLUMN IF EXISTS refund_acct_no;

-- v27: ingredients / allergens shown next to each food item (room service menu)
ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS ingredients VARCHAR(400) NULL;
ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS allergens VARCHAR(200) NULL;
UPDATE menu_items SET ingredients='Beef tapa (beef, soy sauce, garlic, calamansi, sugar), garlic rice, fried egg, cooking oil', allergens='Soy, egg' WHERE name='Tapsilog (beef tapa, garlic rice, egg)' AND ingredients IS NULL;
UPDATE menu_items SET ingredients='Pork longganisa (pork, garlic, sugar, vinegar, spices), garlic rice, fried egg, cooking oil', allergens='Egg. May contain soy' WHERE name='Longsilog (longganisa, garlic rice, egg)' AND ingredients IS NULL;
UPDATE menu_items SET ingredients='Wheat flour, milk, egg, butter, sugar, baking powder, maple syrup', allergens='Wheat (gluten), milk, egg' WHERE name='Pancakes with maple syrup' AND ingredients IS NULL;
UPDATE menu_items SET ingredients='Chicken, soy sauce, vinegar, garlic, black peppercorns, bay leaf, cooking oil, steamed rice', allergens='Soy, wheat (in soy sauce)' WHERE name='Chicken Adobo with rice' AND ingredients IS NULL;
UPDATE menu_items SET ingredients='Pork, tamarind, tomato, onion, radish, string beans, taro, water spinach, fish sauce, steamed rice', allergens='Fish (fish sauce)' WHERE name='Sinigang na Baboy with rice' AND ingredients IS NULL;
UPDATE menu_items SET ingredients='Wheat noodles, chicken, pork, shrimp, cabbage, carrot, snow peas, soy sauce, oyster sauce, garlic, onion', allergens='Wheat (gluten), soy, shellfish (shrimp, oyster sauce). Noodles may contain egg' WHERE name='Pancit Canton' AND ingredients IS NULL;
UPDATE menu_items SET ingredients='Toasted white bread, chicken, bacon, fried egg, lettuce, tomato, cheese, mayonnaise, potato fries', allergens='Wheat (gluten), egg, milk, soy' WHERE name='Club sandwich with fries' AND ingredients IS NULL;
UPDATE menu_items SET ingredients='Potatoes, cooking oil, salt', allergens='None known. Fried in shared oil' WHERE name='French fries' AND ingredients IS NULL;
UPDATE menu_items SET ingredients='Seasonal fruits: watermelon, pineapple, papaya, mango, banana', allergens='None known' WHERE name='Fresh fruit platter' AND ingredients IS NULL;
UPDATE menu_items SET ingredients='Shaved ice, evaporated milk, sweetened beans, saba banana, nata de coco, macapuno, leche flan, ube halaya, ice cream', allergens='Milk, egg' WHERE name='Halo-halo' AND ingredients IS NULL;
UPDATE menu_items SET ingredients='Brewed coffee. Sugar and milk on request', allergens='Milk (only if added)' WHERE name='Brewed coffee' AND ingredients IS NULL;
UPDATE menu_items SET ingredients='Black tea, sugar, lemon, ice', allergens='None known' WHERE name='Iced tea' AND ingredients IS NULL;
UPDATE menu_items SET ingredients='Ripe mango, milk, sugar, ice', allergens='Milk' WHERE name='Fresh mango shake' AND ingredients IS NULL;
UPDATE menu_items SET ingredients='Purified drinking water', allergens='None' WHERE name='Bottled water' AND ingredients IS NULL;

-- v28: guests can post a review as Anonymous (staff can no longer remove reviews)
ALTER TABLE reviews ADD COLUMN IF NOT EXISTS anonymous TINYINT(1) NOT NULL DEFAULT 0;

-- v29: walk-in bookings record the type of valid ID presented
ALTER TABLE reservations ADD COLUMN IF NOT EXISTS id_type VARCHAR(60) NULL;

-- v29: room photos, description and features are editable in Manage > Room details
CREATE TABLE IF NOT EXISTS unit_info(          -- what guests see in each room's "Learn more" popup; staff edit it in Manage > Room details
  unit VARCHAR(20) PRIMARY KEY,
  tagline VARCHAR(120) NULL,
  description VARCHAR(1500) NULL,
  amenities TEXT NULL,                              -- JSON list of room features
  photos TEXT NULL,                                 -- JSON list of image paths (images/... shipped with the site, uploads/rooms/... added by staff); first = cover
  FOREIGN KEY(unit) REFERENCES units(code) ON DELETE CASCADE
);
INSERT IGNORE INTO unit_info(unit,tagline,description,amenities,photos) VALUES
('Amethyst','Standard Room with a mountain view','A restful, elegantly appointed room with natural timber accents, soft linens and views of the foothills. A peaceful base for couples, friends and small families.','["Air-conditioning", "Private bathroom", "Hot & cold shower", "Free Wi-Fi", "Flat-screen TV", "Complimentary toiletries", "Fresh towels & linens", "Mountain & garden views"]','["images/rm1.jpg", "images/bath9.jpg", "images/bath3.jpg"]'),
('Emerald','Standard Room with a garden view','A restful, elegantly appointed room with natural timber accents, soft linens and views of the foothills. A peaceful base for couples, friends and small families.','["Air-conditioning", "Private bathroom", "Hot & cold shower", "Free Wi-Fi", "Flat-screen TV", "Complimentary toiletries", "Fresh towels & linens", "Mountain & garden views"]','["images/rm2.jpg", "images/bath8.jpg", "images/bath4.jpg"]'),
('Sapphire','Standard Room, calm and cozy','A restful, elegantly appointed room with natural timber accents, soft linens and views of the foothills. A peaceful base for couples, friends and small families.','["Air-conditioning", "Private bathroom", "Hot & cold shower", "Free Wi-Fi", "Flat-screen TV", "Complimentary toiletries", "Fresh towels & linens", "Mountain & garden views"]','["images/rm3.jpg", "images/bath7.jpg", "images/bath5.jpg"]'),
('Diamond','Family Room for up to 5 guests','Generous space for the whole family, with room to rest, gather and unwind together. Wake up to fresh mountain air and step out to the pool and gardens.','["Air-conditioning", "Private bathroom with bathtub", "Hot & cold shower", "Free Wi-Fi", "Flat-screen TV", "Extra beds / family bedding", "Complimentary toiletries", "Mountain & garden views"]','["images/rm6.jpg", "images/lounge1.jpg", "images/bathtub.jpg"]'),
('Ruby','Family Room for up to 5 guests','Generous space for the whole family, with room to rest, gather and unwind together. Wake up to fresh mountain air and step out to the pool and gardens.','["Air-conditioning", "Private bathroom with bathtub", "Hot & cold shower", "Free Wi-Fi", "Flat-screen TV", "Extra beds / family bedding", "Complimentary toiletries", "Mountain & garden views"]','["images/rm4.jpg", "images/lounge2.jpg", "images/bath6.jpg"]'),
('Opal','Family Room for up to 5 guests','Generous space for the whole family, with room to rest, gather and unwind together. Wake up to fresh mountain air and step out to the pool and gardens.','["Air-conditioning", "Private bathroom with bathtub", "Hot & cold shower", "Free Wi-Fi", "Flat-screen TV", "Extra beds / family bedding", "Complimentary toiletries", "Mountain & garden views"]','["images/rm5.jpg", "images/lounge3.jpg", "images/bath2.jpg"]'),
('Event Hall','Intimate celebrations framed by tropical gardens','Our Event Hall hosts intimate celebrations, family gatherings and corporate events, framed by tropical gardens and open timber architecture. Host a birthday, reunion, christening, team-building or business meeting with the foothills as your backdrop.','["Tables & chairs", "Sound system / microphone", "Lighting", "Garden access", "Free parking", "Restrooms", "Nearby pool & lobby lounge", "On-site assistance"]','["images/event.jpg", "images/lobby.jpg", "images/restau1.jpg", "images/pool1.jpg"]');

-- v30: guest notifications (bell on the guest website, incl. the 30-minute check-out reminder)
-- ---------- Guest notifications (bell on the guest website: check-out reminder, booking confirmed, payment not received ...) ----------
CREATE TABLE IF NOT EXISTS guest_notifications(
  id INT AUTO_INCREMENT PRIMARY KEY,
  customer_id INT NOT NULL,
  reservation_id VARCHAR(16) NULL,
  kind VARCHAR(20) NOT NULL,                  -- 'checkout' / 'confirmed' / 'payment' / 'stay' / 'info'
  title VARCHAR(120) NOT NULL,
  body VARCHAR(400) NOT NULL,
  dedupe VARCHAR(60) NULL,                    -- e.g. 'co30:R-1042' so the same reminder is only sent once
  is_read TINYINT(1) NOT NULL DEFAULT 0,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_dedupe(customer_id, dedupe),
  INDEX(customer_id, is_read, id),
  INDEX(created_at),
  FOREIGN KEY(customer_id) REFERENCES customers(id) ON DELETE CASCADE
);
