-- ============================================================
--  OPTIONAL demo data so the portal is not empty (good for the defense/demo).
--  Import AFTER bellavista.sql, ONCE.  Dates are relative to today, so it always looks current.
--  To start clean for real use, just import bellavista.sql again (this erases everything).
-- ============================================================
USE bellavista;

-- Guest website accounts for the demo guests (login with the email; password = first name in lowercase + 123)
INSERT IGNORE INTO customers(name,first_name,middle_name,last_name,email,phone,password_hash) VALUES
 ('Carmela Zhayne Perilla','Carmela','Zhayne','Perilla','carmela.perilla@example.com','09171234567','$2y$10$35lcR9Mj9w04SxjrIZMpp.iE0AxwamRsEp3maimuVOOBA13sYJ.CG'),
 ('Lance Andrey Silva','Lance','Andrey','Silva','lance.silva@example.com','09182345678','$2y$10$QaTrlkaMNWTh48W3XCAIz.B8iL44WfDQ5/lENcZL1NQv.D9Wq2GY6'),
 ('Lara Janelle Lucero','Lara','Janelle','Lucero','lara.lucero@example.com','09193456789','$2y$10$c2qj49GJD1iOzJKqDYcBM.nxC/fLgaazKr/vbLdJwPPa54qSbkeOW'),
 ('Erica Gail Reano','Erica','Gail','Reano','erica.reano@example.com','09204567890','$2y$10$Qq5QDf9NEY2SNipdzHavd.PhMGe9MDwX7gUo5P7vL7mW/rv9sJN9a'),
 ('Jhed Yvan Perilla','Jhed','Yvan','Perilla','jhed.perilla@example.com','09215678901','$2y$10$WxfdLXEVlErZies1wvkF/uZnxvkXjtDE7538/aKz/EZZui.OMsYEG'),
 ('Krista Mourine Barza','Krista','Mourine','Barza','krista.barza@example.com','09226789012','$2y$10$jdN7.tnIDyZNetE7z0QdsuzBPeBms/Z3L72qd9.fnswYIvsJ.DvMe'),
 ('Franchesca Margaux Cabungcal','Franchesca','Margaux','Cabungcal','franchesca.cabungcal@example.com','09237890123','$2y$10$hn9DEOrxGX/oGarudNejOOkFKo0BiPcl5YvpXYVPs6k1aUzHFVsbO'),
 ('Ronan Adigue','Ronan',NULL,'Adigue','ronan.adigue@example.com','09248901234','$2y$10$ru9nHSAx3jIm4tX/lAJIR.QgnjhjNsZL5WUvC.tDHUYFc7EKa3jTq'),
 ('Kyla Maloles','Kyla',NULL,'Maloles','kyla.maloles@example.com','09259012345','$2y$10$kP7IoOfSvq9tozNPNd/B9OCJwfxtQNtVK67kat4yNY5j8/2Dkq1nK'),
 ('Shaquira Luna','Shaquira',NULL,'Luna','shaquira.luna@example.com','09260123456','$2y$10$.3Ic29WHL7EGIXrUIB9ABu5CG1H2Km70Tf6Le7aZiJtOTnYpSu7e.');

INSERT INTO reservations
 (id, customer_id, guest_name, email, phone, unit, room_no, check_in, check_out, pax, event_type, event_start, event_hours,
  nights, base_amount, extra_fee, total, downpayment, status, source, created_by, refund_status, refundable, cancelled_at, cancel_reason)
VALUES
 ('DEMO-101',(SELECT id FROM customers WHERE email='carmela.perilla@example.com'),'Carmela Zhayne Perilla','carmela.perilla@example.com','09171234567','Amethyst','101', CURDATE()-INTERVAL 1 DAY, CURDATE()+INTERVAL 1 DAY, 3,NULL,NULL,NULL, 2, 7000, 1000, 8000, 4000,'Checked-in','walk-in','receptionist','None',NULL,NULL,NULL),
 ('DEMO-102',(SELECT id FROM customers WHERE email='lance.silva@example.com'),'Lance Andrey Silva','lance.silva@example.com','09182345678','Diamond','111', CURDATE()+INTERVAL 2 DAY, CURDATE()+INTERVAL 4 DAY, 5,NULL,NULL,NULL, 2, 12000, 0, 12000, 6000,'Approved','walk-in','receptionist','None',NULL,NULL,NULL),
 ('DEMO-103',(SELECT id FROM customers WHERE email='lara.lucero@example.com'),'Lara Janelle Lucero','lara.lucero@example.com','09193456789','Event Hall','Hall', CURDATE()+INTERVAL 7 DAY, CURDATE()+INTERVAL 8 DAY, 35,'Birthday party','08:00:00',14, 1, 15000, 2500, 17500, 8750,'Pending','walk-in','receptionist','None',NULL,NULL,NULL),
 ('DEMO-104',(SELECT id FROM customers WHERE email='erica.reano@example.com'),'Erica Gail Reano','erica.reano@example.com','09204567890','Emerald','201', CURDATE()-INTERVAL 20 DAY, CURDATE()-INTERVAL 18 DAY, 2,NULL,NULL,NULL, 2, 7000, 0, 7000, 3500,'Completed','walk-in','receptionist','None',NULL,NULL,NULL),
 ('DEMO-105',(SELECT id FROM customers WHERE email='jhed.perilla@example.com'),'Jhed Yvan Perilla','jhed.perilla@example.com','09215678901','Ruby','211', CURDATE()-INTERVAL 45 DAY, CURDATE()-INTERVAL 42 DAY, 4,NULL,NULL,NULL, 3, 18000, 0, 18000, 9000,'Completed','walk-in','receptionist','None',NULL,NULL,NULL),
 ('DEMO-106',(SELECT id FROM customers WHERE email='krista.barza@example.com'),'Krista Mourine Barza','krista.barza@example.com','09226789012','Sapphire','301', CURDATE()+INTERVAL 5 DAY, CURDATE()+INTERVAL 6 DAY, 2,NULL,NULL,NULL, 1, 3500, 0, 3500, 1750,'Cancelled','walk-in','receptionist','Refunded',1, NOW()-INTERVAL 2 DAY,'Change of plans'),
 ('DEMO-107',(SELECT id FROM customers WHERE email='franchesca.cabungcal@example.com'),'Franchesca Margaux Cabungcal','franchesca.cabungcal@example.com','09237890123','Opal','311', CURDATE()+INTERVAL 1 DAY, CURDATE()+INTERVAL 3 DAY, 4,NULL,NULL,NULL, 2, 12000, 0, 12000, 6000,'Cancelled','walk-in','receptionist','Non-refundable',0, NOW(),'Family emergency'),
 ('DEMO-108',(SELECT id FROM customers WHERE email='ronan.adigue@example.com'),'Ronan Adigue','ronan.adigue@example.com','09248901234','Event Hall','Hall', CURDATE()-INTERVAL 70 DAY, CURDATE()-INTERVAL 69 DAY, 30,'Wedding','08:00:00',14, 1, 15000, 0, 15000, 7500,'Completed','walk-in','receptionist','None',NULL,NULL,NULL),
 ('DEMO-109',(SELECT id FROM customers WHERE email='kyla.maloles@example.com'),'Kyla Maloles','kyla.maloles@example.com','09259012345','Amethyst','101', CURDATE()-INTERVAL 100 DAY, CURDATE()-INTERVAL 98 DAY, 2,NULL,NULL,NULL, 2, 7000, 0, 7000, 3500,'Completed','walk-in','receptionist','None',NULL,NULL,NULL),
 ('DEMO-110',(SELECT id FROM customers WHERE email='shaquira.luna@example.com'),'Shaquira Luna','shaquira.luna@example.com','09260123456','Sapphire','301', CURDATE()+INTERVAL 10 DAY, CURDATE()+INTERVAL 12 DAY, 3,NULL,NULL,NULL, 2, 7000, 1000, 8000, 4000,'Pending','walk-in','receptionist','None',NULL,NULL,NULL),
 ('DEMO-112',(SELECT id FROM customers WHERE email='lance.silva@example.com'),'Lance Andrey Silva','lance.silva@example.com','09182345678','Emerald','201', CURDATE()-INTERVAL 85 DAY, CURDATE()-INTERVAL 83 DAY, 2,NULL,NULL,NULL, 2, 7000, 0, 7000, 3500,'Completed','walk-in','receptionist','None',NULL,NULL,NULL);

INSERT INTO payments (reservation_id, amount, method, kind, note, received_by, created_at) VALUES
 ('DEMO-101', 4000,'Cash at desk','downpayment','Downpayment','receptionist', NOW()-INTERVAL 5 DAY),
 ('DEMO-102', 6000,'GCash','downpayment','Downpayment','receptionist', NOW()-INTERVAL 3 DAY),
 ('DEMO-104', 3500,'Cash at desk','downpayment','Downpayment','receptionist', NOW()-INTERVAL 27 DAY),
 ('DEMO-104', 3500,'Cash at desk','balance','Paid at check-in','receptionist', NOW()-INTERVAL 20 DAY),
 ('DEMO-105', 9000,'Bank transfer','downpayment','Downpayment','receptionist', NOW()-INTERVAL 52 DAY),
 ('DEMO-105', 9000,'Cash at desk','balance','Paid at check-in','receptionist', NOW()-INTERVAL 45 DAY),
 ('DEMO-106', 1750,'Cash at desk','downpayment','Downpayment','receptionist', NOW()-INTERVAL 4 DAY),
 ('DEMO-106',-1750,'Refund','refund','Refund - cancelled 3+ days before check-in','receptionist', NOW()-INTERVAL 2 DAY),
 ('DEMO-107', 6000,'GCash','downpayment','Downpayment','receptionist', NOW()-INTERVAL 4 DAY),
 ('DEMO-108', 7500,'Bank transfer','downpayment','Downpayment','receptionist', NOW()-INTERVAL 77 DAY),
 ('DEMO-108', 7500,'Cash at desk','balance','Paid at check-in','receptionist', NOW()-INTERVAL 70 DAY),
 ('DEMO-109', 3500,'Cash at desk','downpayment','Downpayment','receptionist', NOW()-INTERVAL 107 DAY),
 ('DEMO-109', 3500,'Cash at desk','balance','Paid at check-in','receptionist', NOW()-INTERVAL 100 DAY),
 ('DEMO-112', 3500,'Cash at desk','downpayment','Downpayment','receptionist', NOW()-INTERVAL 92 DAY),
 ('DEMO-112', 3500,'Cash at desk','balance','Paid at check-in','receptionist', NOW()-INTERVAL 85 DAY);

-- One room-service request from the checked-in guest, so the queue is not empty
INSERT INTO service_requests (reservation_id, kind, note, total, status) VALUES ('DEMO-101','food','Please no onions',470,'New');
INSERT INTO service_items (request_id, name, price, qty) VALUES
 (LAST_INSERT_ID(),'Chicken Adobo with rice',320,1),(LAST_INSERT_ID(),'Iced tea',100,1),(LAST_INSERT_ID(),'Bottled water',50,1);
