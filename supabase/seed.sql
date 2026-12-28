-- Sample lots for local development and your first look at the live site.
-- Delete these from the admin area before launch.
-- Setting up sample listings isn't a correction: don't log these edits or alert anyone about them.
alter table public.lots disable trigger lot_corrections_log;

insert into public.lots (id, status, title, short_title, subtitle, vehicle_type, category, year, make, model, variant, body, engine, transmission, fuel, odometer, colour, seats, keys, suburb, state, postcode, backdrop, take, owner_note, service_history, known_faults, roadworthy_note, ppsr_clear, visual_grade, grade_paint, grade_interior, grade_tyres, tyre_tread, buy_now_price, start_price, current_bid, bid_count, starts_at, ends_at) values
(10432,'live','2009 Toyota Corolla Ascent','2009 Toyota Corolla','Ascent sedan. One owner. Dealer service history.','car','cars',2009,'Toyota','Corolla','Ascent','4-door sedan','1.8L 4-cyl','Auto','Petrol',214300,'Silver',5,2,'Eagle Farm','QLD','4009','sun',
 'A one-owner Corolla Ascent with a complete dealer service history. 1.8-litre petrol, four-speed automatic, air conditioning and cruise control. Two keys and the logbooks are included.',
 'Bought in 2011 and serviced at the same dealer since. Selling as we have moved to a seven-seater.',
 'Dealer stamped logbook','None declared','Not included','t','B','B','B','C','FL 4.5 · FR 4.0 · RL 5.5 · RR 5.0 mm',null,500,500,0, now(), now() + interval '2 days 4 hours'),
(10588,'live','2014 Isuzu NPR 45-155 Tipper','2014 Isuzu NPR Tipper','4.5 t GVM tipper. Drivable on a car licence.','truck','trucks',2014,'Isuzu','NPR','45-155','Tipper','5.2L turbo-diesel','Manual','Diesel',312000,'White',3,1,'Toowoomba','QLD','4350','lime',
 'Isuzu NPR 45-155 tipper with a 4,500 kg GVM, drivable on a car licence. 5.2-litre turbo-diesel with a manual gearbox. The hoist was serviced last year. Used by an owner-driver for landscaping supplies.',
 'Used for landscaping supplies. Selling on retirement.',
 'Partial','Worn driver seat','Not included','t','B','C','B','B',null,null,5000,5000,0, now(), now() + interval '5 hours'),
(10611,'live','2012 Mazda2 Neo','2012 Mazda2 Neo','Five-door hatch. Automatic. Economical 1.5-litre.','car','cars',2012,'Mazda','2','Neo','5-door hatch','1.5L 4-cyl','Auto','Petrol',168900,'Red',5,1,'Parramatta','NSW','2150','berry',
 'Mazda2 Neo five-door hatch with the 1.5-litre petrol engine and four-speed automatic. Compact and economical, with low running costs. Suited to a first car.',
 'Our daughter''s first car. No longer needed after a move interstate.',
 'Some receipts','None declared','Not included','t','C','C','B','C',null,null,500,500,0, now(), now() + interval '1 day 9 hours'),
(10599,'live','2017 Ford Ranger XLT 3.2','2017 Ford Ranger XLT','Dual cab 4x4. Towbar, tub liner, full logbooks.','ute','utes',2017,'Ford','Ranger','XLT 3.2','Dual-cab ute','3.2L 5-cyl diesel','Auto','Diesel',142000,'Blue',5,2,'Dandenong','VIC','3175','sky',
 'PX2 Ranger XLT dual cab 4x4 with the 3.2-litre five-cylinder turbo-diesel and six-speed automatic. Former fleet vehicle with a full logbook service history. Fitted with a towbar and tub liner.',
 'Company vehicle, replaced under our fleet cycle.',
 'Full logbook','None declared','Not included','t','B','B','B','B',null,null,5000,5000,0, now(), now() + interval '3 hours 40 minutes'),
(10620,'live','2006 Holden Commodore VE Omega','2006 Holden Commodore','Omega sedan. 3.6-litre V6. Garaged.','car','cars',2006,'Holden','Commodore','VE Omega','4-door sedan','3.6L V6','Auto','Petrol',231500,'White',5,1,'Elizabeth','SA','5112','tangerine',
 'VE Commodore Omega sedan with the 3.6-litre V6 and automatic transmission. Seats five with a large boot. Garaged by its previous owner.',
 'My father''s car. Always garaged.',
 'Some receipts','Dash rattle','Not included','t','C','C','C','C',null,null,500,500,0, now(), now() + interval '38 minutes'),
(10633,'live','2015 Hyundai i30 Active','2015 Hyundai i30 Active','Five-door hatch. Reversing camera. Full logbook.','car','cars',2015,'Hyundai','i30','Active','5-door hatch','1.8L 4-cyl','Auto','Petrol',121400,'Grey',5,2,'Moonah','TAS','7009','lilac',
 'GD i30 Active hatch with the 1.8-litre petrol engine and six-speed automatic. Reversing camera, Bluetooth and cruise control. Full logbook service history and two keys.',
 'Our second car, used mainly for school runs.',
 'Full logbook','None declared','Not included','t','A','A','A','B',null,8900,1000,1000,0, now(), now() + interval '2 days 11 hours'),
(10590,'live','2008 Kenworth T401 Prime Mover','2008 Kenworth T401','Owner-driver prime mover. Rebuilt at 850,000 km.','truck','trucks',2008,'Kenworth','T401','','Prime mover','Cummins ISX','Manual','Diesel',1120000,'Red',2,1,'Townsville','QLD','4810','coral',
 'Kenworth T401 prime mover with a Cummins ISX and manual transmission. Owner-driven on north Queensland runs, with full service records. The engine was rebuilt at 850,000 km.',
 'My truck for nine years on north Queensland runs.',
 'Full records','Oil weep, monitored','Not included','t','C','C','C','C',null,null,10000,10000,0, now(), now() + interval '6 hours 55 minutes');

insert into public.lot_private (lot_id, reserve_price, seller_name, seller_phone, seller_address) values
(10432, 3200, 'Sample Seller', '0400000000', 'Sample address, Eagle Farm QLD 4009'),
(10588, 30000, 'Sample Seller', '0400000000', 'Sample address, Toowoomba QLD 4350'),
(10611, null, 'Sample Seller', '0400000000', 'Sample address, Parramatta NSW 2150'),
(10599, 24000, 'Sample Seller', '0400000000', 'Sample address, Dandenong VIC 3175'),
(10620, null, 'Sample Seller', '0400000000', 'Sample address, Elizabeth SA 5112'),
(10633, 5800, 'Sample Seller', '0400000000', 'Sample address, Moonah TAS 7009'),
(10590, 50000, 'Sample Seller', '0400000000', 'Sample address, Townsville QLD 4810');

insert into public.lot_flaws (lot_id, title, note, sort) values
(10432,'Scuff, rear bumper','Cosmetic, about 8 cm.',1),(10432,'Stone chip, windscreen','Outside the driver''s view.',2),(10432,'Seat bolster wear','Fabric intact, no tears.',3),
(10588,'Tray dents','Normal tipper wear.',1),(10588,'Cracked mirror housing','Glass fine.',2),
(10611,'Faded roof paint','Sun damage, cosmetic.',1),(10611,'Kerbed alloy wheel','Front left.',2),
(10599,'Tub liner scratches','Normal use.',1),(10599,'Small door ding','Rear passenger door.',2),
(10620,'Clear coat peeling','Bonnet and roof.',1),(10620,'Headlight haze','Both sides.',2),
(10633,'Light swirl marks','Paint, polishable.',1),
(10590,'Stone-chipped bullbar','Cosmetic.',1),(10590,'Oil weep','Noted in report.',2);

-- Samples from the other categories (motorbikes, caravans, boats)
insert into public.lots (id, status, title, short_title, subtitle, vehicle_type, category, kind, year, make, model, variant, body, engine, engine_cc, lams, transmission, fuel, odometer, hours, berths, length_m, colour, seats, keys, suburb, state, postcode, backdrop, take, owner_note, service_history, known_faults, roadworthy_note, ppsr_clear, visual_grade, grade_paint, grade_interior, grade_tyres, buy_now_price, start_price, current_bid, bid_count, starts_at, ends_at, published_at) values
(10660,'live','2020 Yamaha MT-07 LAMS','2020 Yamaha MT-07','LAMS approved. One owner. Garaged.','bike','motorbikes','road',2020,'Yamaha','MT-07','LAMS','Naked','689cc parallel twin',689,true,'Manual','Petrol',12400,null,null,null,'Grey',2,2,'Geelong','VIC','3220','berry',
 'Learner-approved MT-07 with the 689 cc parallel twin. One owner from new, dealer serviced and garaged. Never dropped, as declared by the seller.',
 'Bought new for my learner licence. Serviced on time.','Dealer serviced','None declared','Not included','t','A','A','A','B',null,3000,3000,0, now(), now() + interval '1 day 6 hours', now()),
(10661,'live','2016 Jayco Starcraft Pop-top','2016 Jayco Starcraft','Pop-top. Sleeps four. Annual bearing service.','caravan','caravans','pop-top',2016,'Jayco','Starcraft','16.55-3','Pop-top caravan',null,null,null,null,null,null,null,4,5.6,'White',null,2,'Toowoomba','QLD','4350','mint',
 'Jayco Starcraft pop-top, 5.6 m, sleeping four. Light enough to tow with a mid-size SUV. Canvas in good condition for its age. Wheel bearings serviced annually.',
 'Our family van for six summers. Upgrading to a hybrid camper.','Annual bearing service','Awning arm sticks','Not included','t','B','B','B','B',null,10000,10000,0, now(), now() + interval '3 days', now()),
(10662,'live','2019 Quintrex 420 Hornet','2019 Quintrex Hornet','4.2 m tinny with 40 hp Yamaha and trailer.','boat','boats','tinny',2019,'Quintrex','Hornet','420','Open aluminium boat','40hp Yamaha outboard',null,null,null,'Petrol',null,140,null,4.2,'Silver',4,1,'Bunbury','WA','6230','blueberry',
 'Quintrex Hornet 420 open aluminium boat with a 40 hp Yamaha outboard, on its own trailer. 140 hours. Easy to launch and retrieve single-handed.',
 'Used for estuary fishing a few times a year. Outboard serviced each season.','Outboard serviced yearly','None declared','Not included','t','B','B','B','B',null,6000,6000,0, now(), now() + interval '4 days', now());

insert into public.lot_private (lot_id, reserve_price, seller_name, seller_phone, seller_address) values
(10660, null, 'Sample Seller', '0400000000', 'Sample address, Geelong VIC 3220'),
(10661, null, 'Sample Seller', '0400000000', 'Sample address, Toowoomba QLD 4350'),
(10662, null, 'Sample Seller', '0400000000', 'Sample address, Bunbury WA 6230');

select setval('public.lot_number_seq', 10700);
update public.lots set featured = true where id = 10432;

-- Sample consultant and partners so the finance, insurance and inspection tools have something to show.
-- They're marked as samples: replace them with your real consultants and signed partners before launch.
insert into public.consultants (name, title, phone, email, is_default) values
  ('Sample Consultant', 'Vehicle consultant', '1300 000 000', 'sales@tyrebiter.com.au', true);
update public.lots set consultant_id = (select id from public.consultants where is_default) where consultant_id is null;

insert into public.partners (kind, slug, name, licence, blurb, rate_from, comparison_rate, comparison_basis, establishment_fee, monthly_fee, min_amount, max_amount, min_term_months, max_term_months, referral_url, commission_note, sample, active, sort) values
  ('finance', 'sample-lender-a', 'Sample Lender A', 'ACL 000001 (sample)', 'Secured truck loans for private buyers and businesses.', 7.49, 8.12, '$30,000 secured loan over 5 years', 395, 8, 5000, 150000, 12, 84, 'https://example.com/apply?amount={amount}&term={term}', 'Sample: Tyrebiter receives up to $1,500 from this lender if your loan settles.', true, true, 1),
  ('finance', 'sample-lender-b', 'Sample Lender B', 'ACL 000002 (sample)', 'Truck and equipment finance, including for ABN holders.', 8.95, 9.60, '$30,000 secured loan over 5 years', 250, 10, 3000, 250000, 12, 84, 'https://example.com/apply?amount={amount}&term={term}', 'Sample: Tyrebiter receives up to $1,200 from this lender if your loan settles.', true, true, 2),
  ('finance', 'sample-broker-c', 'Sample Broker C', 'ACL 000003 (sample)', 'A broker comparing 30+ lenders.', 6.99, 7.85, '$30,000 secured loan over 5 years', 490, 0, 5000, 200000, 24, 84, 'https://example.com/quote?amount={amount}&term={term}', 'Sample: Tyrebiter receives 0.8% of the amount borrowed from this broker if your loan settles.', true, true, 3);

insert into public.partners (kind, slug, name, licence, blurb, features, pds_url, tmd_url, referral_url, commission_note, sample, active, sort) values
  ('insurance', 'sample-insurer-a', 'Sample Insurer A', 'AFSL 000001 (sample)', 'Comprehensive and third party cover.', '{"agreed_value": "Agreed or market value", "new_car_replacement": "Under 2 years old", "choice_of_repairer": "Optional extra", "hire_car": "After theft", "excess_from": 600, "monthly_payments": "No extra cost", "roadside": "Optional extra"}', 'https://example.com/pds', 'https://example.com/tmd', 'https://example.com/quote?make={make}&model={model}&year={year}&postcode={postcode}', 'Sample: Tyrebiter receives $40 from this insurer if you buy a policy.', true, true, 1),
  ('insurance', 'sample-insurer-b', 'Sample Insurer B', 'AFSL 000002 (sample)', 'Truck cover, from light trucks to prime movers.', '{"agreed_value": "Market value", "new_car_replacement": "Under 3 years old", "choice_of_repairer": "Included", "hire_car": "Optional extra", "excess_from": 750, "monthly_payments": "Small fee", "roadside": "Included"}', 'https://example.com/pds', 'https://example.com/tmd', 'https://example.com/quote?make={make}&model={model}&year={year}&postcode={postcode}', 'Sample: Tyrebiter receives $40 from this insurer if you buy a policy.', true, true, 2),
  ('insurance', 'sample-compare-c', 'Sample Comparison C', 'AFSL 000003 (sample)', 'Compares quotes from several insurers.', '{"agreed_value": "Depends on insurer", "new_car_replacement": "Depends on insurer", "choice_of_repairer": "Depends on insurer", "hire_car": "Depends on insurer", "monthly_payments": "Depends on insurer", "roadside": "Depends on insurer"}', null, null, 'https://example.com/compare?make={make}&model={model}&year={year}&postcode={postcode}', 'Sample: Tyrebiter receives $40 from this insurer if you buy a policy.', true, true, 3);

insert into public.partners (kind, slug, name, licence, blurb, price_from, turnaround, referral_url, commission_note, sample, active, sort) values
  ('inspection', 'sample-inspections', 'Sample Mobile Inspections', null, 'An independent mechanic inspects the vehicle where it is and sends you a written report with photos.', 249, 'Usually within 2 business days', null, 'Sample: Tyrebiter receives $30 from the inspection provider for each inspection.', true, true, 1);
insert into public.partner_private (partner_id, lead_email) select id, 'partners@tyrebiter.com.au' from public.partners where sample;
-- Booked on their own sites (migration 160): two companies that inspect, with where they work and what each does, and one that finds a mechanic.
insert into public.partners (kind, slug, name, blurb, price_from, turnaround, features, states, categories, referral_url, commission_note, sample, active, sort) values
  ('inspection', 'sample-inspector-a', 'Sample Inspection Company A', 'An inspector goes to the vehicle, checks it over and sends you a written report with photos.', 289, 'Usually within 2 business days', '{"checks": "More than 200 things", "drive": "Yes, when it''s registered", "under": "Yes", "scan": "Included", "paint": "Included", "photos": "30 or more"}', '{}', '{cars,caravans,motorbikes}', 'https://example.com/book?rego={plate}&state={state}&suburb={suburb}&vehicle={year}+{make}+{model}', 'Sample: Tyrebiter receives $25 from this company for each inspection booked.', true, true, 2),
  ('inspection', 'sample-inspector-b', 'Sample Inspection Company B', 'Trucks, trailers and buses, looked over by a heavy vehicle mechanic.', 420, 'Usually within 3 business days', '{"checks": "Engine, brakes, chassis and hydraulics", "drive": "On request", "under": "Yes", "scan": "Included", "photos": "Yes"}', '{QLD,NSW}', '{trucks,trailers,buses}', 'https://example.com/heavy?rego={plate}&state={state}', 'Sample: Tyrebiter receives $40 from this company for each inspection booked.', true, true, 3),
  ('mechanic', 'sample-mechanics', 'Sample Mechanic Finder', 'Quotes and bookings with workshops around Australia: servicing, repairs and inspections.', null, null, '{}', '{}', '{}', 'https://example.com/mechanics', 'Sample: Tyrebiter receives a fee from this company for each booking.', true, true, 1);

-- More sample trucks, around Queensland where we sell first, for the way the site runs now (collected from the seller).
-- The older database checks run with the depot settings and don't get these.
insert into public.lots (id, status, title, short_title, subtitle, vehicle_type, category, kind, year, make, model, variant, body, engine, transmission, fuel, odometer, colour, seats, keys, suburb, state, postcode, backdrop, take, owner_note, service_history, known_faults, roadworthy_note, ppsr_clear, visual_grade, grade_paint, grade_interior, grade_tyres, start_price, current_bid, bid_count, starts_at, ends_at, gvm_kg, registration, rego_plate, rego_state, rego_expiry, plates_note, vin)
select v.* from (values
(10701,'live','2017 Hino 500 Series FG 1628 Curtainsider','2017 Hino 500 Curtainsider','10-pallet curtainsider, tailgate loader, 1 owner.','truck','trucks','curtainsider',2017,'Hino','500 Series','FG 1628','Curtainsider','7.7L turbo-diesel','Auto','Diesel',412000,'White',3,2,'Wacol','QLD','4076','sky',
 'Hino 500 Series FG 1628 with a 10-pallet curtainsider body and a 1,500 kg tailgate loader. Allison automatic. One owner from new on metro distribution work, serviced by the Hino dealer.',
 'Our metro delivery truck since new. Replaced by a bigger unit.','Dealer serviced, books with the truck','Curtain on the driver''s side has two patches','Not included',true,'B','B','B','B',20000,20000,0, now(), now() + interval '2 days', 16000,
 'registered','SMPL01','QLD',(current_date + interval '5 months')::date, null::text, 'JHDFG8JPKXXX00701'),
(10702,'live','2015 Isuzu FVZ 1400 Tipper','2015 Isuzu FVZ Tipper','6x4 tipper, 10 m³ body. Hoist and PTO serviced.','truck','trucks','tipper',2015,'Isuzu','FVZ','1400','Tipper','7.8L turbo-diesel','Manual','Diesel',386000,'White',3,2,'Yatala','QLD','4207','lime',
 'Isuzu FVZ 1400 6x4 tipper with a 10 cubic metre steel body, two-way tailgate and a tarp. Nine-speed manual. Worked on civil jobs around the Gold Coast, with the hoist and PTO serviced this year.',
 'Bought for a subdivision contract that has finished.','Serviced every 20,000 km, records with the truck','Body floor is worn and has been plated','Not included',true,'C','C','B','B',30000,30000,0, now(), now() + interval '2 days 3 hours', 24000,
 'registered','SMPL02','QLD',(current_date + interval '7 months')::date, null::text, 'JALFVZ34PF7000702'),
(10703,'live','2012 Volvo FH16 600 Prime Mover','2012 Volvo FH16 600','6x4 prime mover, I-Shift. Sold unregistered.','truck','trucks','prime-mover',2012,'Volvo','FH','16 600','Prime mover','16.1L turbo-diesel','Auto','Diesel',1240000,'Blue',2,2,'Roma','QLD','4455','blueberry',
 'Volvo FH16 600 6x4 prime mover with the I-Shift automated gearbox, a sleeper cab and a hydraulic kit. It ran B-double livestock work out of Roma, in western Queensland. Sold unregistered.',
 'Came off the road when we downsized the fleet.','Fleet workshop records with the truck','Air leak at the driver''s seat; dash warning light for the AdBlue level sensor','Not included',true,'C','C','C','C',25000,25000,0, now(), now() + interval '2 days 6 hours', 26500,
 'unregistered',null,null,null::date, 'The registration lapsed in June 2026 and the plates were handed in to Transport and Main Roads (receipt on file).', 'YV2XTY0D6CB000703'),
(10704,'live','2019 Fuso Canter 815 Tilt Tray','2019 Fuso Canter Tilt Tray','4.5 m tilt tray and winch for cars and machines.','truck','trucks','tilt-tray',2019,'Mitsubishi Fuso','Canter','815','Tilt tray','3.0L turbo-diesel','Auto','Diesel',142000,'White',3,2,'Rocklea','QLD','4106','tangerine',
 'Fuso Canter 815 with a 4.5 metre steel tilt tray, a 9,000 lb winch and tie-down rails. Duonic automated gearbox. Used for car and small machine recovery around Brisbane.',
 'Selling one of two trays as the work has dropped off.','Serviced on time, books with the truck','Tray paint is scraped from normal use','Not included',true,'B','B','B','B',30000,30000,0, now(), now() + interval '2 days 9 hours', 8000,
 'registered','SMPL04','QLD',(current_date + interval '4 months')::date, null::text, 'JLFFEC71KKK000704')
) v where public.collection_mode() = 'seller';
-- the truck specifications buyers compare first (migration 37)
update public.lots t set configuration = v.cfg, gcm_kg = v.gcm, tare_kg = v.tare, engine_hp = v.hp, cab = v.cab, suspension = v.susp, emissions = v.em
from (values (10701, '4x2', 20000, 7900, 280, 'day', 'spring', 'Euro 5 (ADR 80/03)'),
             (10702, '6x4', 32000, 9800, 300, 'day', 'spring', 'Euro 5 (ADR 80/03)'),
             (10703, '6x4', 90000, 10200, 600, 'sleeper', 'air', 'Euro 5 (ADR 80/03)'),
             (10704, '4x2', 11500, 4100, 150, 'day', 'spring', 'Euro 5 (ADR 80/03)')) v(id, cfg, gcm, tare, hp, cab, susp, em)
where t.id = v.id;
-- the older two sample trucks' types, so search by type finds them
update public.lots set kind = 'tipper' where id = 10588 and kind is null;
update public.lots set kind = 'prime-mover' where id = 10590 and kind is null;
-- and the rest of what truck buyers look for (migration 38)
update public.lots t set gearbox = v.gb, rear_axles = v.ax, brakes = v.br, wheelbase_mm = v.wb, fuel_capacity_l = v.fuel, body_size = v.body, features = v.feat
from (values (10701, 'Allison 6-speed automatic', 'Single drive', 'abs_drum', 5530, 200, '8.6 m × 2.48 m, 10 pallets', array['aircon', 'uhf', 'engine_brake', 'tailgate_loader']),
             (10702, '9-speed manual', 'Tandem drive, diff locks', 'abs_drum', 4800, 300, '10 m³ steel body', array['aircon', 'engine_brake', 'diff_locks', 'pto', 'tow_coupling']),
             (10703, 'Volvo I-Shift 12-speed', 'Tandem drive, hub reduction', 'abs_disc_drum', 3800, 1100, null, array['aircon', 'uhf', 'cruise', 'retarder', 'diff_locks', 'fifth_wheel', 'bullbar', 'fridge']),
             (10704, 'Duonic 6-speed dual clutch', 'Single drive', 'abs_disc', 3850, 100, '4.5 m × 2.2 m steel tilt tray', array['aircon', 'uhf', 'reversing_camera'])) v(id, gb, ax, br, wb, fuel, body, feat)
where t.id = v.id;
insert into public.lot_private (lot_id, reserve_price, seller_name, seller_phone, seller_address, pickup_notes)
select v.id, v.reserve, 'Sample Seller', '0400000000', v.addr, 'Ask for the workshop office. Closed shoes on site.' from (values
  (10701, 46000, 'Sample address, Wacol QLD 4076'), (10702, 65000, 'Sample address, Yatala QLD 4207'),
  (10703, 52000, 'Sample address, Roma QLD 4455'), (10704, 60000, 'Sample address, Rocklea QLD 4106')
) v(id, reserve, addr) where exists (select 1 from public.lots l where l.id = v.id);
insert into public.lot_flaws (lot_id, title, note, sort)
select v.id, v.title, v.note, v.sort from (values
  (10701,'Patched curtain','Two patches, driver''s side.',1), (10702,'Plated body floor','Wear plate welded in.',1),
  (10703,'AdBlue sensor warning','Dash light on; level sensor.',1), (10703,'Seat air leak','Driver''s seat.',2), (10704,'Scraped tray paint','Normal use.',1)
) v(id, title, note, sort) where exists (select 1 from public.lots l where l.id = v.id);

-- Registration for the sample vehicles (made-up plates). Delete with the sample vehicles.
update public.lots set registration = 'registered', rego_state = state, rego_plate = 'SMPL' || right(id::text, 2),
  rego_expiry = (current_date + interval '5 months')::date
  where id in (10432, 10588, 10590, 10599, 10611, 10620, 10633, 10660, 10661) and registration is null;
update public.lots set registration = 'unregistered' where registration is null;

-- Every truck is sold unregistered (migration 41, the Truck Dealers Australia way): with that rule on, the sample trucks'
-- registrations were cancelled and their plates handed in before the auction, and each listing says so. Delete with
-- the sample vehicles.
update public.lots set registration = 'unregistered', rego_expiry = null, roadworthy_issued_on = null,
    plates_note = coalesce(nullif(trim(plates_note), ''), 'Sample: the registration was cancelled and the plates handed in to Transport and Main Roads before the auction (receipt on file).')
  where public.unregistered_only();

-- Made-up VINs for the sample vehicles (they also teach the free VIN lookup). Delete with the sample vehicles.
update public.lots l set vin = v.vin from (values
  (10432, 'JTNBV58E09J000432'), (10588, 'JAANPR85HE7000588'), (10590, '6F4T401K08B000590'), (10599, 'MNAUMFF50HW000599'), (10611, 'JM0DE1023C0000611'),
  (10620, '6G1EK52W06L000620'), (10633, 'KMHD3510AFU000633'), (10660, 'JYARM33E0LA000660'), (10661, '6T9T16CARGJ000661')
) v(id, vin) where l.id = v.id and l.vin is null;

-- The sample vehicles' listing checks were done from the seller's photos, video and records before listing,
-- and the seller's video shows whether they start and drive. Delete with the sample vehicles.
update public.lots set verified = public.listing_check_keys(), verified_at = coalesce(published_at, now()),
  runs = case when id = 10662 then 'untested' else 'drives' end,
  write_off_status = case when write_off_status = 'unknown' then 'none' else write_off_status end
  where status <> 'draft';

-- Where the sample vehicles are collected from. The site now sells from the seller's yard (the listing shows the
-- seller's suburb; the street address goes only to a buyer with a confirmed viewing or collection), so there are no
-- depots and nothing for transport. The older database checks run with the depot setting and get the sample depots.
do $$
begin
  if public.collection_mode() = 'depot' then
    insert into public.depots (name, suburb, state, postcode, hours) values
      ('Sample Depot Eagle Farm', 'Eagle Farm', 'QLD', '4009', 'Monday to Friday, 8am to 4pm'),
      ('Sample Depot Toowoomba', 'Toowoomba', 'QLD', '4350', 'Monday to Friday, 8am to 4pm'),
      ('Sample Depot Townsville', 'Townsville', 'QLD', '4810', 'Monday to Friday, 7am to 3pm'),
      ('Sample Depot Parramatta', 'Parramatta', 'NSW', '2150', 'Monday to Friday, 8am to 4pm'),
      ('Sample Depot Dandenong', 'Dandenong', 'VIC', '3175', 'Monday to Friday, 8am to 4pm'),
      ('Sample Depot Geelong', 'Geelong', 'VIC', '3220', 'Monday to Friday, 8am to 4pm'),
      ('Sample Depot Elizabeth', 'Elizabeth', 'SA', '5112', 'Monday to Friday, 8am to 4pm'),
      ('Sample Depot Moonah', 'Moonah', 'TAS', '7009', 'Monday to Friday, 8am to 3pm'),
      ('Sample Depot Bunbury', 'Bunbury', 'WA', '6230', 'Monday to Friday, 8am to 4pm');
    insert into public.depot_private (depot_id, address, phone, email)
      select id, 'Sample yard, ' || suburb || ' ' || state || ' ' || postcode, '0400000001', 'depot@tyrebiter.com.au' from public.depots;
    alter table public.lots disable trigger lot_transport_lock;
    update public.lots l set depot_id = d.id, statutory_warranty = false,
      transport_fee = case l.category when 'trucks' then 650 when 'caravans' then 450 when 'boats' then 350 when 'motorbikes' then 180 else 250 end
      from public.depots d where d.suburb = l.suburb and d.state = l.state;
    update public.lots set fees = fees || jsonb_build_object('transport', transport_fee) where fees is not null and transport_fee is not null;
    alter table public.lots enable trigger lot_transport_lock;
  else
    update public.lots set statutory_warranty = false where statutory_warranty is null;
  end if;
end $$;

-- Sample transport and warranty partners (shown in test mode only). Replace before launch.
insert into public.partners (kind, slug, name, licence, blurb, price_from, turnaround, referral_url, commission_note, sample, active, sort, accepts_leads) values
  ('transport', 'sample-carrier', 'Sample Heavy Haulage', null, 'Truck and machinery transport around Queensland and interstate, with tracking.', null, 'Quotes usually within 1 business day', null, 'We may receive a referral fee from Sample Heavy Haulage.', true, true, 1, true);
insert into public.partners (kind, slug, name, licence, blurb, features, pds_url, tmd_url, referral_url, commission_note, sample, active, sort, accepts_leads) values
  ('warranty', 'sample-warranty', 'Sample Warranty Co', 'AFSL 000004 (sample)', 'Mechanical breakdown cover with optional 24/7 roadside assistance.', '{"terms": "1 to 3 years", "roadside": "Optional", "claim_limit": "Up to the vehicle''s value", "excess": "From $0", "age_limit": "Under 15 years and 250,000 km"}', 'https://example.com/pds', 'https://example.com/tmd', 'https://example.com/warranty?ref=tyrebiter', 'We may receive a commission from Sample Warranty Co if you buy.', true, true, 1, true);
insert into public.partner_private (partner_id, lead_email) select id, 'partners@tyrebiter.com.au' from public.partners where sample and kind in ('transport', 'warranty');

-- The sample listings. In the marketplace (migrations 44 and 47, the default) each owner's sample vehicle is its own
-- timed auction, the reference site's style: closing when its owner chose (1 to 13 days from now, at 7pm on the vehicle's own
-- clock), no auctioneer, no estimates (owners set their own prices), a Buy Now price where the owner gave one, and a
-- few on Standard or Premium (or with an extra) so search shows how the packages look. In the agent model every
-- vehicle is sold at auction: in the weekly format
-- (migration 40: like Truck Dealers Australia) the sample vehicles go into the next weekly auction, named with a sample
-- auctioneer; in the live format they wait in a sample live auction (like Turners Live) that the clock never runs
-- (auto_advance is off: start it from Admin → Live auctions), each with a sample auction estimate (its basis kept on
-- file). Either way, where its state needs one to transfer the registration, each has the seller's certificate. Delete
-- them with the sample vehicles.
do $$
declare v_today date := (now() at time zone 'Australia/Brisbane')::date; v_days int; v_sale bigint; v_platform boolean := public.platform_mode();
begin
  if v_platform then
    update public.lots set gvm_kg = 22500 where id = 10590 and gvm_kg is null;
    update public.lots l set method = 'auction', sale_id = null, sale_order = null, live_state = null, estimate_low = null, estimate_high = null,
           roadworthy_note = null, run_days = o.days, end_hour = 19, package = o.pk, extras = o.ex, starts_at = now() - interval '1 day',
           ends_at = public.listing_close_at(now() - interval '1 day', o.days, 19, l.state)
      from (values (10432, 2, 'basic', '{}'::text[]), (10611, 3, 'basic', '{}'::text[]), (10633, 4, 'basic', '{highlight}'::text[]),
                   (10620, 5, 'basic', '{}'::text[]), (10599, 6, 'premium', '{}'::text[]), (10660, 7, 'basic', '{}'::text[]),
                   (10661, 8, 'standard', '{feature}'::text[]), (10662, 9, 'basic', '{subtitle}'::text[]), (10588, 10, 'basic', '{}'::text[]),
                   (10590, 11, 'standard', '{}'::text[]), (10701, 12, 'premium', '{}'::text[]), (10702, 13, 'basic', '{highlight}'::text[]),
                   (10703, 14, 'basic', '{}'::text[]), (10704, 14, 'standard', '{}'::text[])) o(id, days, pk, ex)
     where l.id = o.id;
    update public.lots set roadworthy_issued_on = v_today - 3
     where id in (10432, 10611, 10633, 10620, 10599, 10660, 10661, 10662, 10588, 10590, 10701, 10702, 10703, 10704) and registration = 'registered'
       and public.roadworthy_needed(coalesce(rego_state, state), year, category, gvm_kg) is not null;
    -- the reference site's categories (migration 50): utes are a kind of car, and one sample in each new category
    update public.lots set category = 'cars', kind = 'ute' where id = 10599 and category = 'utes';
    insert into public.lots (id, status, title, short_title, subtitle, vehicle_type, category, kind, year, make, model, body, engine, odometer, hours,
        colour, suburb, state, postcode, backdrop, take, owner_note, start_price, current_bid, buy_now_price, registration, write_off_status, runs,
        method, package, extras, run_days, end_hour, starts_at, ends_at)
    values
    (10710, 'live', '1978 Cessna 172N Skyhawk', '1978 Cessna 172N', 'Four-seat trainer. Annual done in September.', 'plane', 'aircraft', 'aeroplane',
     1978, 'Cessna', '172N', 'High-wing single', 'Lycoming O-320, 160 hp', null, 6850, 'White and blue', 'Archerfield', 'QLD', '4108', 'sky',
     'A well-kept 172N with 6,850 hours total time and 1,120 hours since the engine was overhauled. Logbooks complete from new, maintenance release current, hangared at Archerfield.',
     'Owned by our flying group for 12 years. Selling as the group is winding up.', 95000, 95000, 129000, 'registered', 'none', 'drives',
     'auction', 'standard', '{}', 10, 19, now() - interval '1 day', public.listing_close_at(now() - interval '1 day', 10, 19, 'QLD')),
    (10711, 'live', '2015 Barrow 2-Horse Straight Load Float', '2015 Barrow 2-horse float', 'Tandem axle, electric brakes, front tack room.', 'float', 'horse-floats', 'two-horse',
     2015, 'Barrow', 'Straight Load', 'Two-horse float', null, null, null, 'White', 'Tamworth', 'NSW', '2340', 'mint',
     'Two-horse straight load float on tandem axles with electric brakes. Front tack room with saddle racks, rubber matting throughout, and a new floor in 2023.',
     'Selling as we have moved to a gooseneck.', 9000, 9000, null, 'registered', 'none', null,
     'auction', 'basic', '{}', 7, 19, now() - interval '1 day', public.listing_close_at(now() - interval '1 day', 7, 19, 'NSW')),
    (10712, 'live', '1974 Holden HJ Kingswood', '1974 Holden HJ Kingswood', 'Original 202 red motor. Same family for 30 years.', 'classic', 'specialist-cars', 'classic',
     1974, 'Holden', 'Kingswood', '4-door sedan', '3.3L 6-cyl (202)', 168000, null, 'Mustard', 'Ballarat', 'VIC', '3350', 'tangerine',
     'An honest HJ Kingswood with its original 202 six and Tri-Matic automatic. Bench seats, column shift and the original radio. Some surface rust on the boot lid, otherwise solid.',
     'Bought by my father in 1994. It needs someone who will drive it.', 18000, 18000, null, 'registered', 'none', 'drives',
     'auction', 'premium', '{}', 12, 19, now() - interval '1 day', public.listing_close_at(now() - interval '1 day', 12, 19, 'VIC')),
    (10713, 'live', '2013 Holden Cruze CDX, front-end damage', '2013 Holden Cruze CDX', 'Repairable write-off. Engine and gearbox good.', 'wreck', 'wrecked-cars', 'repairable',
     2013, 'Holden', 'Cruze', '4-door sedan', '1.8L 4-cyl', 142000, null, 'Silver', 'Logan Central', 'QLD', '4114', 'coral',
     'Front-end damage from a low-speed accident: bonnet, bumper, radiator support and both headlights. Recorded as a repairable write-off. The engine and gearbox were running before the accident.',
     'Insurance paid out. Selling for repair or parts.', 1500, 1500, null, 'unregistered', 'repairable', 'untested',
     'auction', 'basic', '{}', 5, 19, now() - interval '1 day', public.listing_close_at(now() - interval '1 day', 5, 19, 'QLD')),
    (10714, 'live', 'Steel bull bar to suit Toyota HiLux N80 (2015–2020)', 'HiLux N80 steel bull bar', 'Winch and airbag compatible. Fitted 2 years.', 'part', 'car-parts', 'exterior',
     null, 'Toyota', 'HiLux', null, null, null, null, 'Black', 'Penrith', 'NSW', '2750', 'lilac',
     'Steel bull bar for the HiLux N80, winch-compatible and airbag-compatible, with mounting brackets and bolts. Minor stone chips on the powder coat. Pick up from Penrith or I can arrange a courier at your cost.',
     'Came off when I sold the ute.', 350, 350, 450, null, 'none', null,
     'auction', 'basic', '{}', 7, 19, now() - interval '1 day', public.listing_close_at(now() - interval '1 day', 7, 19, 'NSW')),
    (10715, 'live', 'Pioneer 6.8-inch Apple CarPlay and Android Auto head unit', 'Pioneer CarPlay head unit', 'Double-DIN. Boxed with wiring harness.', 'stereo', 'car-stereos', 'head-unit',
     null, 'Pioneer', null, null, null, null, null, 'Black', 'Geelong', 'VIC', '3220', 'grape',
     'Double-DIN head unit with wired Apple CarPlay and Android Auto, Bluetooth and a reversing camera input. Used for six months, boxed with the wiring harness, microphone and manual.',
     'Upgraded to a bigger screen.', 250, 250, 299, null, 'none', null,
     'auction', 'basic', '{subtitle}', 5, 19, now() - interval '1 day', public.listing_close_at(now() - interval '1 day', 5, 19, 'VIC'))
    on conflict (id) do nothing;
    insert into public.lot_private (lot_id, reserve_price, seller_name, seller_phone, seller_address) values
      (10710, 110000, 'Sample Seller', '0400000000', 'Sample address, Archerfield QLD 4108'),
      (10711, null, 'Sample Seller', '0400000000', 'Sample address, Tamworth NSW 2340'),
      (10712, 21000, 'Sample Seller', '0400000000', 'Sample address, Ballarat VIC 3350'),
      (10713, null, 'Sample Seller', '0400000000', 'Sample address, Logan Central QLD 4114'),
      (10714, null, 'Sample Seller', '0400000000', 'Sample address, Penrith NSW 2750'),
      (10715, null, 'Sample Seller', '0400000000', 'Sample address, Geelong VIC 3220')
    on conflict (lot_id) do nothing;
    update public.lots set roadworthy_issued_on = v_today - 3
     where id between 10710 and 10715 and registration = 'registered'
       and public.roadworthy_needed(coalesce(rego_state, state), year, category, gvm_kg) is not null;
    return;
  end if;
  if not public.live_only() then return; end if;
  if public.weekly_format() then
    perform public.ensure_weekly_sales(null);
    select id into v_sale from public.sales where weekly and closes_at > now() + interval '1 day' order by closes_at limit 1;
    if not v_platform then
      update public.sales set auctioneer = coalesce(auctioneer, 'Sample Auctioneer') where id = v_sale;
    end if;
  else
    v_days := (4 - extract(isodow from v_today)::int + 7) % 7;  -- the next Thursday at least 2 days away, 7pm Brisbane time
    if v_days < 2 then v_days := v_days + 7; end if;
    insert into public.sales (slug, title, intro, published, mode, starts_at, auctioneer, auto_advance, lot_seconds, extend_seconds)
    values ('sample-live-auction', 'Sample live auction', 'Sample vehicles, to show how our live auctions work.', true, 'live',
            ((v_today + v_days) + time '19:00') at time zone 'Australia/Brisbane', 'Sample Auctioneer', false, 60, 20)
    returning id into v_sale;
  end if;
  update public.lots set gvm_kg = 22500 where id = 10590 and gvm_kg is null;
  update public.lots l set buy_now_price = case when v_platform then l.buy_now_price end, method = 'auction', sale_id = v_sale, sale_order = o.n,
         estimate_low = case when v_platform then null else o.lo end, estimate_high = case when v_platform then null else o.hi end, roadworthy_note = null
    from (values (10432, 1, 3500, 4300), (10611, 2, 5500, 6800), (10633, 3, 6000, 7500), (10620, 4, 3000, 4000),
                 (10599, 5, 25000, 30000), (10660, 6, 7000, 8500), (10661, 7, 24000, 29000), (10662, 8, 14000, 17000),
                 (10588, 9, 32000, 38000), (10590, 10, 52000, 62000),
                 (10701, 11, 48000, 58000), (10702, 12, 68000, 80000), (10703, 13, 55000, 65000), (10704, 14, 62000, 72000)) o(id, n, lo, hi)
   where l.id = o.id;
  update public.lot_private set estimate_basis = 'Sample estimate: recent sales of similar vehicles (same model, age and kilometres). Replace with your own evidence.'
   where lot_id in (select id from public.lots where sale_id = v_sale) and not v_platform;
  update public.lots set roadworthy_issued_on = v_today - 3
   where sale_id = v_sale and registration = 'registered'
     and public.roadworthy_needed(coalesce(rego_state, state), year, category, gvm_kg) is not null;
  if not public.weekly_format() then perform public.live_estimates(v_sale); end if;
end $$;

-- Only what we sell, where we sell it: with the catalogue set to trucks in Queensland (where we sell first), the
-- other sample vehicles go, and the sample auction is renumbered. (The older database checks run with
-- every category and state switched on, so nothing is removed there.)
delete from public.lots where not (category = any(public.selling_categories())) or not (upper(state) = any(public.selling_states()));
update public.lots l set sale_order = o.n from (select id, row_number() over (order by sale_order, id) n from public.lots where sale_id is not null) o
  where o.id = l.id and l.sale_order is distinct from o.n;

alter table public.lots enable trigger lot_corrections_log;

-- new listings are numbered after the samples
select setval('public.lot_number_seq', greatest((select coalesce(max(id), 0) from public.lots), 10700));
