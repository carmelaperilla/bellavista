-- ============================================================
--  Bella Vista Hotel & Events Place : the ONE database file
--  (guest website + receptionist + super admin portal)
--
--  phpMyAdmin > Import > choose this file > Go.
--  WARNING: this re-creates the database `bellavista`, so
--  importing again erases all existing data.
-- ============================================================
DROP DATABASE IF EXISTS bellavista;
CREATE DATABASE bellavista CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE bellavista;

-- ---------- Staff (admin portal logins) ----------
CREATE TABLE staff(
  id INT AUTO_INCREMENT PRIMARY KEY,
  username VARCHAR(50) NOT NULL UNIQUE,
  full_name VARCHAR(100) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  role ENUM('super_admin','receptionist','housekeeping') NOT NULL DEFAULT 'receptionist',
  must_change_pw TINYINT(1) NOT NULL DEFAULT 0,     -- 1 = the next login must choose a new password (starter / newly created accounts)
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ---------- Room types and facilities, with rates and capacities from the project document ----------
CREATE TABLE units(
  code VARCHAR(20) PRIMARY KEY,
  type ENUM('std','fam','hall') NOT NULL,
  base_capacity INT NOT NULL,                       -- guests covered by the base rate
  max_capacity INT NOT NULL,                        -- absolute maximum
  rate DECIMAL(10,2) NOT NULL,                      -- per night (Event Hall: base price for the 4-hour block)
  extra_fee DECIMAL(10,2) NOT NULL DEFAULT 0        -- per guest above base_capacity
);

-- ---------- Physical rooms: each room type has several numbered rooms on different floors ----------
CREATE TABLE rooms(
  room_no VARCHAR(20) PRIMARY KEY,
  floor TINYINT NOT NULL DEFAULT 1,
  unit VARCHAR(20) NOT NULL,
  FOREIGN KEY(unit) REFERENCES units(code)
);

-- ---------- Guest website accounts ----------
CREATE TABLE customers(
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  email VARCHAR(100) UNIQUE NOT NULL,
  phone VARCHAR(30) NULL,
  password_hash VARCHAR(255) NULL,
  first_name VARCHAR(60) NULL, middle_name VARCHAR(60) NULL, last_name VARCHAR(60) NULL,   -- name is first + middle + last
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ---------- Reservations (online bookings and walk-in / phone bookings) ----------
CREATE TABLE reservations(
  id VARCHAR(16) PRIMARY KEY,
  booking_id VARCHAR(16) NULL,                      -- rooms booked together (2 x Amethyst + Event Hall ...) share one booking_id
  guest_name VARCHAR(100) NOT NULL,
  email VARCHAR(100),
  phone VARCHAR(30),
  unit VARCHAR(20) NOT NULL,
  room_no VARCHAR(20) NULL,
  check_in DATE NOT NULL,                           -- check-in time: 2:00 PM
  check_out DATE NOT NULL,                          -- check-out time: 12:00 NN
  pax INT NOT NULL,
  event_type VARCHAR(40) NULL, event_start TIME NULL, event_hours TINYINT NULL,
  nights INT NOT NULL DEFAULT 1,
  base_amount DECIMAL(10,2) NOT NULL DEFAULT 0,     -- rate x nights (+ extension hours for the hall)
  extra_fee DECIMAL(10,2) NOT NULL DEFAULT 0,       -- additional-guest fee
  total DECIMAL(10,2) NOT NULL,                     -- base_amount + extra_fee
  downpayment DECIMAL(10,2) NOT NULL,               -- amount asked to confirm the booking
  status ENUM('Pending','Approved','Checked-in','Completed','Cancelled','No-show') NOT NULL DEFAULT 'Pending',
  source ENUM('online','walk-in') NOT NULL DEFAULT 'online',
  created_by VARCHAR(50),
  customer_id INT NULL,
  refund_status ENUM('None','Refund due','Refunded','Non-refundable') NOT NULL DEFAULT 'None',
  notes VARCHAR(500) NULL,
  id_type VARCHAR(60) NULL,                         -- walk-in guests: type of valid ID shown at the desk (never the ID number)
  cancelled_at DATETIME NULL,
  cancel_reason VARCHAR(255) NULL,
  refundable TINYINT(1) NULL,                       -- set on cancellation: 1 = cancelled 3+ days before check-in
  deposit_amount DECIMAL(10,2) NOT NULL DEFAULT 0,  -- refundable security deposit, collected at check-in (not part of total)
  deposit_status ENUM('None','Held','Refunded','Partly refunded','Forfeited') NOT NULL DEFAULT 'None',
  deposit_deducted DECIMAL(10,2) NOT NULL DEFAULT 0, -- kept for damage / loss at check-out
  deposit_note VARCHAR(255) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(unit) REFERENCES units(code),
  FOREIGN KEY(room_no) REFERENCES rooms(room_no),
  FOREIGN KEY(customer_id) REFERENCES customers(id) ON DELETE SET NULL,
  INDEX(unit,check_in,check_out),
  INDEX(status),
  INDEX(room_no,check_in,check_out),
  INDEX(booking_id),
  INDEX(customer_id)
);

-- ---------- Money received (positive) or refunded (negative). A reservation's paid amount is always SUM(amount) here. ----------
CREATE TABLE payments(
  id INT AUTO_INCREMENT PRIMARY KEY,
  reservation_id VARCHAR(16) NOT NULL,
  amount DECIMAL(10,2) NOT NULL,
  method VARCHAR(30) NOT NULL,
  reference VARCHAR(60),
  kind ENUM('downpayment','balance','refund') NOT NULL,
  note VARCHAR(255) NULL,
  received_by VARCHAR(50),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(reservation_id) REFERENCES reservations(id) ON DELETE RESTRICT,   -- money records can never disappear with a reservation
  INDEX(reservation_id),
  INDEX(created_at)
);

-- ---------- Room service ----------
CREATE TABLE menu_items(
  id INT AUTO_INCREMENT PRIMARY KEY,
  category VARCHAR(30) NOT NULL,
  name VARCHAR(80) NOT NULL,
  price DECIMAL(8,2) NOT NULL,
  available TINYINT(1) NOT NULL DEFAULT 1,
  ingredients VARCHAR(400) NULL,                    -- shown to guests (the ? next to each dish) because of food allergies
  allergens VARCHAR(200) NULL
);
CREATE TABLE service_requests(
  id INT AUTO_INCREMENT PRIMARY KEY,
  reservation_id VARCHAR(16) NOT NULL,
  kind VARCHAR(20) NOT NULL,
  note VARCHAR(255) NULL,
  total DECIMAL(10,2) NOT NULL DEFAULT 0,
  status ENUM('New','In progress','Done','Cancelled') NOT NULL DEFAULT 'New',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(reservation_id) REFERENCES reservations(id) ON DELETE CASCADE
);
CREATE TABLE service_items(
  id INT AUTO_INCREMENT PRIMARY KEY,
  request_id INT NOT NULL,
  name VARCHAR(80) NOT NULL,
  price DECIMAL(8,2) NOT NULL,
  qty INT NOT NULL,
  FOREIGN KEY(request_id) REFERENCES service_requests(id) ON DELETE CASCADE
);

-- ---------- Guest reviews (one per guest account; only the guest can edit or delete it, staff cannot) ----------
CREATE TABLE reviews(
  id INT AUTO_INCREMENT PRIMARY KEY,
  customer_id INT NOT NULL UNIQUE,
  rating TINYINT NOT NULL,
  comment VARCHAR(1000) NOT NULL,
  anonymous TINYINT(1) NOT NULL DEFAULT 0,   -- 1 = guest chose to hide their name on the public site
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY(customer_id) REFERENCES customers(id) ON DELETE CASCADE
);

-- ---------- Settings, activity log, QR Ph payments ----------
CREATE TABLE settings(k VARCHAR(30) PRIMARY KEY, v VARCHAR(100) NOT NULL);
CREATE TABLE activity_log(
  id INT AUTO_INCREMENT PRIMARY KEY,
  username VARCHAR(50),
  action VARCHAR(255),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE payment_claims(          -- guest says "I paid, reference no. X"; staff verifies with one click
  id INT AUTO_INCREMENT PRIMARY KEY,
  customer_id INT NOT NULL,
  amount DECIMAL(10,2) NOT NULL,
  method VARCHAR(30) NOT NULL,
  reference VARCHAR(60) NOT NULL,
  ref_key VARCHAR(60) NOT NULL,                    -- reference in capitals without spaces/dashes, used to catch the same receipt being reused
  status VARCHAR(12) NOT NULL DEFAULT 'pending',   -- pending / confirmed / rejected / expired
  note VARCHAR(255) NULL,
  decided_by VARCHAR(50) NULL,
  decided_at DATETIME NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX(status), INDEX(customer_id), INDEX(ref_key),
  FOREIGN KEY(customer_id) REFERENCES customers(id) ON DELETE CASCADE
);
CREATE TABLE payment_claim_items(     -- which reservations a claim pays for (one claim can cover several rooms)
  claim_id INT NOT NULL,
  reservation_id VARCHAR(16) NOT NULL,
  PRIMARY KEY(claim_id, reservation_id),
  FOREIGN KEY(claim_id) REFERENCES payment_claims(id) ON DELETE CASCADE,
  FOREIGN KEY(reservation_id) REFERENCES reservations(id) ON DELETE CASCADE
);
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
CREATE TABLE notifications(           -- pop-up alerts for staff: new booking, payment sent, booking confirmed
  id INT AUTO_INCREMENT PRIMARY KEY,
  kind VARCHAR(20) NOT NULL,
  title VARCHAR(120) NOT NULL,
  body VARCHAR(255) NOT NULL,
  reservation_id VARCHAR(30) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE housekeeping(            -- Available / Occupied / Needs Cleaning / Under Maintenance / Ready for Check-in
  room_no VARCHAR(20) PRIMARY KEY,
  status VARCHAR(20) NOT NULL DEFAULT 'Available',
  updated_by VARCHAR(50) NULL,
  note VARCHAR(255) NULL,               -- what is wrong, written by the person who reported the problem
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);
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
INSERT IGNORE INTO settings(k,v) VALUES ('schema_v23_dep','1');

-- ---------- Sign-in protection ----------
CREATE TABLE login_attempts(          -- failed logins, so the lock-out cannot be dodged by dropping the cookie
  id INT AUTO_INCREMENT PRIMARY KEY,
  scope VARCHAR(10) NOT NULL,         -- 'staff' / 'guest' / 'signup'
  ident VARCHAR(100) NOT NULL,        -- username or email (lower case)
  ip VARCHAR(45) NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX(scope, ident, created_at), INDEX(scope, ip, created_at)
);

CREATE TABLE chat_threads(            -- customer service chat: one conversation per visitor (bot answers first, staff can take over)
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
CREATE TABLE chat_messages(
  id INT AUTO_INCREMENT PRIMARY KEY,
  thread_id INT NOT NULL,
  sender ENUM('guest','bot','staff') NOT NULL,
  staff_name VARCHAR(60) NULL,
  body VARCHAR(1500) NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX(thread_id, id),
  FOREIGN KEY(thread_id) REFERENCES chat_threads(id) ON DELETE CASCADE
);

-- ---------- Guest notifications (bell on the guest website: check-out reminder, booking confirmed, payment not received ...) ----------
CREATE TABLE guest_notifications(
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

-- ============================================================
--  Starting data
-- ============================================================
INSERT INTO units(code,type,base_capacity,max_capacity,rate,extra_fee) VALUES
 ('Amethyst','std',2,3,3500,1000),('Emerald','std',2,3,3500,1000),('Sapphire','std',2,3,3500,1000),
 ('Diamond','fam',5,5,6000,0),('Ruby','fam',5,5,6000,0),('Opal','fam',5,5,6000,0),
 ('Event Hall','hall',30,40,15000,500);

-- SAMPLE room numbers and floors. Change them in the portal: Manage > Room inventory.
INSERT INTO rooms(room_no,floor,unit) VALUES
 ('101',1,'Amethyst'),('102',1,'Amethyst'),('103',1,'Amethyst'),
 ('201',2,'Emerald'),('202',2,'Emerald'),('203',2,'Emerald'),
 ('301',3,'Sapphire'),('302',3,'Sapphire'),('303',3,'Sapphire'),
 ('111',1,'Diamond'),('112',1,'Diamond'),
 ('211',2,'Ruby'),('212',2,'Ruby'),
 ('311',3,'Opal'),('312',3,'Opal'),
 ('Hall',1,'Event Hall');

INSERT INTO settings VALUES ('downpayment_pct','50'),('hall_ext_rate','0'),('maint_at','0'),('deposit_room','1000'),('deposit_hall','5000'),('schema_v22','1');

-- SAMPLE room-service menu. Edit it any time in the portal: Manage > Room service menu.
INSERT INTO menu_items(category,name,price,ingredients,allergens) VALUES
 ('Breakfast','Tapsilog (beef tapa, garlic rice, egg)',280,'Beef tapa (beef, soy sauce, garlic, calamansi, sugar), garlic rice, fried egg, cooking oil','Soy, egg'),
 ('Breakfast','Longsilog (longganisa, garlic rice, egg)',260,'Pork longganisa (pork, garlic, sugar, vinegar, spices), garlic rice, fried egg, cooking oil','Egg. May contain soy'),
 ('Breakfast','Pancakes with maple syrup',220,'Wheat flour, milk, egg, butter, sugar, baking powder, maple syrup','Wheat (gluten), milk, egg'),
 ('Mains','Chicken Adobo with rice',320,'Chicken, soy sauce, vinegar, garlic, black peppercorns, bay leaf, cooking oil, steamed rice','Soy, wheat (in soy sauce)'),
 ('Mains','Sinigang na Baboy with rice',360,'Pork, tamarind, tomato, onion, radish, string beans, taro, water spinach, fish sauce, steamed rice','Fish (fish sauce)'),
 ('Mains','Pancit Canton',250,'Wheat noodles, chicken, pork, shrimp, cabbage, carrot, snow peas, soy sauce, oyster sauce, garlic, onion','Wheat (gluten), soy, shellfish (shrimp, oyster sauce). Noodles may contain egg'),
 ('Mains','Club sandwich with fries',290,'Toasted white bread, chicken, bacon, fried egg, lettuce, tomato, cheese, mayonnaise, potato fries','Wheat (gluten), egg, milk, soy'),
 ('Snacks','French fries',150,'Potatoes, cooking oil, salt','None known. Fried in shared oil'),
 ('Snacks','Fresh fruit platter',220,'Seasonal fruits: watermelon, pineapple, papaya, mango, banana','None known'),
 ('Snacks','Halo-halo',180,'Shaved ice, evaporated milk, sweetened beans, saba banana, nata de coco, macapuno, leche flan, ube halaya, ice cream','Milk, egg'),
 ('Drinks','Brewed coffee',90,'Brewed coffee. Sugar and milk on request','Milk (only if added)'),
 ('Drinks','Iced tea',100,'Black tea, sugar, lemon, ice','None known'),
 ('Drinks','Fresh mango shake',140,'Ripe mango, milk, sugar, ice','Milk'),
 ('Drinks','Bottled water',50,'Purified drinking water','None');

-- Portal logins. Both are flagged must_change_pw: the first login asks for a new password before anything else.
--   superadmin    / Admin@123
--   receptionist  / Reception@123
--   housekeeping  / Housekeeping@123
INSERT INTO staff(username,full_name,password_hash,role,must_change_pw) VALUES
 ('superadmin','Super Admin','$2y$10$vvJTSminYDgSWM7ME5An..WVP/7nyDiEisyr5jIjiCioC2xub2Eyq','super_admin',1),
 ('receptionist','Receptionist','$2y$10$HDTGD96jxoSlErjTrx37ROzO3UFutqQH/arOqMuiGVPKHGs22h5Z6','receptionist',1),
 ('housekeeping','Housekeeping','$2y$10$iluF5MbtYvRAdmEQD.EQ9.LykbuaNPS9DLz4JIz0DLkjnZg8fTk02','housekeeping',1);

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
  batch VARCHAR(40) NULL,                           -- v25: rows of one payment that covers several rooms share this code
  INDEX(batch),
  INDEX(status), INDEX(reservation_id), INDEX(ref_key)
);

-- ---------- Room details shown on the website (editable by the Super Admin) ----------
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
